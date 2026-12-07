# Entorno de pruebas en Kubernetes (kind)

Guía completa y detallada: [docs/INSTALACION.md](../../../docs/INSTALACION.md), parte C. Las herramientas se instalan con `bash infra/k8s/dev/install-tools.sh`.

Levanta el sistema completo en un clúster `kind` local: base, migración, API (2 réplicas) y panel + puerta tras Caddy.

```bash
export PATH=$HOME/.local/bin:$PATH
kind create cluster --name acceso
docker build -f apps/api/Dockerfile -t acceso-api:dev . && docker build -f infra/docker/web.Dockerfile -t acceso-web:dev .
kind load docker-image acceso-api:dev acceso-web:dev --name acceso
kubectl apply -f infra/k8s/dev/acceso.yaml   # la API espera el secreto; ver abajo
```

El secreto de claves de firma sale del seed y no se versiona (`.dev/` está ignorado):

```bash
kubectl -n acceso port-forward svc/db 5433:5432 &
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5433/acceso SIGNING_KEYS_FILE=$PWD/.dev/k8s-keys.json pnpm --filter @acceso/api seed:dev
kubectl -n acceso create secret generic signing-keys --from-file=signing-keys.json=.dev/k8s-keys.json
```

Ver el sistema: `kubectl -n acceso port-forward svc/web 8443:8443` y abrir https://localhost:8443/ (o `k9s -n acceso`).
Con ingress (Contour, sin tocar el servicio): pasos en [INSTALACION.md, C.6b](../../../docs/INSTALACION.md). Abre https://acceso.localhost:9443/ con `kubectl -n projectcontour port-forward svc/envoy 9443:443`. No uses ingress-nginx (retirado en marzo de 2026).
Desde otros equipos de la red local: [INSTALACION.md, C.6c](../../../docs/INSTALACION.md).
Inicio de sesión: el acceso de desarrollo viene activado (`ConfigMap` `acceso-config`). Para Google, crear el `Secret`
`google-oauth` ([docs/ACCESO.md](../../../docs/ACCESO.md)).

Actualizar tras cambiar el código (el Job de migración no se puede modificar, hay que recrearlo):

```bash
docker build -f apps/api/Dockerfile -t acceso-api:dev . && docker build -f infra/docker/web.Dockerfile -t acceso-web:dev .
kind load docker-image acceso-api:dev acceso-web:dev --name acceso
kubectl -n acceso scale deploy/api --replicas=0     # si la migración no es compatible con la versión anterior
kubectl -n acceso delete job migrate --ignore-not-found
kubectl apply -f infra/k8s/dev/acceso.yaml
kubectl -n acceso wait --for=condition=complete job/migrate
kubectl -n acceso rollout restart deploy/api deploy/web
```

En macOS las herramientas se instalan con `brew install kind kubernetes-cli helm k9s` (el script es para Linux).

Borrar todo: `kind delete cluster --name acceso`.
