# Plan de mejoras: afinar el stack y llevarlo a Kubernetes con autoescalado

Estado: **decisiones principales tomadas** (AWS, Redis, RPO 1 h, RTO 5 min, impresión con equipo local en taquilla). Este documento no cambia código. Resume lo que se probó, lo que se encontró y el orden en que
conviene corregirlo. Cada hallazgo tiene un identificador (`H01`, `H02`…) que el plan paso a paso referencia.

## 1. Resumen

El sistema funciona y su núcleo es sólido: las reglas críticas (cupo, un ingreso por sesión, auditoría inmutable, aislamiento por
organizador) viven en la base y tienen pruebas de concurrencia. Lo que **no está listo** es operarlo como servicio escalable:

1. **Hay estado dentro de cada proceso** (límite de intentos de login, caché de claves públicas, lectura de claves privadas). Con
   varias réplicas se comportan distinto en cada una.
2. **La impresión sale por TCP directo a una impresora de la red local.** Desde un clúster en la nube esa impresora es inalcanzable.
3. **La base es el cuello de botella real.** Cada escaneo abre varias transacciones. Más réplicas de la API no suben el caudal si la
   base ya está al límite, y cada réplica abre hasta 20 conexiones.
4. **La sincronización incremental puede perder un cambio** (por ejemplo una anulación) en ciertas condiciones de tiempo.
5. **Faltan piezas de operación**: sondas de salud separadas, apagado ordenado, métricas, imagen compilada, CI de imágenes, backups.

Ninguno de estos puntos es una falla de diseño de fondo. Son pendientes esperables de un MVP que ya estaba marcado como "Fase 3".

## 2. Qué se probó

| Prueba | Resultado |
|---|---|
| Suite automática completa (`pnpm test`) | **154 pruebas pasan**: crypto 9, backoffice 6, API 117 (12 archivos), puerta 22 |
| `pnpm typecheck` y `pnpm build` | Sin errores |
| `pnpm lint` (Biome) | Sin errores; quedan 65 avisos y 6 infos (`noNonNullAssertion`, etc.) |
| `pnpm audit --prod` | Sin vulnerabilidades conocidas |
| Revisión de código dirigida | Autenticación, sesión, rate limit, claves, sincronización, escaneo, reportes, impresión, imagen Docker, Caddy, compose |
| Prueba de carga existente ([CARGA.md](CARGA.md)) | 280 escaneos/s con un proceso; **no se repitió** en esta revisión |

Cobertura por flujo (qué tiene prueba automática y qué no):

| Flujo | Cobertura | Hueco |
|---|---|---|
| Venta, cupo, idempotencia, caja | Pruebas de dominio y HTTP, concurrencia | Sin prueba de venta bajo carga en clúster |
| Escaneo en línea y doble uso | Concurrencia real (50 simultáneos) | Sin prueba con réplicas múltiples |
| Escaneo sin conexión y sincronización | 22 pruebas del núcleo de la puerta | **Sin prueba de pérdida de cambios por tiempos** (H09) |
| Anular, reimprimir, renombrar | Pruebas de dominio | Sin prueba de propagación a celulares con retraso |
| Administración y reportes | Pruebas HTTP | Sin prueba de rendimiento del panel en vivo con muchos paneles |
| Impresión (ZPL) | Pruebas unitarias del formato | Sin prueba contra impresora real ni por red de nube |
| Pantallas web (React) | 6 pruebas | **Sin E2E.** La cámara solo se probó a mano |
| Autenticación | Pruebas HTTP básicas | Sin prueba de expiración, revocación remota ni límite de intentos con varias réplicas |

## 3. Hallazgos

Severidad: **Alta** bloquea producción o puede dejar entrar a quien no debe; **Media** degrada o complica la operación;
**Baja** es mejora.

### 3.1 Bloquean Kubernetes

| ID | Sev. | Hallazgo | Evidencia | Consecuencia |
|---|---|---|---|---|
| H01 | Alta | El límite de intentos de login usa memoria del proceso y la API no declara `trustProxy` | `apps/api/src/app.ts:116`, `:151-158` | Con N réplicas el límite real es N veces mayor. Detrás de un ingress, `req.ip` es la IP del proxy y no la del cliente |
| H02 | Alta | La impresión abre un socket TCP a `PRINTER_HOST` | `apps/api/src/modules/printing/printer.ts:13`, `config.ts` | Una API en la nube no alcanza una impresora en la LAN de la taquilla. La impresión directa deja de funcionar |
| H03 | Alta | Pool de 20 conexiones por proceso, sin pooler | `apps/api/src/db/client.ts:10` | 10 réplicas piden 200 conexiones. PostgreSQL por defecto admite 100 |
| H04 | Alta | Un solo `/health` que consulta la base | `apps/api/src/app.ts` (`/health`) | Como sonda de vida, una base caída reinicia **todos** los pods a la vez. Falta separar vida y disponibilidad |
| H05 | Media | Apagado sin plazo ni drenado | `apps/api/src/main.ts:24-30` | En un despliegue, Kubernetes puede cortar escaneos en vuelo. Si `app.close()` se cuelga, no hay salida forzada |
| H06 | Media | La imagen ejecuta `tsx` sin compilar | `apps/api/Dockerfile` (comentario `shortcut`) | Arranque lento, imagen grande y más superficie. Mal comportamiento al escalar rápido |
| H07 | Media | Caché de claves públicas por proceso (60 s) | `apps/api/src/modules/access/scan.ts:21-34` | Al rotar o revocar una clave, cada réplica lo ve en un momento distinto |
| H08 | Media | Claves privadas leídas de disco con lectura síncrona en cada uso | `apps/api/src/modules/tickets/keys.ts:8-18` | Bloquea el bucle de eventos al firmar. En producción debe venir de un gestor de secretos con caché |

### 3.2 Integridad y seguridad

| ID | Sev. | Hallazgo | Evidencia | Consecuencia |
|---|---|---|---|---|
| H09 | Alta | La sincronización incremental usa `updated_at` con una ventana de 5 s y el cursor es `now()` de la transacción | `apps/api/src/modules/access/sync.ts:12`, `:57-61` | Una transacción lenta que confirma tarde puede dejar un cambio fuera de la ventana. Una anulación no llega al celular y esa entrada **podría ingresar sin conexión** |
| H10 | Alta | La API se conecta como dueño de la base y baja de rol con `SET LOCAL ROLE` | `apps/api/src/db/client.ts:20-33`, `app.ts` (`/health` usa `db.execute`) | Cualquier consulta fuera de `withTenant` o `asApp` corre como dueño y **salta el aislamiento por organizador** |
| H11 | ~~Alta~~ **Resuelto** (2026-12, [ADR 0002](adr/0002-acceso-con-google-y-rbac.md)) | Los escaneos no quedan atados a un dispositivo | `apps/api/src/app.ts:537-543` (no pasa `deviceId`) | Un token de puerta robado sirve 12 h desde cualquier equipo. No hay forma de saber qué celular marcó qué |
| H12 | Media | La copia local de la puerta guarda nombre y documento sin cifrar | `apps/door/src/core/db.ts` (sin cifrado) | Un celular propio perdido expone datos personales. El plan prevé cifrado |
| H13 | Media | Sin retención ni purga: `identity.session`, `access.scan_attempt`, `access.entry` | Sin tarea de limpieza en el código | Las tablas crecen sin límite y la consulta de sesión se vuelve más lenta |
| H14 | Baja | La API no envía cabeceras de seguridad; solo las pone Caddy | `infra/docker/Caddyfile` | En Kubernetes hay que replicarlas en el ingress o la CDN |

### 3.3 Rendimiento y escala

| ID | Sev. | Hallazgo | Evidencia | Consecuencia |
|---|---|---|---|---|
| H15 | Media | Cada petición autenticada abre una transacción solo para reconocer la sesión; luego escanear abre otra para claves y otra para `checkIn` | `apps/api/src/modules/identity/auth.ts:67-79`, `scan.ts:36`, `check-in.ts:59` | Tres o más viajes a la base por escaneo. Techo de caudal fijado por la base, no por la API |
| H16 | Media | El snapshot no se pagina ni se comparte: cada celular lo arma de cero y todo pasa por memoria | `sync.ts:98-121` | 100 celulares reconectando a la vez producen una avalancha. La memoria llegó a ≈ 1 GiB en la prueba de carga |
| H17 | Media | La subida de escaneos sin conexión se procesa uno a uno, con transacciones separadas | `apps/api/src/app.ts:531-555` | ≈ 180 escaneos/s. Una puerta que vuelve tras una caída larga tarda mucho en vaciar su cola |
| H18 | Media | El panel en vivo consulta cada 3 s con agregados pesados, por cada panel abierto | `apps/backoffice/src/screens/Live.tsx:18`, `modules/reports/index.ts` (`liveStats`) | La carga crece con el número de paneles abiertos, no con el evento |
| H19 | Media | Probables índices faltantes en rutas calientes: `presence(session_id, entered_at)`, `scan_attempt(checkpoint_id, recorded_at)`, `ticket(event_id, sector_id, updated_at)` | `apps/api/src/db/schema.ts` (índices en `:101-540`) | Consultas del panel y de sincronización con barridos grandes. **Hay que confirmarlo con `EXPLAIN` antes de crearlos** |

### 3.4 Operación y calidad

| ID | Sev. | Hallazgo | Consecuencia |
|---|---|---|---|
| H20 | Media | Sin métricas, trazas ni identificador de petición | No se puede escalar por demanda ni diagnosticar el día del evento |
| H21 | Media | CI solo corre lint, tipos, build y pruebas. No construye imágenes, no escanea vulnerabilidades ni despliega | No hay camino automático a un clúster |
| H22 | Media | Sin pruebas E2E de las pantallas ni de la cámara | Una regresión de interfaz solo se ve a mano |
| H23 | Media | Sin backups, recuperación a un punto en el tiempo ni alta disponibilidad de la base | Un fallo de disco pierde ventas |
| H24 | Baja | `docs/CARGA.md` dice que el diseño no guarda estado en el proceso. Es inexacto (H01, H07) | Puede llevar a dimensionar mal |
| H25 | Baja | Dependabot y las alertas de seguridad están apagados en el repositorio | Las vulnerabilidades nuevas no avisan |

## 4. Arquitectura objetivo en Kubernetes

```mermaid
flowchart TB
  subgraph Internet
    PAN["Panel web"]
    CEL["Celulares de puerta"]
    PRT["Impresora en la sede"]
  end

  CDN["CDN + almacenamiento de objetos<br/>panel y app de puerta estáticos"]
  ING["ALB (AWS Load Balancer Controller)<br/>TLS con ACM, cabeceras, límites"]

  subgraph K8s["Clúster Kubernetes"]
    direction TB
    API["API · Deployment<br/>HPA + KEDA"]
    WRK["Worker · reportes y purgas<br/>CronJob / Deployment"]
    MIG["Job de migración<br/>hook previo al despliegue"]
    PGB["PgBouncer<br/>modo transacción"]
    RED[("Redis<br/>límites, caché de sesión,<br/>caché de snapshot")]
    OTL["OpenTelemetry Collector<br/>+ Prometheus + Grafana"]
  end

  subgraph Datos["Servicios gestionados"]
    PG[("PostgreSQL gestionado<br/>una zona al inicio<br/>backups y PITR")]
    SEC["Gestor de secretos / KMS<br/>claves de firma"]
  end

  AGT["Agente de impresión<br/>en la sede, conexión saliente"]

  PAN --> CDN
  CEL --> CDN
  PAN -->|"/v1"| ING
  CEL -->|"/v1"| ING
  ING --> API
  API --> PGB
  WRK --> PGB
  MIG --> PG
  PGB --> PG
  API --> RED
  API -. lecturas de reportes .-> PG
  API --> SEC
  API --> OTL
  API -->|"cola de trabajos de impresión"| AGT
  AGT --> PRT
```

Decisiones de diseño:

| Tema | Decisión | Por qué |
|---|---|---|
| Pods de API | Sin estado. Todo lo compartido va a Redis o a la base | Cualquier réplica puede morir sin perder nada (H01, H07) |
| Conexiones | PgBouncer en modo transacción delante de la base, con pool corto por pod (≈ 5–8) | Evita agotar `max_connections` al escalar (H03). `SET LOCAL` es compatible con este modo |
| Rol de base | La API se conecta directamente como `acceso_app`. El dueño solo lo usa el Job de migración | Cierra la salida del aislamiento (H10) |
| Autoescalado | HPA por CPU (≈ 60 %) **más** una métrica de caudal (peticiones en vuelo o escaneos/s) con KEDA. Mínimo 2 réplicas (1 en la etapa 0), repartidas entre nodos | Sobrevive a la caída de un pod o un nodo sin exigir varias zonas |
| Picos previsibles | KEDA con calendario: subir réplicas antes de que abran las puertas | El HPA reacciona en minutos y la apertura de puertas es un pico de segundos |
| Estáticos | Panel y app de puerta salen de CDN, no de pods | La API solo sirve `/v1`. Menos pods y mejor caché |
| Despliegues | `RollingUpdate` con `maxUnavailable: 0`, `PodDisruptionBudget`, `preStop` y `terminationGracePeriodSeconds` | Un despliegue no corta escaneos (H05) |
| Migraciones | Job previo al despliegue, con esquema compatible hacia atrás (agregar, migrar, quitar en pasos separados) | Dos versiones de la API conviven durante el despliegue |
| Reportes | Caché compartida de 2–3 s. Réplica de lectura solo si la medición lo exige | La carga deja de crecer con los paneles abiertos (H18) |
| Impresión | La taquilla tendrá un equipo local. Un agente corre ahí, se conecta hacia afuera, toma trabajos de una cola y los manda a la impresora por la red local | La nube no necesita alcanzar la LAN (H02) |
| Secretos | External Secrets Operator contra el gestor de la nube. Claves privadas en memoria, con caché | Sin archivos de claves en discos (H08) |
| Red | `NetworkPolicy` por defecto en denegación, Pod Security `restricted`, usuario no root, sistema de archivos de solo lectura | Reduce el alcance de un compromiso |

Dimensionamiento inicial (a validar con la prueba de la fase 7, no son promesas):

- Un proceso midió ≈ 280 escaneos/s con la base compartiendo la máquina. Para un evento de 50.000 personas el promedio es ≈ 9/s y el pico
  esperable de 30–60/s. **La meta realista de escalado no es la API, es la base.**
- Punto de partida: 2 réplicas de API con 250 m de CPU y 512 MiB cada una, máximo 20. PostgreSQL pequeña (2 vCPU) con PgBouncer, que se sube de tamaño entre eventos solo si la medición lo pide.
- Si la prueba muestra que la base satura antes que la API, se vuelve prioritario H15 (menos viajes por escaneo) antes que sumar réplicas.

## 5. Servicios en AWS y crecimiento por etapas

Decisión tomada: **AWS**. Se empieza pequeño y se crece por etapas, sin cambiar la arquitectura: solo el tamaño de cada pieza.

### 5.1 Mapa de servicios

| Pieza de la arquitectura | Servicio AWS |
|---|---|
| Clúster | Amazon EKS con nodos gestionados y Karpenter (o EKS Auto Mode) para sumar y quitar nodos según demanda |
| Imágenes | Amazon ECR, con escaneo al subir |
| Balanceo y TLS | AWS Load Balancer Controller (ALB) con certificados de ACM |
| Estáticos (panel y puerta) | S3 + CloudFront |
| Base | Amazon RDS for PostgreSQL 16 o superior, con backups automáticos y recuperación a un punto en el tiempo |
| Redis | Amazon ElastiCache for Redis (o Valkey) |
| Secretos y claves de firma | AWS Secrets Manager + KMS, entregados con External Secrets Operator |
| Observabilidad | Amazon Managed Prometheus y Managed Grafana (o Prometheus dentro del clúster al inicio) |
| Infraestructura como código | Terraform |

### 5.2 Escalera de crecimiento

Regla de costo: **una sola zona, sin réplicas y sin Multi-AZ al inicio.** Lo que sube de nivel es el tamaño, y solo cuando una medición lo pide.

| Etapa | Para qué | API | Base | Redis | Notas |
|---|---|---|---|---|---|
| 0. Pruebas | Desarrollar y validar el plan | 1 réplica | RDS pequeña, una zona | Un nodo mínimo | Puede correr en un clúster local (kind o k3s) y no pagar nada en AWS. El mismo chart sirve |
| 1. Piloto y primeros eventos | Eventos pequeños, celulares reales | 2 réplicas en 2 nodos pequeños | RDS pequeña, una zona, con backups y recuperación a un punto en el tiempo | Un nodo | Nodos Spot cuando sea posible. Sin Multi-AZ |
| 2. Evento grande | 10.000 a 50.000 personas | 2 a 20 réplicas con HPA y KEDA | La misma base, **subida de tamaño solo los días del evento** | Un nodo | Subida programada de réplicas antes de abrir puertas. Karpenter quita nodos al bajar |

Cada etapa se activa cuando la anterior pasó su prueba. No hace falta decidir hoy cuántos eventos simultáneos habrá: el autoescalado cubre
la API, y el tamaño de la base se ajusta entre eventos.

### 5.3 Costos orientativos

Órdenes de magnitud mensuales en dólares, para una sola región, **sin Multi-AZ ni réplicas**. Son estimaciones de memoria: hay que
confirmarlas con la calculadora de AWS, porque los precios cambian y dependen de la región y del uso real.

| Concepto | Etapa 0 | Etapa 1 | Etapa 2 (mes con evento grande) |
|---|---|---|---|
| EKS (plano de control, tarifa fija) | 0 si es local · ≈ 73 en AWS | ≈ 73 | ≈ 73 |
| Nodos de cómputo | 0–25 | 35–70 (Spot) | 80–250, según horas de pico |
| RDS PostgreSQL, una zona | 15–25 | 25–45 | 60–200 (solo los días del evento) |
| ElastiCache, un nodo | 12 | 12 | 12–25 |
| Balanceador, red, CloudFront, S3, registros | 0–30 | 50–90 | 70–150 |
| **Total aproximado** | **≈ 30–100** (local) · **≈ 120–170** (AWS) | **≈ 200–290** | **≈ 300–700** |

Para bajarlo más en la etapa 1: evitar la puerta de salida NAT usando subredes públicas para los nodos con reglas de seguridad estrictas,
apagar el entorno de pruebas fuera de horario y usar Spot. En la etapa 2 el costo depende de cuántas horas dura el pico.

### 5.4 RPO de 1 hora y RTO de 5 minutos, sin Multi-AZ

| Escenario | Qué lo cubre | Resultado esperado |
|---|---|---|
| Falla un pod o un nodo | 2 réplicas en nodos distintos y `PodDisruptionBudget` | Sin corte visible |
| Falla Redis | La API degrada (sin caché de sesión ni límite compartido) pero sigue validando | Sin corte. Se prueba en el paso 7.3 |
| Corrupción o borrado de datos | Backups automáticos de RDS con recuperación a un punto en el tiempo, de granularidad de minutos | **Dentro del RPO de 1 hora.** La restauración tarda más de 5 minutos: exige un manual practicado (6.5) |
| Falla el servidor de la base | RDS reemplaza la instancia sola | **El RTO de 5 minutos no está garantizado.** Suele tardar más. Ver las opciones de abajo |
| Falla una zona de AWS | Nada en una sola zona | Corte hasta que AWS recupere la zona o se restaure en otra. Se acepta en las etapas 0 y 1 |

**El RPO de 1 hora se cumple sin costo extra.** El RTO de 5 minutos para una falla de la base **no** se cumple sin Multi-AZ. Opciones, de
menor a mayor costo:

1. **Aceptarlo y apoyarse en la puerta sin conexión.** Si la API o la base caen en pleno evento, los celulares siguen validando con su copia
   local y suben los escaneos al volver. El RTO de 5 minutos queda como meta para la venta en taquilla.
2. **Multi-AZ solo en días de evento.** Se activa unas horas antes y se desactiva después. La base cuesta el doble solo esos días, y la
   conmutación tarda de 1 a 2 minutos. Es la opción recomendada cuando el primer evento sea grande.
3. **Multi-AZ permanente.** Solo si el negocio lo justifica: duplica el costo de la base todo el mes.

Está documentado para decidirlo con datos reales; no se activa por defecto.

## 6. Plan paso a paso

Cada paso termina con un criterio de aceptación comprobable. El orden evita trabajar sobre una base que luego cambia.

### Fase 0. Red de seguridad (antes de tocar nada)

| # | Paso | Hallazgos | Aceptación |
|---|---|---|---|
| 0.1 | Repetir la prueba de carga actual y guardar el resultado como línea base | H24 | Archivo con caudal, p50, p95 y memoria, reproducible con un comando |
| 0.2 | Escribir una prueba que **reproduzca** la pérdida de cambios de sincronización (transacción lenta que confirma tarde) | H09 | La prueba falla hoy y quedará verde tras la fase 1 |
| 0.3 | Ejecutar `EXPLAIN (ANALYZE, BUFFERS)` de las consultas de panel, sincronización y escaneo con 50.000 entradas | H19 | Lista de consultas con su plan y tiempo, y decisión de qué índices crear |
| 0.4 | Agregar pruebas E2E con Playwright: venta, impresión, escaneo con cámara simulada, anulación, cierre de caja | H22 | Los 5 flujos corren en CI |
| 0.5 | Activar Dependabot y las alertas de seguridad en GitHub | H25 | Alertas visibles en el repositorio |

### Fase 1. Integridad y seguridad (sin Kubernetes todavía)

| # | Paso | Hallazgos | Aceptación |
|---|---|---|---|
| 1.1 | Reemplazar el cursor de sincronización por una **secuencia monótona** (columna `change_seq` o tabla de cambios con `bigserial`) y quitar la ventana de 5 s | H09 | La prueba 0.2 pasa. Ningún cambio se pierde bajo transacciones lentas |
| 1.2 | Crear el rol de conexión `acceso_app` con `LOGIN`. La API se conecta con él. El dueño solo corre migraciones. Quitar el `SET LOCAL ROLE` o dejarlo como defensa adicional | H10 | Una consulta sin `withTenant` no ve filas de otro organizador. Prueba que lo demuestre |
| 1.3 | **Hecho.** Registrar el dispositivo al iniciar sesión de puerta y atar el token a ese `deviceId`. Guardar `deviceId` en cada escaneo | H11 | Cada fila de `entry` y `scan_attempt` tiene `deviceId`. Un token usado desde otro dispositivo se rechaza |
| 1.4 | Cifrar la copia local de la puerta (WebCrypto, clave derivada del PIN o guardada en el dispositivo) | H12 | Los datos en IndexedDB no son legibles sin la clave. Se borran al cerrar el evento |
| 1.5 | Tarea de purga de sesiones vencidas y política de retención para `scan_attempt` y `entry` | H13 | Tabla de sesiones acotada. Retención documentada |
| 1.6 | Crear los índices que confirmó 0.3 | H19 | Las consultas de 0.3 bajan al objetivo acordado |
| 1.7 | Cabeceras de seguridad en la API (`@fastify/helmet`) | H14 | Las respuestas de `/v1` llevan las cabeceras |

### Fase 2. Contenedor de producción

| # | Paso | Hallazgos | Aceptación |
|---|---|---|---|
| 2.1 | Compilar la API (esbuild o `tsc`) y servirla con `node dist/main.js`. Imagen multi-etapa, usuario no root, sistema de archivos de solo lectura | H06 | Imagen menor a la actual y arranque en menos de 3 s |
| 2.2 | Separar sondas: `/livez` (el proceso responde, **sin tocar la base**), `/readyz` (la base responde y no se está apagando) | H04 | Con la base caída, los pods salen del balanceo pero **no se reinician** |
| 2.3 | Apagado ordenado: al recibir `SIGTERM`, `/readyz` pasa a no listo, se esperan las peticiones en vuelo y se sale a la fuerza tras un plazo | H05 | Un despliegue con carga de escaneos no pierde ninguna petición |
| 2.4 | Leer las claves privadas **una vez** al iniciar (o con caché y recarga controlada), desde variable o secreto montado | H08 | Sin lecturas de disco por firma |
| 2.5 | Declarar `trustProxy` configurable y usar la IP real del cliente | H01 | Con un proxy delante, `req.ip` es la IP del cliente |
| 2.6 | Métricas Prometheus (`prom-client`): peticiones por ruta, latencia, escaneos por resultado, uso del pool, retraso del bucle de eventos | H20 | `/metrics` expone las series que usará el autoescalado |
| 2.7 | Identificador de petición y registros sin datos personales | H20 | Cada línea de registro lleva `reqId`. Sin nombre ni documento |

### Fase 3. Estado compartido y menos carga sobre la base

| # | Paso | Hallazgos | Aceptación |
|---|---|---|---|
| 3.1 | Redis para el límite de intentos (`@fastify/rate-limit` con almacén Redis) | H01 | El límite se cumple con 3 réplicas |
| 3.2 | Caché de sesión con vida corta (5–10 s) en memoria o Redis, con invalidación al cerrar sesión o revocar | H15 | Un escaneo ya no hace consulta de sesión. La revocación surte efecto en pocos segundos |
| 3.3 | Caché de claves públicas con invalidación explícita (mensaje en Redis al rotar) | H07 | Una rotación se ve en todas las réplicas en menos de 5 s |
| 3.4 | Reducir transacciones por escaneo: una sola para verificar y validar | H15 | Se mide: menos viajes por escaneo y mayor caudal con la base como límite |
| 3.5 | Procesar la subida sin conexión por **lotes en SQL** en lugar de uno a uno | H17 | Más de 1.000 escaneos/s en la subida, con el mismo resultado |
| 3.6 | Snapshot compartido: generarlo por evento y punto de control, guardarlo con `ETag`, y que los celulares reintenten con espera aleatoria | H16 | 100 celulares reconectando a la vez no suben la memoria ni la latencia de los escaneos |
| 3.7 | Panel en vivo desde una caché compartida de 2–3 s y desde la réplica de lectura | H18 | 50 paneles abiertos generan la misma carga en la base que uno |

### Fase 4. Kubernetes

| # | Paso | Hallazgos | Aceptación |
|---|---|---|---|
| 4.1 | Infraestructura como código (Terraform) en AWS: VPC, EKS, RDS en una sola zona con backups y recuperación a un punto en el tiempo (Multi-AZ y réplicas son opcionales, ver 5.4), ElastiCache, S3 y CloudFront, Secrets Manager. Empezar por la etapa 0 de la sección 5.2 | H23 | `terraform apply` crea un entorno de pruebas completo desde cero |
| 4.2 | Chart de Helm de la API: `Deployment`, `Service`, `Ingress` con `ingressClassName: alb` (no ingress-nginx, retirado en marzo de 2026), `PodDisruptionBudget`, `NetworkPolicy`, sondas, `preStop`, límites de recursos, anti-afinidad entre nodos | H04, H05 | `helm install` levanta la API sana con 2 réplicas |
| 4.3 | PgBouncer como `Deployment` y la API apuntando a él con pool corto | H03 | Con 20 réplicas, las conexiones a PostgreSQL se mantienen bajo el límite |
| 4.4 | Job de migración como hook previo, con esquema compatible hacia atrás | H06 | Un despliegue con migración no genera errores en las versiones que conviven |
| 4.5 | HPA por CPU y métrica de caudal con KEDA, más un calendario para subir réplicas antes de abrir puertas | H20 | Se prueba con carga: escala sin errores y baja sin cortar peticiones |
| 4.6 | Panel y app de puerta en bucket con CDN. Las cabeceras (CSP, HSTS, permisos de cámara) en la CDN o el ingress | H14 | La puerta carga con HTTPS y el modo sin conexión funciona tras recargar |
| 4.7 | External Secrets Operator para claves de firma y credenciales de base | H08 | Sin secretos en imágenes ni en el repositorio |
| 4.8 | CI/CD: construir imagen, escanear (Trivy), firmar (cosign), publicar y desplegar a un entorno de pruebas con aprobación a producción | H21 | Un merge a `main` termina en el entorno de pruebas sin pasos manuales |

### Fase 5. Impresión con equipo local en la taquilla

Como cada taquilla tiene un equipo local, la API en AWS no necesita alcanzar la impresora: el equipo local se conecta hacia afuera.

| # | Paso | Hallazgos | Aceptación |
|---|---|---|---|
| 5.1 | Cola de trabajos de impresión en la base (`print_job` con estado y reintentos) | H02 | Imprimir deja un trabajo pendiente y responde de inmediato |
| 5.2 | Agente de impresión para el equipo de la taquilla: un proceso pequeño que sale hacia la API, toma sus trabajos y los envía a la impresora por la red local | H02 | Con la API en AWS, una entrada sale impresa en la taquilla |
| 5.3 | Autenticación del agente por taquilla y estado visible en el panel (en línea, último trabajo, error) | H02 | El cajero ve si la impresora está conectada. Un trabajo fallido se reintenta o avisa |
| 5.4 | Reimpresión inmediata desde la orden aunque el agente esté desconectado (impresión desde el navegador como respaldo) | H02 | Reimprimir una orden funciona sin la cola (requisito V12 del plan) |
| 5.5 | Probar con la impresora real, con la red de la taquilla saturada y con el equipo local reiniciado | H02 | Informe con los tiempos y fallos encontrados |

### Fase 6. Observabilidad y operación

| # | Paso | Hallazgos | Aceptación |
|---|---|---|---|
| 6.1 | Paneles de Grafana: escaneos/s, p95, rechazos por motivo, conflictos, aforo, uso del pool, retraso de sincronización por puerta | H20 | Un tablero muestra el evento en vivo |
| 6.2 | Alertas: error 5xx, p95 alto, pool saturado, base no disponible, réplicas en el máximo, impresora desconectada | H20 | Cada alerta se disparó en una prueba |
| 6.3 | Trazas distribuidas con OpenTelemetry (API → base → Redis) | H20 | Una traza de un escaneo muestra dónde se va el tiempo |
| 6.4 | Backups y prueba de restauración mensual. Objetivos RPO y RTO escritos | H23 | Restauración probada con un tiempo medido |
| 6.5 | Manuales de operación: fallo de base, escalado manual, rotación de claves, revocación de dispositivos, caída de wifi en una puerta | H23 | Cada manual lo ejecutó alguien que no lo escribió |

### Fase 7. Validación en el clúster

| # | Paso | Aceptación |
|---|---|---|
| 7.1 | Prueba de carga en el clúster con 50.000 entradas y 100 puertas, repitiendo el escenario mixto de CARGA.md | Caudal y latencia iguales o mejores que la línea base de 0.1, con autoescalado activo |
| 7.2 | Prueba de apertura de puertas: pico de escaneos en segundos desde el mínimo de réplicas | Sin errores 5xx. p95 dentro del objetivo (< 1 s por persona) |
| 7.3 | Pruebas de caos: matar pods y nodos, reiniciar la base y medir cuánto tarda en volver, cortar Redis (y perder una zona solo si se activa Multi-AZ) | El sistema sigue validando entradas. Redis caído degrada con elegancia (sin tumbar la API) |
| 7.4 | Prueba de despliegue durante el evento simulado | Cero escaneos perdidos |
| 7.5 | Piloto con celulares reales, siguiendo [PILOTO.md](PILOTO.md) | Informe del piloto y ajustes |

## 7. Orden recomendado y esfuerzo estimado

| Orden | Fase | Esfuerzo orientativo | Por qué en este orden |
|---|---|---|---|
| 1 | 0. Red de seguridad | 1 semana | Sin línea base ni prueba de H09 no se sabe si mejoramos |
| 2 | 1. Integridad y seguridad | 2 semanas | H09 y H10 son los únicos que afectan la corrección, no solo la escala |
| 3 | 2. Contenedor de producción | 1–2 semanas | Prerrequisito de todo lo de Kubernetes |
| 4 | 3. Estado compartido | 2 semanas | Sin esto, escalar réplicas da resultados distintos por pod |
| 5 | 4. Kubernetes | 3 semanas | Depende de las fases 2 y 3 |
| 6 | 5. Impresión | 1–2 semanas | Puede ir en paralelo con la fase 4 |
| 7 | 6. Observabilidad | 1–2 semanas | Empieza en la fase 2 y se completa aquí |
| 8 | 7. Validación | 1–2 semanas | Cierre y decisión de salida a producción |

Los costos por etapa están en la sección 5.3. Total orientativo: **12 a 16 semanas** con una persona, menos si se paraleliza las fases 4, 5 y 6. Son estimaciones sin medir el equipo ni
el proveedor de nube, y cambian cuando se elija proveedor.

## 8. Decisiones

**Tomadas**

| Tema | Decisión |
|---|---|
| Nube | AWS |
| Redis | Se agrega (ElastiCache). Aporta límite de intentos compartido, caché de sesión, caché de snapshot y avisos entre réplicas |
| Impresión | La taquilla tendrá un equipo local. El agente de la fase 5 corre ahí |
| Crecimiento | Empezar pequeño (etapa 0) y subir por etapas según la demanda real |
| Costo | Una sola zona, sin Multi-AZ ni réplicas al inicio. Multi-AZ queda documentado como opción (5.4) |
| RPO | 1 hora como máximo |
| RTO | 5 minutos |

**Pendientes** (no bloquean empezar)

1. Región de AWS. Conviene la más cercana a Paraguay con los servicios necesarios; hay que comparar latencia y precio.
2. Cuándo se espera el primer evento real, para fijar el cierre de la etapa 1.
3. Si la copia de backups a otra región es un requisito o basta con una sola.
4. Presupuesto mensual máximo por etapa, para ajustar la tabla 5.3.

## 9. Qué no se verificó

- No se ejecutó la prueba de carga ni pruebas de caos: no hay clúster. Los números de dimensionamiento son un punto de partida.
- Los índices de H19 son hipótesis hasta correr `EXPLAIN` (paso 0.3).
- No se probó el flujo de impresión contra una impresora real ni la cámara en celulares reales.
- No se revisó el código de las pantallas más allá de lo necesario para este plan.
- La revisión de código fue dirigida (seguridad, concurrencia, escalado), no una auditoría línea por línea de todo el backend.
- Los costos de la sección 5.3 son órdenes de magnitud de memoria, sin consultar la calculadora de AWS ni una región concreta.
- Los tiempos de conmutación de RDS Multi-AZ (1 a 2 minutos) son típicos, no garantizados; los tiempos de recuperación de una instancia en una sola zona no los medí. Ambos se miden en el paso 7.3.
