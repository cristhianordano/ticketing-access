# Acceso: inicio de sesión y permisos

Cómo configurar Google, invitar usuarios y qué puede hacer cada rol. Las decisiones y sus motivos están en
[ADR 0002](adr/0002-acceso-con-google-y-rbac.md).

## 1. Dos formas de entrar

| Forma | Cuándo | Cómo se activa |
|---|---|---|
| **Google** (por invitación) | Producción y pruebas reales | `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` |
| **Documento y clave** | Desarrollo, pruebas automáticas y carga | `AUTH_DEV_LOGIN=true` |

La API **no arranca** si `AUTH_DEV_LOGIN=true` y `PUBLIC_URL` no es `localhost`, ni si no hay ninguna forma de entrar.

## 2. Crear las credenciales en Google (una vez)

1. En https://console.cloud.google.com cree un proyecto (o elija uno).
2. **APIs y servicios → Pantalla de consentimiento de OAuth**: tipo *Externo*. Alcances: solo `openid`, `email` y `profile`
   (no requieren verificación de Google). Mientras la app esté en modo de prueba, agregue los correos que van a entrar como
   *usuarios de prueba*.
3. **Credenciales → Crear credenciales → ID de cliente de OAuth → Aplicación web**.
4. En **URI de redireccionamiento autorizados** agregue exactamente:
   `https://localhost:8443/v1/auth/google/callback` (con el mismo puerto que use en `PUBLIC_URL`)
5. Copie el identificador y el secreto. **No los escriba en el repositorio ni los pegue en un chat.**

Google no admite una dirección IP como redirección: para entrar con Google desde celulares hace falta un dominio, y entonces
`PUBLIC_URL` y la redirección usan ese dominio.

## 3. Darle las credenciales al sistema

**Docker Compose** (se leen del entorno de la terminal):

```bash
export GOOGLE_CLIENT_ID=...  GOOGLE_CLIENT_SECRET=...
docker compose -f infra/docker/docker-compose.yml up -d api
```

**Kubernetes** (kind):

```bash
read -r GOOGLE_CLIENT_ID; read -rs GOOGLE_CLIENT_SECRET
kubectl -n acceso create secret generic google-oauth \
  --from-literal=client-id="$GOOGLE_CLIENT_ID" --from-literal=client-secret="$GOOGLE_CLIENT_SECRET"
kubectl -n acceso rollout restart deploy/api
```

La dirección pública y el acceso de desarrollo están en el `ConfigMap` `acceso-config` de `infra/k8s/dev/acceso.yaml`.

## 4. Primer administrador

El organizador ya debe existir (`seed:dev` crea `demo`). El comando imprime un enlace de un solo uso:

```bash
# Compose
docker compose -f infra/docker/docker-compose.yml exec api \
  node_modules/.bin/tsx src/db/invite-admin.ts --organizer demo --email persona@gmail.com --name "Nombre"
# Kubernetes
kubectl -n acceso exec deploy/api -- \
  node_modules/.bin/tsx src/db/invite-admin.ts --organizer demo --email persona@gmail.com --name "Nombre"
```

Abra el enlace, pulse **Entrar con Google** y elija esa cuenta. Invite un **segundo administrador**: es el respaldo si el
primero pierde su cuenta.

## 5. Invitar al resto

En el panel, **Usuarios → Invitar usuario**: nombre, correo de Google, rol y alcance (todo el organizador o un evento) y,
para personal eventual, vencimiento. Copie el enlace y envíelo. Sirve una vez, durante 72 horas y solo con ese correo.

- **Permisos**: reemplaza las asignaciones. Surte efecto en la petición siguiente.
- **Nuevo enlace**: desvincula la cuenta anterior y cierra sus sesiones.
- **Desactivar**: cierra sus sesiones al instante.
- Nadie cambia sus propios permisos y siempre debe quedar un administrador.

## 6. Puerta

1. El operario acepta su invitación (el enlace abre el panel; si solo es de puerta, el panel lo envía a `/puerta/`).
2. En `/puerta/` pulsa **Entrar con Google**. El celular queda registrado y crea un **PIN local**.
3. Elige evento, fecha y puerta. La sesión dura hasta 6 horas después de la última fecha del evento (máximo 8 días).

El PIN se pide al abrir la app o tras 5 minutos en segundo plano, también sin conexión. Tras cinco intentos fallidos se
cierra la sesión y hay que volver a entrar. Si el servidor no responde, la sesión no se cierra: se espera 30 segundos y
el doble en cada error siguiente, hasta 15 minutos. Los escaneos pendientes de subir se conservan. El PIN **no cifra**
los datos: nombres y documentos se guardan cifrados con una clave del dispositivo que el navegador no deja leer (H12), lo que protege
contra copias de la base, no contra un celular desbloqueado. Al cerrar la sesión se borra la copia de las entradas (nombres y cédulas); los escaneos
pendientes de subir se conservan.

Si el reloj del celular está muy desfasado, la app lo compensa con la hora del servidor.

## 7. Roles

Cada permiso está en `packages/contracts/src/permissions.ts`; la matriz completa, en el ADR 0002. En resumen:

| Rol | Hace |
|---|---|
| Administrador | Todo salvo operar la puerta |
| Supervisor | Vende, anula, cortesías, control físico, lotes, reportes y puerta |
| Cajero | Venta, caja, búsqueda y reimpresión |
| Soporte | Búsqueda, reimpresión y cambio de nombre |
| Puerta | Escanear |
| Contador / auditor | Reportes y exportaciones |
| Organizador externo | Reportes de los eventos que se le asignen |

**Nadie anula una venta que hizo**: tiene que hacerlo otro supervisor o administrador.

## 8. Al actualizar una instalación existente

La migración conserva lo que cada usuario tenía y elimina la columna `role`. **No es compatible con la versión anterior en
paralelo**: detenga la API vieja, aplique las migraciones y arranque la nueva (en Kubernetes, `kubectl -n acceso delete job
migrate` antes de volver a aplicar el manifiesto). Los usuarios creados con documento no tienen correo: invítelos de nuevo
para que entren con Google.
