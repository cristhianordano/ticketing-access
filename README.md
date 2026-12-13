# Acceso: venta de entradas y control de acceso

Plan completo en [PLAN.md](PLAN.md). Decisiones de arquitectura en [docs/adr](docs/adr).

- **Para probar con celulares reales: [docs/PILOTO.md](docs/PILOTO.md)** (pasos, guion del ensayo y qué anotar).
- **Para instalar el entorno (Windows y Linux, paso a paso): [docs/INSTALACION.md](docs/INSTALACION.md)**.
- **Inicio de sesión con Google, invitaciones y roles: [docs/ACCESO.md](docs/ACCESO.md)**.
- **Para entender el proyecto desde cero: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md)** (componentes, modelo de datos y flujos con diagramas).
- **Plan de mejoras y migración a Kubernetes: [docs/PLAN-MEJORAS.md](docs/PLAN-MEJORAS.md)**.
- Resultados de rendimiento: [docs/CARGA.md](docs/CARGA.md).

## Estructura

- `apps/api`: backend (Fastify + Drizzle + PostgreSQL). Un módulo por esquema de la base.
- `apps/backoffice`: panel web de taquilla y soporte (React). Venta, impresión de entradas, caja, búsqueda, reimpresión, cambio de nombre y anulación.
- `apps/door`: app de puerta (PWA en React). Escanea con la cámara, valida sin conexión y sincroniza.
- `packages/ticket-crypto`: formato del QR, firma y verificación. Lo usarán el servidor y la app de puerta.

## Primeros pasos

```bash
pnpm install
pnpm test        # las pruebas levantan su propio PostgreSQL, no requieren Docker
pnpm typecheck
pnpm lint
```

Entorno local completo (requiere Docker Desktop encendido):

```bash
docker compose -f infra/docker/docker-compose.yml up --build -d
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5432/acceso pnpm --filter @acceso/api seed:dev   # una sola vez
curl localhost:3000/health
```

`seed:dev` crea el organizador `demo` con sus usuarios (las claves se imprimen en pantalla) y guarda la clave
privada de firma en `.dev/signing-keys.json`. Detener: `docker compose -f infra/docker/docker-compose.yml down`
(agregar `-v` borra también la base).

## Probar las pantallas

**Todo junto, con HTTPS (recomendado):**

```bash
docker compose -f infra/docker/docker-compose.yml up --build -d
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5432/acceso pnpm --filter @acceso/api seed:dev   # una sola vez
```

| Qué | Dirección |
|---|---|
| Panel (taquilla, soporte, administración, reportes) | https://localhost:8443/ |
| App de puerta | https://localhost:8443/puerta/ |

En Windows el puerto 8443 puede estar reservado (`netsh interface ipv4 show excludedportrange protocol=tcp`). En ese caso
publique `web` en otro, por ejemplo `9443:8443`, y use esa dirección también en `PUBLIC_URL` y en la redirección de Google.

El navegador avisará que el certificado no es de confianza: es el de Caddy, firmado por su propia autoridad local. Para
quitar el aviso, instale su certificado raíz una sola vez (se conserva entre reinicios):

```bash
docker compose -f infra/docker/docker-compose.yml cp web:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
```

**Desde un celular en la misma red:** el certificado debe nombrar la dirección que usa el celular. Levante con la IP de esta PC
(`HOST=192.168.1.50 docker compose -f infra/docker/docker-compose.yml up -d web`), abra `https://192.168.1.50:8443/puerta/`,
permita el puerto 8443 en el firewall de Windows e instale `caddy-root.crt` en el celular
(Android: Ajustes → Seguridad → Instalar certificado CA; iPhone: abrir el archivo, instalar el perfil y luego activarlo en
Ajustes → General → Información → Ajustes de certificados de confianza). **Sin instalar el certificado la cámara abre, pero el
modo sin conexión (service worker) no funciona.** En producción se usa un dominio real y Caddy obtiene el certificado solo
(`HOST=eventos.miempresa.com`).

**Para desarrollar (recarga en vivo):**

```bash
pnpm --filter @acceso/backoffice dev    # http://localhost:5174
pnpm --filter @acceso/door dev          # http://localhost:5173/puerta/  (la cámara funciona en localhost)
pnpm --filter @acceso/door dev:phone    # HTTPS con certificado autofirmado, para un celular de la misma red
```

Usuarios de demostración (organizador `demo`; solo para desarrollo, con `AUTH_DEV_LOGIN=true`; para entrar con Google ver
[docs/ACCESO.md](docs/ACCESO.md)):

| Rol | Documento | Clave | Pantallas |
|---|---|---|---|
| Cajero | 200 | caja-demo | Venta, caja, buscar |
| Supervisor | 400 | super-demo | Lo anterior + panel en vivo, reportes, anular, cortesías; también opera la puerta |
| Puerta | 300 | PIN 1234 | App de puerta |
| Administrador | 100 | admin-demo | Todo, incluida la administración de eventos, sedes y usuarios |

La app de puerta funciona sin internet una vez configurada: guarda las entradas del punto de control en el celular y sube
los ingresos cuando vuelve la conexión. Abre aunque se recargue la página sin internet.

## API v1

Errores en formato `application/problem+json` con el mensaje en español. Token por `Authorization: Bearer <token>` o cookie `session`.
Cada ruta comprueba en el servidor un **permiso**, y el alcance de la asignación (organizador o evento). La columna de roles
resume quién lo tiene; la definición está en `packages/contracts/src/permissions.ts`.

**Sesión y caja**

| Ruta | Roles | Qué hace |
|---|---|---|
| `GET /v1/auth/config` | — | Qué formas de entrar están activas |
| `GET /v1/auth/google/start`, `…/callback` | — | Inicio con Google (`?app=panel\|puerta`, `?invite=`) |
| `GET /v1/auth/memberships`, `POST /v1/auth/select` | — | Elegir organizador cuando hay más de uno |
| `POST /v1/auth/login` | — | Solo desarrollo: `{organizer, document, secret}` → token. Límite de intentos por IP y usuario |
| `POST /v1/devices` | puerta, supervisor | Registra el celular; desde entonces sus peticiones van firmadas (`x-device-proof`) |
| `GET /v1/auth/me`, `POST /v1/auth/logout` | todos | Sesión actual / cerrarla |
| `GET /v1/shifts/current` | cajero, supervisor, admin | Turno abierto con lo que lleva, o `null` |
| `POST /v1/shifts/open`, `POST /v1/shifts/close` | cajero, supervisor, admin | Abrir; cerrar con arqueo (esperado vs. declarado). Solo el admin puede indicar `openingAmount`; el resto abre con el efectivo inicial predeterminado |
| `GET /v1/shifts/opening-default` | cajero, supervisor, admin | Efectivo inicial predeterminado |
| `PUT /v1/admin/opening-default` | admin | Fija el efectivo inicial predeterminado (auditado) |
| `PATCH /v1/shifts/:id/opening` | admin | Corrige el efectivo inicial de un turno abierto (auditado con valor anterior y nuevo) |

**Venta y soporte**

| Ruta | Roles | Qué hace |
|---|---|---|
| `GET /v1/catalog/sale` | cajero, supervisor, admin | Eventos a la venta con tarifas vigentes y cupo disponible |
| `POST /v1/sales` | cajero, supervisor, admin | Vende y devuelve las entradas con su QR. Exige `Idempotency-Key`. Cortesías: solo supervisor/admin. Nombre y documento deben ser coherentes: formato válido y el mismo nombre que ya figura para ese documento (si no, 409 `IDENTITY_CONFLICT`; supervisor/admin lo confirman con `confirmIdentity`) |
| `POST /v1/physical/sales` | cajero, supervisor, admin | Registra la venta de entradas numeradas. La cortesía queda en cero y no suma a la caja |
| `GET /v1/physical/mine` | cajero, supervisor, admin | Números del puesto con su precio y lo vendido en el turno abierto |
| `POST /v1/admin/rates/:id/batches` | quien crea lotes | Crea un lote. Con el mismo `id`, reintentar no lo duplica ni lo reimprime |
| `GET /v1/orders/:id/tickets` | cajero, soporte, supervisor, admin | Reimprime los QR de una orden |
| `GET /v1/tickets/search?q=` | cajero, soporte, supervisor, admin | Por documento, nombre, n.º de entrada u orden (mín. 3 caracteres) |
| `POST /v1/tickets/:id/reissue` | cajero, soporte, supervisor, admin | Reimpresión por pérdida: exige el documento del titular; el QR anterior deja de valer |
| `POST /v1/tickets/:id/rename` | soporte, supervisor, admin | Cambio de nombre oficial; mismo efecto sobre el QR anterior |
| `POST /v1/tickets/:id/void` | supervisor, admin | Anula con motivo (nunca una venta propia); `refund` opcional devuelve el dinero (el efectivo sale de la caja de quien anula) |

**Puerta**

| Ruta | Roles | Qué hace |
|---|---|---|
| `GET /v1/sync/context` | puerta, supervisor | Eventos abiertos con sus fechas y puertas, para configurar el celular |
| `GET /v1/sync/snapshot` | puerta, supervisor | Descarga inicial: entradas del punto, claves públicas y sectores que exigen documento |
| `GET /v1/sync/changes?since=` | puerta, supervisor | Lo que cambió desde el `cursor` de la última sincronización |
| `POST /v1/scans` | puerta, supervisor | `{scanId, qr, sessionId, checkpointId}` → aceptada, rechazada (con motivo) o conflicto |
| `POST /v1/scans/manual` | puerta, supervisor | Ingreso sin QR (dañado): mismas reglas, marcado como manual |
| `POST /v1/sync/scans` | puerta, supervisor | Hasta 500 escaneos hechos sin conexión, con la decisión del celular (`accepted`/`rejected`): lo rechazado solo se registra; reenviar el lote no duplica |

**Administración**

| Ruta | Roles | Qué hace |
|---|---|---|
| `GET/POST /v1/admin/venues`, `POST …/:id/sectors`, `POST …/:id/checkpoints`, `PUT /v1/admin/checkpoints/:id` | admin (leer: también supervisor) | Sedes, sectores y puertas con los sectores que cada una acepta |
| `GET/POST /v1/admin/events`, `GET/PATCH /v1/admin/events/:id`, `POST …/sessions`, `POST …/rates` | admin (leer: también supervisor) | Eventos, fechas, tarifas (la suma de cupos no supera la capacidad del sector) y puesta a la venta |
| `PATCH /v1/admin/rates/:id`, `PUT /v1/admin/events/:id/sectors/:sectorId` | admin | Precio, cupo (no menor a lo vendido), vigencia; documento obligatorio por sector |
| `GET /v1/admin/users`, `PATCH …/:id` | admin | Usuarios, vencimiento y desactivar (cierra sus sesiones) |
| `POST /v1/admin/invitations`, `POST /v1/admin/users/:id/invitation` | admin | Invitar o generar un enlace nuevo |
| `PUT /v1/admin/users/:id/grants` | admin | Asignaciones: rol, evento (opcional) y vencimiento |
| `POST /v1/admin/users`, `POST …/:id/reset-secret` | admin | Solo desarrollo: usuarios con documento y clave |

**Reportes**

| Ruta | Roles | Qué hace |
|---|---|---|
| `GET /v1/reports/events`, `/live`, `/event/:id` | admin, supervisor, contador, organizador | Panel en vivo y cierre del evento. Sin datos personales |
| `GET /v1/reports/cash` | admin, supervisor, contador | Arqueo de todos los turnos |
| `GET /v1/reports/tickets.csv`, `sales.csv`, `cash.csv` | admin, contador | Exportación a Excel (UTF-8 con BOM, separador `;`, celdas neutralizadas contra fórmulas) |

## Cambios en la base

Editar `apps/api/src/db/schema.ts` y correr `pnpm --filter @acceso/api db:generate`. Las garantías que Drizzle no
expresa (RLS, triggers, permisos) van en migraciones SQL manuales (`drizzle-kit generate --custom`).
