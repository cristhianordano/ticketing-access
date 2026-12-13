# 0002. Acceso con Google y permisos por rol y alcance

Estado: **aceptada**. Fecha: 2026-12-06.

## Contexto

Hoy se entra con organizador, documento y contraseña (PIN en la puerta). Cada usuario tiene un solo rol de siete, válido para
todo el organizador, y cada ruta de la API enumera a mano los roles que pasan. `PLAN.md` pide roles por organizador y por evento
y personal eventual que venza solo.

## Decisiones

1. **Todos entran con Google**, incluida la puerta.
2. **Solo invitados.** Una cuenta de Google sin invitación no entra.
3. **OIDC directo en la API**, sin Keycloak ni servicio de identidad aparte.
4. **Roles fijos en código**, compuestos de permisos, asignados por organizador o por evento, con vencimiento.
5. **El acceso con contraseña queda solo para desarrollo y pruebas.**
6. **La sesión de puerta dura lo que dura el evento y queda atada al celular.**

## Inicio de sesión

- Authorization Code con PKCE, `state` y `nonce`, con la librería `openid-client`. Alcances: `openid email profile`.
- El navegador no guarda tokens de Google. La API valida el `id_token` y crea **su propia sesión** (la tabla actual), en una cookie
  `HttpOnly`, `Secure`, `SameSite=Strict`.
- `state`, `nonce` y el verificador PKCE viajan en una cookie cifrada de 10 minutos (`SameSite=Lax`), no en la memoria del
  proceso: cualquier réplica puede atender el regreso de Google.
- La persona se identifica por `sub`. El correo no se usa como identificador.
- Rutas: `GET /v1/auth/google/start` y `GET /v1/auth/google/callback`.

### Invitación

1. Un administrador invita un correo y elige rol, alcance y vencimiento.
2. Se genera un enlace de un solo uso, válido 72 horas. El portal lo muestra para copiarlo (no hay envío de correo todavía).
3. La persona abre el enlace y entra con Google. El correo debe coincidir y estar verificado; ahí se guarda su `sub`.

El enlace es necesario porque Google solo garantiza el correo en `@gmail.com` y en dominios Workspace.

### Primer administrador

Un comando (`identity:invite-admin`) crea la primera invitación. En Kubernetes se ejecuta como Job.

## Modelo de datos

| Tabla | Cambio |
|---|---|
| `identity.app_user` | Es la pertenencia a un organizador. Agrega `email` y `google_sub`, únicos por organizador. `document` pasa a opcional. `role` se elimina al final de la migración |
| `identity.role_assignment` | Nueva: `user_id`, `role`, `event_id` (vacío = todo el organizador), `expires_at`, `granted_by`, `revoked_at` |
| `identity.invitation` | Nueva: usuario, hash del token, `expires_at`, `used_at`. El usuario y sus asignaciones se crean al invitar y no puede entrar hasta aceptar |
| `identity.session` | Agrega `auth_method` y `device_id` |
| `identity.device` | Agrega la clave pública del celular |

Quien pertenece a varios organizadores elige uno después de entrar. Las tablas nuevas llevan la misma seguridad por fila (RLS).

## Permisos

El mapa de rol a permisos vive en `packages/contracts`, para que la API lo aplique y el panel muestre solo lo permitido. La API
comprueba permisos (`ticket.void`), nunca nombres de rol. La matriz **reproduce lo que hoy permite cada ruta**.

Roles: **Ad** administrador, **Su** supervisor, **Ca** cajero, **So** soporte, **Pu** puerta, **Co** contador, **Or** organizador externo.

| Permiso | Ad | Su | Ca | So | Pu | Co | Or |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `shift.operate` (abrir y cerrar caja propia) | ✓ | ✓ | ✓ | | | | |
| `shift.manage_opening` (efectivo inicial) | ✓ | | | | | | |
| `sale.create` | ✓ | ✓ | ✓ | | | | |
| `sale.courtesy` | ✓ | ✓ | | | | | |
| `sale.confirm_identity` | ✓ | ✓ | | | | | |
| `ticket.read` (buscar, ver QR) | ✓ | ✓ | ✓ | ✓ | | | |
| `ticket.print` | ✓ | ✓ | ✓ | ✓ | | | |
| `ticket.reissue` | ✓ | ✓ | ✓ | ✓ | | | |
| `ticket.rename` | ✓ | ✓ | | ✓ | | | |
| `ticket.void` | ✓ | ✓ | | | | | |
| `event.read` (administración) | ✓ | ✓ | | | | | |
| `event.manage` (sedes, eventos, tarifas) | ✓ | | | | | | |
| `user.manage` | ✓ | | | | | | |
| `physical.assign`, `physical.control` | ✓ | ✓ | | | | | |
| `physical.sell` (vender, devolver, anular números) | ✓ | ✓ | ✓ | | | | |
| `batch.manage` | ✓ | ✓ | | | | | |
| `batch.stock` | ✓ | ✓ | ✓ | | | | |
| `report.view` | ✓ | ✓ | | | | ✓ | ✓ |
| `report.cash` | ✓ | ✓ | | | | ✓ | |
| `report.export` | ✓ | | | | | ✓ | |
| `gate.scan` | | ✓ | | | ✓ | | |

### Alcance por evento

- Una asignación con evento solo vale para ese evento. Si la ruta recibe una orden, entrada, tarifa o lote, la API averigua su
  evento antes de decidir, y los listados se filtran por los eventos permitidos.
- Lo que no pertenece a un evento (caja, usuarios, sedes) exige alcance de organizador. Excepción: `shift.operate` basta con
  tener el permiso en cualquier evento.
- El organizador externo se asigna siempre por evento.

### Reglas contra el abuso

- Nadie se asigna permisos a sí mismo.
- No se puede quitar ni desactivar al último administrador.
- Invitar, asignar y revocar quedan en la auditoría.
- Los permisos se leen en cada petición: revocar surte efecto de inmediato. Un celular sin conexión se entera al reconectar.

## Puerta

- Al iniciar sesión, el celular crea un par de claves con WebCrypto (la privada no se puede extraer) y registra la pública.
- Sus peticiones van firmadas (al estilo DPoP, RFC 9449): copiar la cookie a otro equipo no sirve.
- Se elige evento y punto de control. La sesión vence 6 horas después de la última fecha del evento.
- La prueba firma método, ruta y hora (margen de 5 minutos). No se recuerdan las pruebas usadas: hacerlo exige almacenamiento
  compartido entre réplicas, y las operaciones de puerta son idempotentes.
- La app pide un **PIN local** para desbloquearse.
- Los escaneos pendientes **no se borran** al vencer la sesión; se suben tras volver a entrar.
- Cada escaneo guarda `device_id` (cierra el hallazgo H11).

## Desarrollo y pruebas

`AUTH_DEV_LOGIN=true` conserva el acceso con documento y clave. La API **no arranca** si está activo y `PUBLIC_URL` no es
`localhost`. Lo usan las pruebas automáticas, la carga y las pruebas con varios roles.

## Configuración en Google y Kubernetes

- En Google Cloud: pantalla de consentimiento *External* y un cliente OAuth web con la redirección
  `https://localhost:8443/v1/auth/google/callback`.
- En el clúster: `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` en un `Secret`; `PUBLIC_URL` como configuración. La API necesita
  salida a internet hacia Google.
- Los celulares quedan fuera hasta tener un dominio (Google no admite una IP como redirección).

## Plan por fases

Cada fase deja el sistema funcionando y con pruebas.

| Fase | Contenido | Necesita Google |
|---|---|---|
| 1 | Permisos y `role_assignment`; las rutas comprueban permisos. Sin cambios visibles | No |
| 2 | Alcance por evento y pruebas de que no se cruza entre eventos | No |
| 3 | Invitaciones, OIDC, selección de organizador y panel de usuarios | Sí |
| 4 | Puerta: registro del celular, firma de peticiones y vencimiento por evento | Sí |
| 5 | Retirar `role` y las contraseñas de producción; manifiestos con `Secret` | Sí |

## Consecuencias

- Desaparecen las contraseñas que administrar; la verificación en dos pasos queda en manos de Google.
- Cada operario eventual necesita una cuenta de Google y conexión al iniciar sesión.
- Una caída de Google impide entrar, pero no afecta a las sesiones abiertas.

## Cuestiones resueltas

1. **Nadie anula una venta que hizo**, tampoco un administrador: lo hace otra persona.
2. **La puerta pide un PIN local** para desbloquearse.
