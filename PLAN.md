# Plan de ejecución: Sistema de venta y control de acceso a eventos

Versión 3 · Estado: **decisiones principales tomadas, quedan pendientes menores (sección 14)** · Sin código

---

## Estado de avance

**Hecho y probado** (la suite automática corre contra PostgreSQL real; las pantallas se probaron en un navegador contra la API real):

| Hito | Evidencia |
|---|---|
| Monorepo (pnpm, TypeScript estricto, Biome, CI), Docker Compose con base, API y Caddy, ADR 0001 | Compose levantado y probado de punta a punta |
| `ticket-crypto`: formato de QR, firma Ed25519, verificación, caso fijo | 9 pruebas |
| Modelo de datos completo, RLS por organizador, auditoría inmutable, rol sin DELETE, 6 migraciones aplicadas sobre datos existentes | Pruebas de aislamiento y de garantías |
| Venta con cupo atómico, límite por documento, idempotencia, turno de caja obligatorio, cortesías solo supervisor | Pruebas de concurrencia (30 cajas por 10 lugares) |
| Validación de ingreso con cerrojo atómico; anular vs. escanear sin carrera; conflictos sin conexión; reintentos idempotentes | 50 escaneos simultáneos; prueba de mutación |
| Inicio con Google por invitación, sesiones revocables, permisos por rol y por evento, celular de puerta registrado ([ADR 0002](docs/adr/0002-acceso-con-google-y-rbac.md)), errores RFC 9457 en español | Pruebas HTTP |
| Anulación con devolución, reimpresión por pérdida, cambio de nombre, búsqueda, arqueo con devoluciones | Pruebas de dominio y HTTP |
| API de sincronización: contexto, descarga inicial, cambios incrementales, subida con decisión del celular, ingreso manual | Pruebas HTTP y navegador |
| Panel de taquilla y soporte: venta con vuelto, impresión 80 mm, caja, búsqueda y acciones | Navegador |
| Administración: sedes, sectores, puertas, eventos, fechas, tarifas (cupo ≤ capacidad), documento obligatorio por sector, usuarios | 12 pruebas + navegador |
| Panel en vivo (aforo, ritmo por minuto, por sector y puerta, conflictos, intentos con entradas usadas), cierre del evento, arqueo, CSV para Excel | 14 pruebas + navegador |
| App de puerta PWA: cámara, validación sin conexión, cola de envío, búsqueda manual, avisos, documento por comprobar | 22 pruebas del núcleo + navegador con cámara simulada |
| HTTPS con Caddy: panel `/`, puerta `/puerta/`, API `/v1`, CSP y cabeceras. La PWA abre y valida **tras recargar sin internet** | Navegador sobre HTTPS |
| Prueba de carga con 50.000 entradas: 280 escaneos/s sostenidos (meta 100), descarga inicial de 0,8 MB, 100 celulares sincronizando sin frenar los escaneos | `docs/CARGA.md`. Encontró y corrigió un cuello de botella en la sincronización |
| Acceso desde celulares por la red local (`HOST=<IP>`), certificado raíz descargable desde el navegador | Probado por la IP de la red; falta un celular real |

**Pendiente:**

| Hito | Nota |
|---|---|
| Prueba en celulares reales (Android e iPhone), con luz de día y red saturada | Requiere equipos y la sede. Es el mayor riesgo que queda |
| Control en dos niveles (predio y zona), abonos con re-ingreso, revocación remota de dispositivos | Fase 2. El control de zonas responde "no soportado" |
| Producción en la nube, backups gestionados, monitoreo, Terraform, claves de firma en un gestor de secretos | Fase 3 |
| Retención y anonimización de datos personales; revisión legal en Paraguay (datos, facturación electrónica) | Pendiente de asesor |
| Venta online con pasarela de pago | Fase 4 |

Desviaciones respecto a este plan, por decisión técnica:
- La firma Ed25519 usa `@noble/ed25519` en servidor y puerta (mismo código en ambos), en lugar de `node:crypto` en el servidor.
- Las pruebas usan PostgreSQL 18 embebido (real, con concurrencia) para no depender de Docker. La producción exige PostgreSQL 16 o superior.
- Sin Turborepo por ahora: `pnpm -r` alcanza.
- Interfaces con CSS simple en lugar de Tailwind y shadcn/ui; sin router ni TanStack Query (pocas pantallas). El lector de QR es `jsQR` en todos los navegadores.
- El panel en vivo consulta cada 3 segundos en lugar de usar SSE: es suficiente y más simple de operar.
- La puerta se publica en `/puerta/` bajo el mismo dominio y certificado que el panel.

---

## 0. Resumen ejecutivo

Sistema nuevo, sin dependencias de sistemas anteriores, para **vender entradas nominativas en taquilla y validar el acceso desde celulares** en eventos de **10.000 a 50.000 personas**, con muchos accesos separados entre sí, varios operarios por puerta y control en dos niveles (predio y sector). Opera en **Paraguay** y se diseña como **plataforma multi-organizador** desde el inicio.

Bases que no se negocian, porque cambiarlas después cuesta caro:
1. **QR con ID y firma digital.** No se puede falsificar y permite validar sin internet.
2. **App de puerta que funciona sin conexión.** En un estadio, la red móvil se satura. Cada puerta valida sola y sincroniza.
3. **Validación atómica en el servidor.** Una entrada entra una sola vez por sesión, aunque dos puertas la escaneen a la vez.
4. **Nada se borra.** Anulaciones, cambios y devoluciones quedan con motivo, usuario y hora.
5. **Datos separados por organizador** desde el modelo.

---

## 1. Decisiones tomadas

| Tema                   | Decisión                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| Sistema                | Nuevo, reemplazo total. Sin migración de datos                                                              |
| App de puerta          | PWA con modo offline. Luego la misma app empaquetada como app Android                                       |
| QR                     | ID + firma digital (Ed25519), sin datos personales                                                          |
| Conectividad           | Offline obligatorio. Wifi dedicado para staff y datos móviles como respaldo                                 |
| Tamaño                 | 10.000 a 50.000 asistentes por evento                                                                       |
| Accesos                | Sectores con puertas propias, puertas de acceso libre, varios operarios por puerta y control en dos niveles |
| Eventos                | Simultáneos, de varios días y abonos. Sedes fijas reutilizables y sedes variables                           |
| Canal de venta         | Solo taquilla                                                                                               |
| Datos del asistente    | Nombre y documento, uno por cada entrada                                                                    |
| Entrega                | Entrada impresa con QR                                                                                      |
| Medios de pago         | Efectivo con arqueo, POS, transferencia o QR de pago, cortesías                                             |
| Cambios post-venta     | Anulación con motivo, reimpresión por pérdida, cambio de nombre, devolución de dinero                       |
| Precios                | Por sector, por etapa, con límite de entradas por documento                                                 |
| Verificación en puerta | Nombre y sector en pantalla. Documento obligatorio configurable por evento                                  |
| Entrada ya usada       | Rechazo con detalle (hora y puerta) y alerta al panel. **Sin excepciones manuales**                         |
| Re-ingreso             | Configurable por evento                                                                                     |
| Equipos y personal     | Celulares de la empresa y propios. Personal fijo y eventual                                                 |
| Hosting                | Desarrollo y MVP en local con Docker. Producción en nube gestionada                                         |
| Reportes               | Panel en vivo, post-evento, caja y exportación a Excel/CSV                                                  |
| Roles                  | Admin, taquilla, puerta, supervisor, soporte, contador/auditor, organizador externo                         |
| País                   | Paraguay                                                                                                    |
| Datos personales       | Se anonimizan tras el plazo legal                                                                           |
| Modelo                 | Multi-organizador desde el diseño                                                                           |
| Plazo                  | Sin fecha fija. Priorizar calidad, con piloto antes de un evento grande                                     |

---

## 2. Métricas de éxito

| Métrica                                            | Meta piloto                      | Meta estadio                     |
| -------------------------------------------------- | -------------------------------- | -------------------------------- |
| Tiempo por persona en puerta (escaneo → resultado) | < 1,5 s                          | < 1 s                            |
| Ingresos duplicados aceptados (online)             | 0                                | 0                                |
| Ingresos duplicados aceptados (offline)            | Detectados y reportados el 100 % | Detectados y reportados el 100 % |
| Entradas falsificadas aceptadas                    | 0                                | 0                                |
| Sobreventa por sector                              | 0                                | 0                                |
| Puerta operativa sin internet                      | Sí                               | Sí                               |
| Diferencias de caja no explicadas                  | 0                                | 0                                |
| Capacitación de un operario eventual               | < 10 minutos                     | < 10 minutos                     |
| Escaneos sostenidos en el servidor                 | 20 / s                           | 100 / s                          |

**Dimensionamiento de puertas** (para planificar con el organizador):

> carriles necesarios = asistentes ÷ (minutos de apertura × personas por minuto por carril)

Ejemplo: 50.000 personas en 90 minutos, a 12 personas por minuto por carril sin control de documento → **≈ 47 carriles**. Con documento (≈ 6 por minuto) → **≈ 93 carriles**. Esto define cuántos celulares y operarios hacen falta, y por qué el documento conviene configurarlo por sector y no para todo el estadio.

---

## 3. Puntos flojos típicos y cómo se cubren

### 3.1 Venta en taquilla

| #   | Punto flojo                                        | Cómo se cubre                                                                                    | Fase          |
| --- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------- |
| V1  | Sobreventa con varias taquillas vendiendo a la vez | Descuento de cupo atómico por sector y sesión                                                    | 1             |
| V2  | Operador vende por fuera o se queda con efectivo   | Toda venta atada al usuario y a su turno de caja. Arqueo obligatorio al cerrar                   | 1             |
| V3  | Cortesías sin control                              | Cupo de cortesías por evento. Solo supervisor las emite y quedan en reporte                      | 1             |
| V4  | Borrado de ventas                                  | No existe el borrado. Solo anulación con motivo                                                  | 1             |
| V5  | Acaparamiento y reventa                            | Límite de entradas por documento y por evento                                                    | 1             |
| V6  | Precio equivocado o etapa vencida                  | Precio calculado por el sistema según sector y etapa, no tipeado por el operador                 | 1             |
| V7  | Devolución sin respaldo                            | Devolución = anulación + egreso de caja con medio de pago y referencia                           | 1             |
| V8  | Pago por transferencia o POS no conciliado         | Se exige número de operación o referencia. Reporte de conciliación por medio de pago             | 1             |
| V9  | Entrada perdida                                    | Reimpresión con documento del titular: QR nuevo, el anterior queda inválido en todas las puertas | 1             |
| V10 | Reventa informal o cambio de titular               | Cambio de nombre oficial que reemite el QR e invalida el anterior                                | 1             |
| V11 | Error de tipeo en el documento                     | Validación de formato de cédula paraguaya y confirmación antes de emitir                         | 1             |
| V12 | Impresora térmica falla en hora pico               | Reimpresión inmediata desde la orden y segunda impresora por taquilla                            | 1 / Operación |

### 3.2 Validación en puerta

| #   | Punto flojo                                               | Cómo se cubre                                                                                                 | Fase      |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------- |
| P1  | QR falsificado o fotocopiado con otro número              | Firma digital: un QR alterado no pasa, incluso sin internet                                                   | 1         |
| P2  | Fotocopia o foto de una entrada real                      | Uso único por sesión. El segundo escaneo muestra hora y puerta del primero y alerta al panel                  | 1         |
| P3  | Dos puertas escanean la misma entrada a la vez (online)   | Validación atómica en el servidor                                                                             | 1         |
| P4  | Red móvil saturada en el estadio                          | App offline-first: valida localmente y sincroniza en segundo plano                                            | 1         |
| P5  | Misma entrada en dos puertas desconectadas a la vez       | Sincronización cada 2–3 s por wifi de staff. Sectores asignados a puertas. Conflictos marcados en el panel    | 1         |
| P6  | Entrada de otro sector, otro evento u otra fecha          | El QR lleva evento, sector y sesiones válidas. Cada punto de control sabe qué acepta                          | 1         |
| P7  | Entrada anulada o reemplazada usada offline               | Las anulaciones se propagan a los celulares con la sincronización. El panel muestra el retraso de cada puerta | 1         |
| P8  | QR dañado o mal impreso                                   | Ingreso manual del código y búsqueda por documento                                                            | 1         |
| P9  | Control en dos niveles mal resuelto                       | Puntos de control de tipo "predio" (consume el ingreso) y "zona" (verifica sector, no consume)                | 2         |
| P10 | Abonos de varios días                                     | Un ingreso por sesión. El abono muestra las sesiones restantes                                                | 2         |
| P11 | Re-ingreso                                                | Configurable por evento. Con re-ingreso, se registra salida y entrada                                         | 2         |
| P12 | Operario se equivoca                                      | Pantalla completa verde, roja o ámbar, sonido y vibración distintos, motivo en una línea                      | 1         |
| P13 | Celular propio del operario con datos de 50.000 personas  | Solo se descarga lo mínimo (nombre y últimos dígitos del documento), cifrado, y se borra al cerrar el evento  | 1         |
| P14 | Personal eventual que sigue con acceso después del evento | Usuarios eventuales con vencimiento automático al cerrar el evento                                            | 1         |
| P15 | Celular perdido o robado                                  | Revocación remota del dispositivo y de la sesión                                                              | 2         |
| P16 | Reloj del celular desfasado                               | Hora del servidor en cada sincronización. Los registros usan esa hora                                         | 1         |
| P17 | Batería agotada                                           | Checklist con power banks y celular de respaldo por puerta                                                    | Operación |

### 3.3 Datos, operación y negocio

| #   | Punto flojo                       | Cómo se cubre                                                                                                     | Fase                  |
| --- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------- |
| D1  | Pérdida de datos                  | Backups automáticos y restauración probada                                                                        | 1 local / 3 nube      |
| D2  | Sin trazabilidad ante un reclamo  | Auditoría inmutable de ventas, cambios, escaneos y accesos                                                        | 1                     |
| D3  | Un organizador ve datos de otro   | Aislamiento por organizador en todas las consultas y pruebas automáticas que lo verifican                         | 1                     |
| D4  | Datos personales retenidos de más | Anonimización automática tras el plazo legal                                                                      | 3                     |
| D5  | No se sabe qué pasa en vivo       | Panel con aforo actual, ingresos por minuto, puerta y sector, rechazos y estado de sincronización de cada celular | 1 básico / 2 completo |
| D6  | Filtración de la clave de firma   | Clave por organizador, fuera del código, con procedimiento de rotación                                            | 1                     |

---

## 4. Arquitectura

### 4.1 Vista general

```
   TAQUILLAS (PC + impresora térmica)          PUERTAS (celulares)
              │                                  │  PWA / app Android
              │ HTTPS                            │  base local cifrada
              ▼                                  ▼  sincronización cada 2–3 s
   ┌─────────────────────────────────────────────────────────┐
   │                     SERVIDOR CENTRAL                     │
   │  Organizadores · Eventos · Venta · Caja · Validación ·   │
   │  Sincronización de puertas · Panel en vivo · Auditoría   │
   └─────────────────────────────────────────────────────────┘
              │                                  │
         PostgreSQL                       Backups / logs
```

### 4.2 Principios

- **La base central es la verdad.** La puerta decide sola cuando no hay red, pero el servidor resuelve y reporta los conflictos.
- **El QR prueba autenticidad. La base prueba uso.**
- **Nada se borra:** cambios de estado con motivo.
- **Operaciones idempotentes:** reenviar un escaneo o una venta no duplica nada.
- **Las garantías críticas viven en la base de datos**, no solo en el código: restricciones únicas, transacciones y permisos.
- **La puerta nunca debe pensar:** verde, rojo o ámbar, y una línea de motivo.
- **Tecnología aburrida y probada.** Cada pieza nueva tiene que justificar su costo de operación.

---

## 4A. Lineamientos de arquitectura para iniciar la construcción

### 4A.1 Estilo: monolito modular

Un solo servicio de backend, dividido internamente en módulos con fronteras estrictas. **No microservicios en esta etapa.**

| Por qué monolito modular                                            | Por qué no microservicios ahora                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Cupos, ventas y validación necesitan transacciones en una sola base | Transacciones distribuidas agregan fallas difíciles de diagnosticar |
| Un equipo chico despliega y depura un solo servicio                 | Cada servicio suma despliegue, monitoreo y red                      |
| Los módulos con fronteras claras se pueden extraer después          | No hay hoy un módulo con carga que justifique separarlo             |

**Módulos y responsabilidades:**

| Módulo          | Responsabilidad                                                        | Esquema en la base     |
| --------------- | ---------------------------------------------------------------------- | ---------------------- |
| `identity`      | Usuarios, roles, sesiones, dispositivos, PIN                           | `identity`             |
| `organizations` | Organizadores, claves de firma                                         | `org`                  |
| `catalog`       | Sedes, sectores, puntos de control, eventos, sesiones, tarifas, etapas | `catalog`              |
| `sales`         | Órdenes, pagos, cupos, límites por documento, cortesías                | `sales`                |
| `cashier`       | Turnos de caja, arqueos, devoluciones                                  | `cashier`              |
| `tickets`       | Emisión, firma, anulación, reemplazo, impresión                        | `tickets`              |
| `access`        | Validación, ingresos, sincronización de puertas, conflictos            | `access`               |
| `reporting`     | Panel en vivo, reportes, exportaciones                                 | vistas de solo lectura |
| `audit`         | Registro inmutable de acciones                                         | `audit`                |

**Reglas de frontera:**
- Un módulo solo lee o escribe las tablas de su propio esquema.
- Los módulos se llaman entre sí por su interfaz pública (funciones exportadas en `index.ts`), nunca importando archivos internos. Se controla con una regla de lint.
- `access` es el primer candidato a separarse como servicio si la carga lo exige en Fase 4.

### 4A.2 Stack tecnológico

**Backend**

| Necesidad               | Tecnología                                                          | Por qué                                                                   |
| ----------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Runtime                 | Node.js 22 LTS                                                      | Soporte largo, mismo lenguaje que el frontend                             |
| Lenguaje                | TypeScript en modo estricto                                         | Errores en compilación, no en el evento                                   |
| Framework HTTP          | Fastify                                                             | Rápido, maduro, con validación de esquemas integrada                      |
| Validación y contratos  | Zod, compartido entre backend y frontend                            | Un solo esquema valida en el formulario y en la API                       |
| Documentación de API    | OpenAPI generado desde los esquemas Zod                             | La documentación nunca queda desactualizada                               |
| Acceso a datos          | Drizzle ORM con migraciones SQL versionadas                         | Tipado completo y SQL explícito para las transacciones críticas           |
| Base de datos           | PostgreSQL 16+                                                      | Transacciones, restricciones, Row Level Security, `LISTEN/NOTIFY`         |
| Tareas en segundo plano | pg-boss (cola sobre PostgreSQL)                                     | Reportes, exportaciones, anonimización y envío de alertas sin sumar Redis |
| Tiempo real             | Server-Sent Events + `LISTEN/NOTIFY`                                | Panel en vivo funcionando con varias instancias del servidor              |
| Contraseñas             | Argon2id                                                            | Estándar actual para hash de contraseñas                                  |
| Sesiones                | Cookie `httpOnly`, `secure`, `SameSite=strict`, guardada en la base | Revocables al instante (dispositivos robados, eventuales vencidos)        |
| Firma de QR             | Ed25519: `node:crypto` en el servidor, `@noble/ed25519` en la app   | Firmas cortas (QR chico, lectura rápida), librería auditada               |
| Logs                    | Pino, en JSON estructurado                                          | Búsqueda rápida durante un incidente                                      |
| Trazas y métricas       | OpenTelemetry                                                       | Independiente del proveedor de nube                                       |
| Errores                 | Sentry (backend, panel y app de puerta)                             | Se ve el error del celular de la Puerta 12 con su contexto                |

**Frontend (panel web y app de puerta)**

| Necesidad                | Tecnología                                               | Por qué                                                                     |
| ------------------------ | -------------------------------------------------------- | --------------------------------------------------------------------------- |
| Framework                | React 19 + Vite + TypeScript                             | Ecosistema amplio, fácil contratar y mantener                               |
| Ruteo                    | TanStack Router                                          | Rutas tipadas                                                               |
| Datos del servidor       | TanStack Query                                           | Caché, reintentos y estados de carga resueltos                              |
| Formularios              | React Hook Form + Zod compartido                         | Misma validación que el backend                                             |
| UI del panel             | Tailwind CSS + shadcn/ui                                 | Componentes accesibles y editables, sin dependencia de una librería cerrada |
| UI de la puerta          | Componentes propios mínimos                              | Pantallas grandes y simples, carga rápida en celulares viejos               |
| PWA                      | vite-plugin-pwa (Workbox)                                | Instalable, funciona sin conexión                                           |
| Base local en el celular | IndexedDB con Dexie                                      | Consultas rápidas sobre decenas de miles de entradas                        |
| Lectura de QR en la PWA  | `BarcodeDetector` nativo con respaldo `zxing-wasm`       | Rápido donde existe, compatible donde no                                    |
| App Android              | Capacitor + ML Kit (`@capacitor-mlkit/barcode-scanning`) | Mismo código que la PWA, lectura más rápida y robusta                       |
| Impresión                | Plantilla HTML de 80 mm con impresión del navegador      | Sin drivers. ESC/POS solo si la velocidad lo exige                          |

**Calidad y pruebas**

| Necesidad                                               | Tecnología                                                     |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| Lint y formato                                          | ESLint + Prettier (o Biome)                                    |
| Pruebas unitarias e integración                         | Vitest                                                         |
| Pruebas con PostgreSQL real (concurrencia, aislamiento) | Testcontainers                                                 |
| Pruebas de punta a punta (taquilla y puerta)            | Playwright, con modo offline simulado                          |
| Pruebas de carga                                        | k6                                                             |
| CI                                                      | GitHub Actions: lint, tipos, pruebas, build de imágenes Docker |

**Infraestructura**

| Necesidad                   | Desarrollo y MVP                            | Producción                                                                 |
| --------------------------- | ------------------------------------------- | -------------------------------------------------------------------------- |
| Ejecución                   | Docker Compose                              | Contenedores gestionados: AWS ECS Fargate (recomendado) o Google Cloud Run |
| Base de datos               | PostgreSQL en contenedor                    | AWS RDS PostgreSQL Multi-AZ (o Cloud SQL)                                  |
| HTTPS                       | Caddy con certificado local (mkcert)        | Balanceador gestionado con certificado automático                          |
| Estáticos (panel y PWA)     | Servidos por Caddy                          | CDN (CloudFront o Cloud CDN)                                               |
| Secretos y claves de firma  | Archivo `.env` local, fuera del repositorio | Secrets Manager / KMS                                                      |
| Infraestructura como código | —                                           | Terraform                                                                  |
| Región                      | —                                           | São Paulo (`sa-east-1`), la más cercana a Paraguay                         |

### 4A.3 Estructura del repositorio

Monorepo con pnpm workspaces y Turborepo:

```
acceso/
├── apps/
│   ├── api/              Backend Fastify (monolito modular)
│   │   └── src/modules/  identity, organizations, catalog, sales, cashier,
│   │                     tickets, access, reporting, audit
│   ├── backoffice/       Panel web: admin, taquilla, soporte, supervisor, reportes
│   └── door/             App de puerta (PWA + Capacitor Android)
├── packages/
│   ├── contracts/        Esquemas Zod y tipos compartidos de la API
│   ├── ticket-crypto/    Formato del QR, firma y verificación (mismo código en servidor y puerta)
│   ├── ui/               Componentes compartidos
│   └── config/           Configuración compartida de TypeScript, ESLint y Vitest
├── infra/
│   ├── docker/           docker-compose, Caddy
│   └── terraform/        Producción (Fase 3)
└── docs/
    ├── adr/              Decisiones de arquitectura registradas
    └── runbooks/         Operación del día del evento y contingencias
```

`ticket-crypto` es el paquete más crítico: define el formato del QR. Se versiona y se prueba con casos fijos para que servidor y celulares nunca discrepen.

### 4A.4 Lineamientos de datos

| Regla                 | Detalle                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| Identificadores       | UUID v7: ordenables por tiempo y generables en el celular sin conflictos                           |
| Fechas                | `timestamptz` en UTC. Se muestran en hora de Asunción (`America/Asuncion`)                         |
| Dinero                | Enteros en guaraníes (PYG no usa decimales). Nunca `float`                                         |
| Multi-organizador     | `organizer_id` en toda tabla de negocio + Row Level Security de PostgreSQL como segunda barrera    |
| Un ingreso por sesión | Restricción única en la base sobre (entrada, sesión) para ingresos aceptados                       |
| Cupos                 | Actualización condicional (`vendidas < cupo`) dentro de la transacción de venta                    |
| Límite por documento  | Verificado dentro de la misma transacción de venta                                                 |
| Auditoría             | Tabla de solo inserción. El usuario de la aplicación no tiene permiso de `UPDATE` ni `DELETE`      |
| Sin borrado           | Estados con motivo. Ninguna tabla de negocio expone borrado                                        |
| Migraciones           | Solo hacia adelante, revisadas en PR, compatibles con la versión anterior durante el despliegue    |
| Crecimiento           | Tablas de ingresos e intentos particionadas por evento cuando superen decenas de millones de filas |

### 4A.5 Lineamientos de API

| Regla        | Detalle                                                                               |
| ------------ | ------------------------------------------------------------------------------------- |
| Estilo       | REST con JSON, versionada (`/v1`)                                                     |
| Contratos    | Definidos en `packages/contracts`. OpenAPI generado                                   |
| Idempotencia | Header `Idempotency-Key` obligatorio en ventas, pagos, devoluciones y sincronización  |
| Errores      | Formato estándar RFC 9457 (Problem Details), con mensajes en español para el operario |
| Paginación   | Por cursor, no por página                                                             |
| Autorización | Verificada en cada endpoint por rol, organizador y evento                             |
| Límites      | Rate limit por usuario y por dispositivo                                              |

### 4A.6 Protocolo de sincronización de la puerta

1. **Descarga inicial:** foto del evento para el punto de control, con un número de versión.
2. **Bandeja de salida en el celular:** cada ingreso se guarda localmente con un UUID v7 generado en el celular, antes de mostrar el resultado.
3. **Subida:** la bandeja se envía en lotes. El servidor es idempotente por UUID, así que reenviar no duplica.
4. **Bajada incremental:** el celular pide "cambios desde la versión N" (ingresos de otras puertas, anulaciones, reemplazos).
5. **Frecuencia:** cada 2–3 s con red; reintento con espera creciente sin red.
6. **Conflictos:** el servidor conserva el primer ingreso y marca el resto como conflicto en el panel.

### 4A.7 Escalabilidad prevista

| Etapa                           | Cómo escala                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| MVP local                       | Un contenedor de API y uno de base                                                                                                        |
| Estadio (Fase 2–3)              | API sin estado en varias instancias detrás del balanceador. Base Multi-AZ. El panel en vivo funciona entre instancias con `LISTEN/NOTIFY` |
| Muchos organizadores (Fase 3–4) | Réplica de lectura para reportes. Particionado de ingresos por evento. PgBouncer para conexiones                                          |
| Carga muy alta (Fase 4)         | Extraer el módulo `access` como servicio propio. Recién ahí evaluar Redis o una cola dedicada                                             |

### 4A.8 Lo que no usamos (y por qué)

| Tecnología        | Motivo                                                                              |
| ----------------- | ----------------------------------------------------------------------------------- |
| Microservicios    | Complejidad operativa sin beneficio a esta escala                                   |
| Kubernetes        | Los contenedores gestionados cubren la necesidad con mucho menos mantenimiento      |
| Kafka / RabbitMQ  | pg-boss y `LISTEN/NOTIFY` alcanzan. Se reevalúa en Fase 4                           |
| Redis (al inicio) | PostgreSQL cubre sesiones, colas y notificaciones. Se suma solo si la carga lo pide |
| GraphQL           | REST con contratos tipados es más simple de cachear, asegurar y depurar             |
| Bases NoSQL       | Cupos, ventas y validación necesitan transacciones fuertes                          |
| Blockchain / NFT  | La firma digital resuelve la autenticidad sin su costo ni complejidad               |

### 4A.9 Prácticas de desarrollo

- **Decisiones registradas:** cada decisión importante va como ADR en `docs/adr`.
- **Ramas cortas y PR revisado** antes de integrar a `main`. CI en verde obligatorio.
- **Pruebas obligatorias** en todo cambio que toque cupos, validación, caja, firma o aislamiento entre organizadores.
- **Configuración por variables de entorno**, validada al arrancar. Si falta algo, el servidor no arranca.
- **Versionado de la app de puerta:** el servidor rechaza versiones demasiado viejas y pide actualizar antes del evento.
- **Definición de terminado:** código, pruebas, documentación de API y runbook actualizado si cambia la operación.

---

## 5. Modelo de datos

| Entidad            | Campos clave                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| Organizador        | nombre, RUC, clave de firma activa, estado                                                                 |
| Sede               | organizador, nombre, dirección, reutilizable                                                               |
| Sector             | sede, nombre, aforo                                                                                        |
| Punto de control   | sede, nombre, tipo (predio / zona), sectores que acepta                                                    |
| Evento             | organizador, sede, nombre, política de re-ingreso, documento obligatorio (por sector), estado              |
| Sesión             | evento, fecha y hora de apertura y cierre (una por día en eventos de varios días)                          |
| Tarifa             | evento, sector, etapa, precio, cupo, vigencia, sesiones incluidas (para abonos)                            |
| Orden              | evento, vendedor, turno de caja, comprador, total                                                          |
| Pago               | orden, medio (efectivo / POS / transferencia / cortesía), monto, referencia                                |
| Entrada            | orden, tarifa, titular (nombre y documento), código, versión de QR, estado                                 |
| Ingreso            | entrada, sesión, punto de control, dispositivo, operario, dirección (entra / sale), hora, online / offline |
| Intento de escaneo | código leído, resultado, motivo, punto, dispositivo, hora                                                  |
| Turno de caja      | usuario, taquilla, apertura, cierre, montos declarados y calculados                                        |
| Usuario            | nombre, documento, rol por organizador y evento, vencimiento (eventuales)                                  |
| Dispositivo        | identificador, punto de control, usuario en turno, último sync, estado                                     |
| Auditoría          | actor, acción, entidad, antes, después, hora                                                               |

### 5.1 Ciclo de vida de una entrada

```
venta ──► EMITIDA ──(escaneo en predio)──► ADENTRO ⇄ AFUERA   (solo si hay re-ingreso)
             │                                │
             │                                └─► en abonos, vuelve a EMITIDA para la siguiente sesión
             ├─► ANULADA     (anulación o devolución)
             └─► REEMPLAZADA (reimpresión o cambio de nombre) ──► nueva EMITIDA
```

### 5.2 Respuesta en puerta

| Situación                       | Pantalla | Mensaje                                      |
| ------------------------------- | -------- | -------------------------------------------- |
| Válida para este punto y sesión | Verde    | Nombre, sector y "Pedir documento" si aplica |
| Ya ingresó en esta sesión       | Roja     | "Ya ingresó 21:04 · Puerta 12"               |
| Anulada                         | Roja     | "Entrada anulada"                            |
| Reemplazada                     | Roja     | "Entrada reemplazada: pedir la nueva"        |
| Otro sector u otro evento       | Ámbar    | "Sector Platea: ir a Puerta 4"               |
| Fuera de la sesión (abonos)     | Ámbar    | "Válida para: sábado 15"                     |
| Firma inválida                  | Roja     | "Entrada no válida"                          |
| No se pudo leer                 | Gris     | "Reintentar o ingresar código"               |

---

## 6. Validación y sincronización

### 6.1 Contenido del QR

Identificador de entrada, organizador, evento, sector, sesiones válidas, versión y firma. **Sin nombre ni documento.** Nombre, sector y evento van impresos en texto en el papel.

### 6.2 Preparación del celular (antes de abrir puertas)

1. El operario inicia sesión y escanea el QR de su punto de control (asignación en un paso).
2. El celular descarga:
   - La clave pública del organizador.
   - Las entradas válidas para ese punto, con nombre y documento, para buscar sin conexión. Se borran al cerrar la sesión; van cifrados con una clave del dispositivo (H12).
   - La lista de anuladas y reemplazadas.
3. La app muestra "Listo para validar" solo cuando la descarga está completa.

### 6.3 Validación de cada escaneo

1. La app verifica la firma localmente. Si falla, rechaza.
2. Verifica evento, sector, sesión y estado contra su base local.
3. **Con red:** confirma con el servidor, que hace el cambio de estado atómico y responde.
4. **Sin red o si el servidor tarda más de 800 ms:** decide con la base local, guarda el ingreso como pendiente y sigue.
5. Cada 2–3 segundos sincroniza en ambos sentidos: sube ingresos pendientes y baja ingresos de otras puertas y anulaciones.

### 6.4 Conflictos offline

Si dos puertas desconectadas aceptan la misma entrada, el servidor conserva el primer ingreso, marca el segundo como **conflicto** y lo muestra en el panel con ambas puertas y horas. Riesgo residual aceptado y medido. Se reduce con wifi de staff y con sectores asignados a puertas.

### 6.5 Cierre del evento

Al cerrar el evento, cada celular sube lo pendiente, borra los datos locales y cierra la sesión. Los usuarios eventuales vencen.

---

## 7. Experiencia de cada rol

### 7.1 Puerta

- Inicio en un paso: usuario, PIN y QR del punto de control.
- Cámara siempre abierta y lista para el siguiente escaneo.
- Resultado a pantalla completa, legible a un metro, con sonido y vibración distintos.
- Botones grandes: linterna, ingresar código, buscar por documento.
- Indicador permanente de conexión: online / sin conexión / pendientes por subir.
- Contador de ingresos del punto.

### 7.2 Taquilla

- Apertura de caja con monto inicial.
- Venta: sector → cantidad → nombre y documento por entrada → medio de pago → imprimir.
- Cupo disponible y etapa vigente visibles siempre.
- Aviso automático al superar el límite por documento.
- Cierre de caja: monto declarado contra el calculado, por medio de pago, con diferencias registradas.

### 7.3 Soporte

- Búsqueda por documento, nombre o código.
- Reimpresión y cambio de nombre, invalidando el QR anterior.
- Historial de la entrada: venta, cambios e intentos de escaneo.

### 7.4 Supervisor

- Panel en vivo de su evento con alertas de doble uso, conflictos offline y puertas sin sincronizar.
- Emisión de cortesías dentro del cupo. Anulaciones y devoluciones.

### 7.5 Administración y organizador

- Admin: organizadores, sedes, sectores, puntos de control, eventos, sesiones, tarifas, etapas, cupos y usuarios.
- Organizador externo: reportes de sus eventos. No ve otros organizadores.
- Contador/auditor: solo lectura de ventas, caja y auditoría.

---

## 8. Seguridad, privacidad y cumplimiento

| Área               | Medida                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| Transporte         | HTTPS en todo (también obligatorio para la cámara en la PWA)                                              |
| Autenticación      | Contraseña con hash fuerte y PIN para operarios. Sesión por turno                                         |
| Autorización       | Roles por organizador y evento. Prueba automática de aislamiento entre organizadores                      |
| Firma de QR        | Ed25519, una clave por organizador, guardada fuera del código, con rotación                               |
| Datos en celulares | Mínimos, cifrados y borrados al cerrar el evento. Crítico con celulares propios                           |
| Abuso              | Límite de intentos en login, búsqueda y validación                                                        |
| Auditoría          | Registro de acciones sensibles, no editable desde la aplicación                                           |
| Retención          | Anonimización de nombre y documento tras el plazo legal; ventas y estadísticas se conservan               |
| Normativa          | Ley paraguaya de protección de datos personales y plazos fiscales: **validar con asesor legal en Fase 0** |

---

## 9. Roadmap por fases

No se pasa a la siguiente fase sin cumplir sus criterios de aceptación.

### Fase 0: Fundaciones

| Entregable                                       | Detalle                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Decisiones pendientes cerradas                   | Sección 14                                                                               |
| Revisión legal                                   | Datos personales, plazo de retención y si se requiere comprobante fiscal                 |
| Prototipo de pantallas de puerta y taquilla      | En papel o clicable, probado con 3–5 operarios reales                                    |
| Esqueleto del monorepo                           | Estructura de la sección 4A.3, CI en verde, Docker Compose con API, base, panel y app    |
| `ticket-crypto`                                  | Formato del QR, firma y verificación con casos de prueba fijos (primera pieza de código) |
| ADRs iniciales                                   | Monolito modular, stack, formato de QR, protocolo de sincronización                      |
| Modelo de datos y reglas de validación aprobados | Incluye estados, conflictos offline y multi-organizador                                  |

**Criterio de salida:** operarios entienden el prototipo sin explicación y el alcance de la Fase 1 está firmado.

### Fase 1: MVP para un evento piloto (≈ 1.000 a 5.000 personas, un día)

| Incluye                                                                                                | Cubre                |
| ------------------------------------------------------------------------------------------------------ | -------------------- |
| Organizadores, sedes, sectores, puntos de control, eventos y tarifas por sector y etapa                | V6                   |
| Usuarios y roles, incluidos eventuales con vencimiento                                                 | P14                  |
| Taquilla completa: venta nominativa, límite por documento, cuatro medios de pago, cortesías, impresión | V1, V3, V5, V8, V11  |
| Turnos y arqueo de caja                                                                                | V2                   |
| Anulación, devolución, reimpresión y cambio de nombre                                                  | V4, V7, V9, V10      |
| QR firmado por organizador                                                                             | P1, D6               |
| App de puerta PWA offline-first con sincronización                                                     | P2–P8, P12, P13, P16 |
| Panel en vivo básico con alertas de doble uso y conflictos                                             | D5                   |
| Auditoría y aislamiento entre organizadores                                                            | D2, D3               |
| Backups locales                                                                                        | D1                   |

**Criterios de aceptación:**
- 100 ventas simultáneas sobre 10 lugares: exactamente 10 vendidas.
- 50 escaneos simultáneos de la misma entrada (online): exactamente 1 aceptado.
- Puerta 30 minutos sin red: sigue validando y sincroniza sin pérdidas al volver.
- Dos puertas offline aceptan la misma entrada: el conflicto aparece en el panel.
- QR modificado o generado por fuera: rechazado el 100 % de las veces, con y sin red.
- Arqueo de un turno con los cuatro medios de pago: cero diferencias no explicadas.
- Un usuario de un organizador no puede ver datos de otro (prueba automática).
- Operario eventual valida correctamente tras 10 minutos de capacitación.
- Ensayo de campo con celulares de la empresa y propios, Android e iPhone.
- **Evento piloto real** con un plan de contingencia (listado impreso por sector como último recurso).

### Fase 2: Listo para estadio (10.000 a 50.000)

| Incluye                                                                       | Cubre |
| ----------------------------------------------------------------------------- | ----- |
| Control en dos niveles (predio y zona)                                        | P9    |
| Eventos de varios días y abonos                                               | P10   |
| Re-ingreso configurable                                                       | P11   |
| App Android con Capacitor para celulares de la empresa                        | —     |
| Registro y revocación de dispositivos                                         | P15   |
| Panel completo: aforo por sector, ingresos por minuto, estado de cada celular | D5    |
| Pruebas de carga a escala estadio                                             | —     |

**Criterios de aceptación:**
- Prueba de carga: 100 escaneos por segundo sostenidos durante 30 minutos, con 100 dispositivos simulados sincronizando.
- Ensayo con 50+ celulares en una sede real, con la red saturada a propósito.
- Abono de 3 días: un ingreso por día y rechazo en el día no incluido.
- Dispositivo revocado deja de validar en su próxima sincronización.
- Evento real de 10.000+ personas sin ingresos duplicados online.

### Fase 3: Producción en la nube y operación multi-organizador

| Incluye                                                          | Cubre |
| ---------------------------------------------------------------- | ----- |
| Despliegue en nube gestionada con alta disponibilidad            | —     |
| Backups gestionados y restauración probada                       | D1    |
| Monitoreo y alertas (latencia, errores, puertas sin sincronizar) | —     |
| Alta de organizadores externos con su clave de firma             | D6    |
| Reportes post-evento, de caja y exportación Excel/CSV            | —     |
| Anonimización automática por retención                           | D4    |

**Criterios de aceptación:**
- Restauración completa de la base en menos de 1 hora, probada.
- Caída de una instancia del servidor sin cortar la validación en puertas.
- Dos organizadores con eventos simultáneos sin cruce de datos.

### Fase 4: Crecimiento (según demanda, fuera del alcance actual)

- Venta online con pasarela de pago paraguaya.
- Facturación electrónica (SIFEN / e-Kuatia) si la revisión legal lo exige.
- Pulseras con QR o RFID para eventos de varios días.
- Lectores dedicados (Zebra, Honeywell) para accesos de alto flujo.
- App iPhone nativa si hay demanda real.
- QR dinámico para eventos de alto riesgo de reventa.

---

## 10. Plan de pruebas

| Tipo         | Qué se prueba                                                  | Cuándo                                    |
| ------------ | -------------------------------------------------------------- | ----------------------------------------- |
| Unitarias    | Estados, reglas de validación, firma, cálculo de precio y cupo | Cada cambio                               |
| Concurrencia | Sobreventa, doble escaneo, ventas en varias taquillas          | Cada cambio en venta o validación         |
| Offline      | Corte de red, reconexión, conflictos, anulaciones tardías      | Cada cambio en la app de puerta           |
| Aislamiento  | Ningún organizador accede a datos de otro                      | Cada cambio en la API                     |
| Seguridad    | QR adulterados, roles, fuerza bruta, datos en el celular       | Cada fase                                 |
| Carga        | 100 escaneos/s y 100 dispositivos sincronizando                | Fase 2 y antes de cada evento grande      |
| Usabilidad   | Operarios reales sin ayuda                                     | Fase 0, Fase 1 y cada cambio de pantallas |
| Campo        | Sede real, celulares reales, red saturada                      | Antes del piloto y de cada sede nueva     |
| Recuperación | Restaurar backup, caída del servidor                           | Cada fase                                 |

---

## 11. Operación del día del evento

**Días previos**
- Calcular carriles con la fórmula de la sección 2 y asignar operarios y celulares.
- Cerrar la venta anticipada o definir el cupo de taquilla del día.
- Verificar backup y configuración de puertas, sectores y sesiones.

**Antes de abrir puertas**
- Cada celular: sesión iniciada, punto asignado, descarga completa ("Listo para validar"), prueba con una entrada de prueba.
- Wifi de staff verificado en cada acceso. Batería y power bank.
- Supervisor con el panel en vivo abierto.
- Listado impreso por sector como último recurso.

**Durante**
- Monitorear puertas sin sincronizar, dobles usos y conflictos.
- Plan escrito para: caída de wifi, caída del servidor, celular roto, impresora sin papel.

**Cierre**
- Sincronización final y borrado de datos en los celulares.
- Arqueo de todas las cajas.
- Reporte post-evento y revisión de incidentes.

---

## 12. Entorno local con Docker (desarrollo y MVP)

| Servicio | Función                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------- |
| `api`    | Servidor Fastify                                                                                |
| `db`     | PostgreSQL con volumen persistente                                                              |
| `web`    | Panel de administración, taquilla y soporte                                                     |
| `door`   | App de puerta (PWA)                                                                             |
| `proxy`  | Caddy con HTTPS local (mkcert), obligatorio para usar la cámara desde celulares en la red local |

El mismo `docker-compose` define las variables que luego se usan en la nube, para que el paso a producción sea solo configuración.

---

## 13. Riesgos del proyecto

| Riesgo                                            | Probabilidad | Impacto  | Mitigación                                                                     |
| ------------------------------------------------- | ------------ | -------- | ------------------------------------------------------------------------------ |
| Wifi de staff insuficiente en estadio             | Media        | Alto     | Offline-first, ensayo de campo con red saturada, datos móviles de respaldo     |
| Conflictos offline frecuentes                     | Media        | Medio    | Sectores asignados a puertas, sincronización cada 2–3 s, reporte de conflictos |
| Celulares propios muy viejos o lentos             | Media        | Medio    | Requisitos mínimos publicados y prueba de cada equipo antes del evento         |
| Filas largas en la taquilla del día               | Media        | Alto     | Venta anticipada en taquilla, varias taquillas, impresoras de respaldo         |
| Operarios eventuales sin experiencia              | Alta         | Medio    | Pantallas a prueba de error y capacitación de 10 minutos                       |
| Requisito legal no previsto (datos o facturación) | Media        | Alto     | Revisión legal en Fase 0                                                       |
| Cambios de alcance durante la Fase 1              | Alta         | Medio    | Alcance firmado. Los cambios pasan a la fase siguiente                         |
| Filtración de la clave de firma                   | Baja         | Muy alto | Clave por organizador, fuera del código, rotación documentada                  |

---

## 14. Decisiones pendientes

| #   | Decisión                                      | Opciones                                                                              | Recomendación                                                                                     | Bloquea                   |
| --- | --------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------- |
| 1   | Cómo se resuelven los problemas en puerta     | Puesto de soporte por acceso / búsqueda en la app / ingreso manual / supervisor móvil | Ingreso manual y búsqueda en la app en Fase 1; puesto de soporte por grupo de accesos en estadios | Fase 1                    |
| 2   | Plazo legal de retención de datos             | Según asesor legal                                                                    | —                                                                                                 | Fase 3                    |
| 3   | ¿Se emite comprobante fiscal por venta?       | Sí (SIFEN) / No / Más adelante                                                        | Confirmar con asesor                                                                              | Fase 1 si es obligatorio  |
| 4   | Ritmo de llegada esperado al abrir puertas    | Personas por minuto en el pico                                                        | —                                                                                                 | Fase 2 (carriles y carga) |
| 5   | Equipos mínimos para celulares propios        | Versión de Android/iOS y cámara                                                       | Android 10+ / iOS 16+                                                                             | Fase 1                    |
| 6   | Hardware de taquilla                          | Impresora térmica de 80 mm, PC o tablet                                               | Impresora térmica USB o red + PC                                                                  | Fase 1                    |
| 7   | ¿Quién aprueba el alcance y prueba cada fase? | Persona del cliente                                                                   | —                                                                                                 | Fase 0                    |
| 8   | Presupuesto y modelo de cobro                 | Por desarrollo / por entrada / suscripción                                            | —                                                                                                 | Fase 0                    |
| 9   | Evento piloto                                 | Evento concreto de 1.000–5.000 personas                                               | —                                                                                                 | Fin de Fase 1             |
