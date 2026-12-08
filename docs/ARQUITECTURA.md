# Arquitectura y flujos

Guía para entender el proyecto desde cero. Los diagramas usan Mermaid: GitHub los dibuja al abrir este archivo.
Para el detalle de decisiones, ver [PLAN.md](../PLAN.md) y [docs/adr](adr).

## 1. Qué hace el sistema

Vende **entradas nominativas en taquilla** (nombre y documento por entrada) y **controla el acceso con celulares** en eventos
de 10.000 a 50.000 personas. Tres ideas lo sostienen:

1. **El QR lleva firma digital.** Un QR falso o alterado se detecta incluso sin internet.
2. **La puerta funciona sin conexión.** Cada celular valida solo y sincroniza cuando puede.
3. **Una entrada entra una sola vez por sesión.** Lo garantiza la base de datos, no solo el código.

## 2. Componentes

```mermaid
flowchart LR
  subgraph Cliente["Quién lo usa"]
    CAJ["Cajero / Supervisor / Admin"]
    OPE["Operario de puerta"]
  end

  subgraph Web["Caddy · HTTPS"]
    BO["Panel web<br/>apps/backoffice<br/>React"]
    DOOR["App de puerta PWA<br/>apps/door<br/>React + IndexedDB"]
  end

  API["API<br/>apps/api<br/>Fastify + Drizzle"]
  DB[("PostgreSQL<br/>RLS por organizador")]
  CRYPTO["packages/ticket-crypto<br/>QR + firma Ed25519"]
  PRN["Impresora térmica<br/>entradas con QR"]

  CAJ --> BO
  OPE --> DOOR
  BO -->|"/v1"| API
  DOOR -->|"/v1"| API
  API --> DB
  API --> PRN
  API -. usa .-> CRYPTO
  DOOR -. usa .-> CRYPTO
```

| Ruta | Qué es |
|---|---|
| `apps/api` | Backend. Un módulo por esquema de la base. |
| `apps/backoffice` | Panel de taquilla, soporte, administración y reportes. |
| `apps/door` | App de puerta. Escanea con la cámara, valida sin conexión y sincroniza. |
| `packages/ticket-crypto` | Formato del QR, firma y verificación. **Mismo código en servidor y celular.** |
| `packages/contracts` | Esquemas compartidos entre API y apps (validaciones, permisos y roles). |
| `packages/design` | Tema claro/oscuro y componentes visuales comunes. |
| `infra/docker` | Docker Compose: base, migraciones, API y Caddy. |

En local, Caddy sirve el panel en `https://localhost:8443/`, la puerta en `/puerta/` y la API en `/v1`.

## 3. Módulos del backend

Un solo backend, sin microservicios ([ADR 0001](adr/0001-monolito-modular-y-garantias-en-la-base.md)).
Cada módulo tiene su esquema de PostgreSQL.

```mermaid
flowchart TB
  APP["app.ts · rutas /v1"]
  APP --> ID["identity<br/>Google, invitaciones, permisos, dispositivos"]
  APP --> ADM["admin<br/>sedes, sectores, eventos, tarifas"]
  APP --> CAT["catalog<br/>catálogo de venta"]
  APP --> SAL["sales<br/>venta, cupo, pagos"]
  APP --> CSH["cashier<br/>turnos y arqueo"]
  APP --> TIC["tickets<br/>anular, reimprimir, renombrar"]
  APP --> BAT["batches y physical<br/>entradas pre-impresas"]
  APP --> PRI["printing<br/>ZPL / ESC-POS"]
  APP --> ACC["access<br/>escaneo, check-in, sync"]
  APP --> REP["reports<br/>en vivo, caja, CSV"]
  APP --> AUD["audit<br/>registro inmutable"]
```

## 4. Modelo de datos

Ocho esquemas. Toda tabla con `organizer_id` tiene Row Level Security: un organizador nunca ve datos de otro.

```mermaid
erDiagram
  ORGANIZER ||--o{ VENUE : tiene
  VENUE ||--o{ SECTOR : divide
  VENUE ||--o{ CHECKPOINT : "tiene puertas"
  CHECKPOINT }o--o{ SECTOR : "acepta (checkpoint_sector)"
  ORGANIZER ||--o{ EVENT : organiza
  EVENT ||--o{ EVENT_SESSION : "una por dia/funcion"
  EVENT ||--o{ RATE : "precio por sector y etapa"
  EVENT ||--o{ EVENT_SECTOR : "cupo y documento"
  ORDER ||--o{ TICKET : contiene
  ORDER ||--o{ PAYMENT : "se paga con"
  ORDER ||--o{ REFUND : "devolucion"
  CASH_SHIFT ||--o{ ORDER : "vendida en el turno"
  TICKET ||--o{ PRESENCE : "una por sesion"
  TICKET ||--o{ ENTRY : "cada ingreso"
  TICKET ||--o{ SCAN_ATTEMPT : "cada intento"
  TICKET_BATCH ||--o{ PHYSICAL_TICKET : "lote pre-impreso"
```

| Esquema | Tablas principales |
|---|---|
| `org` | `organizer`, `signing_key` |
| `identity` | `app_user`, `session`, `device` |
| `catalog` | `venue`, `sector`, `checkpoint`, `checkpoint_sector`, `event`, `event_session`, `event_sector`, `rate` |
| `sales` | `order`, `payment`, `refund` |
| `cashier` | `cash_shift` |
| `tickets` | `ticket`, `ticket_batch`, `physical_ticket` |
| `access` | `presence`, `entry`, `scan_attempt` |
| `audit` | `audit_log` |

## 5. El QR

Formato: `AC1.` + base64url(payload ‖ firma). Sin datos personales: nombre y documento **nunca** viajan en el QR.

| Bytes | Campo |
|---|---|
| 0 | Versión del formato |
| 1 | Id de la clave de firma (permite rotar claves) |
| 2–17 | Id de la entrada |
| 18–33 | Id del evento |
| 34–49 | Id del sector |
| 50–51 | Máscara de sesiones válidas (bit 0 = sesión 0) |
| 52 | Revisión (sube con cada reimpresión o cambio de nombre) |
| +64 | Firma Ed25519 sobre los 53 bytes anteriores |

La **clave privada** firma solo en el servidor. Las **claves públicas** viajan al celular para verificar sin internet.
La firma prueba que el QR es auténtico; **no** dice si ya se usó. Eso lo decide la base.

## 6. Flujo: venta en taquilla

```mermaid
sequenceDiagram
  actor C as Cajero
  participant BO as Panel web
  participant API as API
  participant DB as PostgreSQL
  participant P as Impresora

  C->>BO: abre turno de caja
  BO->>API: POST /v1/shifts/open
  C->>BO: elige sector, cantidad, nombre y documento
  BO->>API: POST /v1/sales (con clave de idempotencia)
  API->>DB: descuenta cupo con UPDATE condicional
  Note over API,DB: CHECK sold ≤ quota impide la sobreventa
  API->>DB: crea orden, pagos y entradas
  API->>API: firma cada QR con la clave privada
  API-->>BO: orden con entradas
  BO->>API: POST /v1/orders/:id/print
  API->>P: envía las entradas
  C->>BO: cierra turno
  BO->>API: POST /v1/shifts/close (arqueo)
```

Reglas que aplica la venta: el precio lo calcula el sistema (no el cajero), hay un límite de entradas por documento,
las cortesías solo las emite un supervisor, y **no existe el borrado**: solo anulación con motivo.

## 7. Flujo: escaneo en la puerta

El operario recibe un resultado en pantalla completa: **verde** (entra), **rojo** (rechazada) o **ámbar** (revisar).

```mermaid
flowchart TD
  A["Escanea QR"] --> B{"Firma válida?<br/>verifyTicket"}
  B -- No --> X1["ROJO · entrada no válida<br/>se registra el intento"]
  B -- Sí --> C{"Hay conexión?"}
  C -- Sí --> D["POST /v1/scans<br/>el servidor decide"]
  C -- No --> E["Decide el celular<br/>con su copia local"]
  D --> F{"Resultado"}
  E --> G{"Resultado local"}
  F -- aceptada --> OK["VERDE · nombre y sector<br/>comprobar documento si se exige"]
  F -- rechazada --> NO["ROJO · motivo, hora y puerta<br/>del primer ingreso"]
  G -- aceptada --> OK2["VERDE · se guarda en la cola de envío"]
  G -- rechazada --> NO2["ROJO · se guarda en la cola de envío"]
```

### La decisión del servidor (`checkIn`)

Se evalúa en orden. El primer fallo corta y devuelve el motivo.

```mermaid
flowchart TD
  S["checkIn"] --> P1{"Punto de control<br/>existe y es puerta?"}
  P1 -- No --> E1["Error"]
  P1 -- Sí --> T1{"Existe la entrada?"}
  T1 -- No --> R1["unknown_ticket / not_sold"]
  T1 -- Sí --> T2{"Anulada?"}
  T2 -- Sí --> R2["void"]
  T2 -- No --> T3{"Revisión coincide<br/>con el QR?"}
  T3 -- No --> R3["replaced · hay un QR más nuevo"]
  T3 -- Sí --> T4{"Vale para<br/>esta sesión?"}
  T4 -- No --> R4["wrong_session"]
  T4 -- Sí --> T5{"La puerta acepta<br/>este sector?"}
  T5 -- No --> R5["wrong_sector"]
  T5 -- Sí --> L["INSERT en access.presence<br/>clave primaria ticket + sesión"]
  L --> W{"Ganó el INSERT?"}
  W -- Sí --> OK["ACEPTADA"]
  W -- No --> U["already_used<br/>con hora y puerta del primero"]
```

**El cerrojo:** insertar la fila en `access.presence` *es* entrar. Su clave primaria `(ticket_id, session_id)` hace que, si dos
puertas escanean la misma entrada a la vez, PostgreSQL deje pasar a una sola. Además la lectura de la entrada usa
`FOR SHARE`, así que una anulación y un escaneo simultáneos no pueden dejar a alguien "anulado y adentro".

## 8. Flujo: modo sin conexión y sincronización

```mermaid
sequenceDiagram
  actor O as Operario
  participant D as App de puerta
  participant L as IndexedDB del celular
  participant API as API
  participant DB as PostgreSQL

  Note over D,API: Antes del evento, con conexión
  D->>API: GET /v1/sync/snapshot
  API-->>D: entradas del evento, claves públicas, anulaciones
  D->>L: guarda copia local

  Note over O,D: Durante el evento, sin conexión
  O->>D: escanea QR
  D->>D: verifica la firma con la clave pública
  D->>L: busca la entrada, marca ingreso, la agrega a la cola
  D-->>O: verde o rojo en menos de 1 s

  Note over D,API: Cuando vuelve la conexión
  D->>API: POST /v1/sync/scans (lotes de 100)
  API->>DB: checkIn por cada uno, con offline=true
  API-->>D: aceptado, rechazado o conflict
  D->>O: alerta si hubo doble ingreso
  D->>API: GET /v1/sync/changes?since=...
  API-->>D: ventas nuevas, anulaciones, reemisiones
  D->>L: aplica los cambios
```

- Cada escaneo lleva un `scanId` generado en el celular, así **reenviar un lote no duplica nada** (idempotencia).
- Si dos puertas sin conexión dejaron pasar la misma entrada, el servidor lo registra como `conflict` y avisa al panel.
- Una entrada con firma válida que no está en la copia local (vendida después de la última sincronización) se muestra como
  **no verificada**.
- Al celular solo baja lo mínimo: nombre y últimos dígitos del documento.

## 9. Flujo: cambios después de la venta

| Acción | Endpoint | Qué pasa con el QR anterior |
|---|---|---|
| Anular (con devolución) | `POST /v1/tickets/:id/void` | Queda inválido. Genera egreso en caja. |
| Reimprimir por pérdida | `POST /v1/tickets/:id/reissue` | Sube la `revision`. El QR viejo da `replaced`. |
| Cambiar nombre | `POST /v1/tickets/:id/rename` | Sube la `revision`. El QR viejo da `replaced`. |

Los celulares se enteran con la siguiente sincronización.

## 10. Garantías que viven en la base

| Garantía | Mecanismo |
|---|---|
| No hay sobreventa | `CHECK (sold <= quota)` y `UPDATE` condicional |
| Un ingreso por entrada y sesión | Clave primaria `(ticket_id, session_id)` en `access.presence` |
| Nada se borra de la auditoría | Trigger que bloquea `UPDATE`, `DELETE` y `TRUNCATE` en `audit` |
| Aislamiento entre organizadores | Row Level Security con el rol `acceso_app`, que además no puede borrar |
| Reintentos seguros | Ids UUID v7 generados por la app y el celular |

Toda operación de negocio corre dentro de `withTenant`, que declara el organizador de la transacción.
Si agregas una tabla con `organizer_id`, habilita RLS en su migración: hay una prueba que lo exige.

## 11. Acceso, roles y pantallas

Se entra con **Google y por invitación** ([ACCESO.md](ACCESO.md)). La API hace OpenID Connect con PKCE, guarda su propia
sesión en una cookie `HttpOnly` y en cada petición lee las asignaciones vigentes. Una asignación es un rol en todo el
organizador o en un evento. En la puerta, el celular registra una clave que no se puede extraer y firma cada petición.

```mermaid
sequenceDiagram
  participant N as Navegador
  participant A as API
  participant G as Google
  N->>A: /v1/auth/google/start
  A-->>N: cookie cifrada (state, nonce, PKCE) y redirección
  N->>G: elige la cuenta
  G-->>N: redirección con el código
  N->>A: /v1/auth/google/callback
  A->>G: canjea el código (PKCE)
  G-->>A: id_token
  A->>A: invitación o cuenta ya vinculada (sub)
  A-->>N: cookie de sesión
```


| Rol | Entra a |
|---|---|
| Cajero | Venta, caja, búsqueda |
| Puerta | App de puerta |
| Supervisor | Lo del cajero, panel en vivo, reportes, anular, cortesías. También opera la puerta |
| Administrador | Todo, incluida la administración de eventos, sedes y usuarios |

El plan prevé además soporte, contador/auditor y organizador externo.

## 12. Cómo se prueba

- `pnpm test`: las pruebas levantan su propio PostgreSQL embebido (no requieren Docker) y cubren concurrencia real:
  30 cajas por 10 lugares, 50 escaneos simultáneos, anular contra escanear.
- Rendimiento: 280 escaneos/s sostenidos con 50.000 entradas ([CARGA.md](CARGA.md)).
- Celulares reales: [PILOTO.md](PILOTO.md). Es el mayor riesgo pendiente.

## 13. Qué falta

Control en dos niveles (predio y zona), abonos con re-ingreso, revocación remota de dispositivos, producción en la nube,
retención de datos personales y venta online. El detalle está en [PLAN.md](../PLAN.md).
