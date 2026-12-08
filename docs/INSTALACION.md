# Instalación del entorno (Windows y Linux)

Guía paso a paso para dejar el proyecto corriendo en una máquina nueva. Hay tres niveles; cada uno se apoya en el anterior:

| Nivel | Para qué | Qué necesita |
|---|---|---|
| **A. Desarrollo y pruebas** | Editar código, correr `pnpm test`, `lint`, `typecheck` | Git, Node.js 24, pnpm |
| **B. Pila completa con Docker Compose** | Ver el panel y la app de puerta funcionando, probar con celulares | Nivel A + Docker |
| **C. Kubernetes local (kind)** | Probar despliegues, sondas, autoescalado y carga | Nivel B + kubectl, kind, helm, k6, k9s |

Si solo vas a programar, basta el nivel A. Si vas a probar el sistema entero, llega al B. El C es para el trabajo de
[PLAN-MEJORAS.md](PLAN-MEJORAS.md).

**Qué se verificó y qué no.** Los pasos de Windows se probaron en **Windows con WSL2 y Docker Desktop**. Los pasos de **Linux nativo** siguen
los mismos comandos pero **no se ejecutaron en una máquina Linux real**: si algo falla, el apartado [Solución de problemas](#solución-de-problemas)
y un aviso al equipo ayudan a corregir la guía.

---

## 0. Antes de empezar

### 0.1 Requisitos de hardware

| Recurso | Nivel A | Nivel B | Nivel C |
|---|---|---|---|
| Memoria RAM libre | 4 GB | 8 GB | 12 GB (16 GB recomendado) |
| CPU | 2 núcleos | 4 núcleos | 6 núcleos o más |
| Disco libre | 5 GB | 15 GB | 30 GB |

La prueba de carga de 50.000 entradas ocupa CPU y memoria de forma notable. Con menos de 12 GB conviene correrla sola, sin otras aplicaciones.

### 0.2 Cuentas y accesos

- Acceso al repositorio: https://github.com/cristhianordano/ticketing-access (hay que ser colaborador).
- Un **token de acceso personal** de GitHub (Settings → Developer settings → Personal access tokens → *Tokens (classic)*) con los scopes **`repo`** y
  **`workflow`**. Sin `workflow`, GitHub rechaza el `push` si el cambio toca `.github/workflows`.

### 0.3 Versiones que usa el proyecto

| Herramienta | Versión | Nota |
|---|---|---|
| Node.js | 24 | `package.json` pide `>=24`; el CI y los contenedores usan 24 |
| pnpm | 12.9.1 | Lo fija `packageManager` en `package.json`; se activa con Corepack |
| PostgreSQL | 16 o superior | Producción. Compose usa 18. Las pruebas traen su propio PostgreSQL |
| Docker | 24 o superior | Con Compose v2 |
| kubectl / kind / helm / k6 / k9s | v1.37.3 / v0.33.0 / v4.3.2 / v2.4.0 / v0.51.0 | Las instala el script del paso C |

---

## Parte 1. Windows

En Windows el proyecto corre **dentro de WSL2** (Linux dentro de Windows). Así los comandos son idénticos a los de Linux y los contenedores
funcionan igual que en producción.

### 1.1 Activar WSL2 e instalar Ubuntu

1. Abre **PowerShell como administrador** (clic derecho en el menú Inicio → *Terminal (administrador)*).
2. Ejecuta:
   ```powershell
   wsl --install -d Ubuntu
   ```
3. Reinicia el equipo cuando lo pida.
4. Al volver, se abre Ubuntu y te pide crear **un usuario y una contraseña de Linux**. Anótalos: son independientes de los de Windows.
5. Comprueba la versión de WSL en PowerShell:
   ```powershell
   wsl -l -v
   ```
   La columna `VERSION` de Ubuntu debe decir `2`. Si dice `1`: `wsl --set-version Ubuntu 2`.

> Si `wsl --install` no existe, actualiza Windows 10 a la versión 2004 o superior (o usa Windows 11).

### 1.2 Limitar la memoria de WSL (recomendado)

Por defecto WSL toma hasta la mitad de la RAM. Para el nivel C conviene fijarlo.

1. En el Explorador de Windows, abre `C:\Users\<tu usuario>\`.
2. Crea (o edita) el archivo **`.wslconfig`**, sin extensión `.txt`, con este contenido:
   ```ini
   [wsl2]
   memory=10GB
   processors=6
   swap=4GB
   ```
   Ajusta los valores a tu equipo: deja al menos 4 GB para Windows.
3. Aplica el cambio en PowerShell: `wsl --shutdown`, y vuelve a abrir Ubuntu.

### 1.3 Instalar Docker Desktop (para los niveles B y C)

1. Descarga **Docker Desktop** desde https://www.docker.com/products/docker-desktop/ e instálalo con la opción *Use WSL 2 instead of Hyper-V* marcada.
2. Ábrelo y acepta los términos. Espera a que el icono de la ballena quede fijo (sin animación).
3. Ve a **Settings → Resources → WSL integration**:
   - Activa *Enable integration with my default WSL distro*.
   - Activa el interruptor de **Ubuntu**.
   - Pulsa **Apply & restart**.
4. Abre una terminal de Ubuntu y comprueba:
   ```bash
   docker version --format '{{.Server.Version}}'
   docker compose version
   ```
   Deben mostrar versiones. Si sale *"The command 'docker' could not be found in this WSL 2 distro"*, repite el paso 3.

### 1.4 Instalar las herramientas base dentro de Ubuntu

Abre la terminal de **Ubuntu** (no PowerShell) y sigue la [Parte 3](#parte-3-pasos-comunes-dentro-de-linux-o-wsl). A partir de aquí todo se ejecuta en Linux.

### 1.5 Dónde guardar el proyecto (importante para el rendimiento)

Clona el repositorio en el disco de Linux (`~/proyectos`), **no** en `/mnt/c/...`. Los archivos de Windows se leen mucho más lento desde WSL y
`pnpm install`, las pruebas y la compilación tardan varias veces más. Para abrirlo desde Windows: en el Explorador escribe `\\wsl$\Ubuntu\home\<tu usuario>\proyectos`.
Con VS Code, instala la extensión *WSL* y abre la carpeta con `code .` desde Ubuntu.

### 1.6 Interfaz gráfica de Kubernetes en Windows (opcional)

Para ver el clúster con **Lens** o **Free Lens**, mira el [paso C.9](#c9-ver-el-clúster-con-lens-solo-windows).

---

## Parte 2. Linux nativo (Ubuntu o Debian)

### 2.1 Paquetes base

```bash
sudo apt update
sudo apt install -y curl git ca-certificates build-essential unzip
```

### 2.2 Instalar Docker Engine (niveles B y C)

Con los repositorios oficiales de Docker (no el paquete `docker.io` de la distribución, que suele ir atrasado):

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

En **Debian**, cambia `linux/ubuntu` por `linux/debian` en los dos lugares donde aparece.

Permite usar Docker sin `sudo`:

```bash
sudo usermod -aG docker "$USER"
newgrp docker          # o cierra la sesión y vuelve a entrar
docker run --rm hello-world
```

Debe imprimir *"Hello from Docker!"*. Si pide `sudo`, cierra sesión y vuelve a entrar para que el grupo se aplique.

Continúa en la [Parte 3](#parte-3-pasos-comunes-dentro-de-linux-o-wsl).

---

## Parte 3. Pasos comunes dentro de Linux o WSL

Todos los comandos de esta parte se ejecutan en la terminal de Linux (o de Ubuntu en WSL).

### 3.1 Configurar Git

```bash
git config --global user.name "Tu Nombre"
git config --global user.email "tu-correo@ejemplo.com"
git config --global init.defaultBranch main
git config --global core.autocrlf input     # evita que Windows meta saltos de línea CRLF
git config --global credential.helper store # guarda el token después del primer uso
```

> **Mensajes de commit:** en español y con el formato `tipo(ámbito): descripción` (Conventional Commits). Tipos comunes: `feat`, `fix`, `docs`, `refactor`,
> `test`, `chore`, `ci`. Ejemplo: `fix(sync): corregir el cursor de cambios`. No se agregan líneas `Co-Authored-By` ni firmas de herramientas.

### 3.2 Instalar Node.js 24 con nvm

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
```

Cierra y vuelve a abrir la terminal (o `source ~/.bashrc`), y luego:

```bash
nvm install 24
nvm use 24
node --version      # debe mostrar v24.x
```

### 3.3 Activar pnpm con Corepack

```bash
corepack enable
pnpm --version      # debe mostrar 12.9.1
```

Corepack descarga la versión exacta que fija `packageManager`. Si dice que no tiene permisos, no uses `sudo`: confirma que `node` viene de nvm con `which node`
(debe apuntar a `~/.nvm/...`).

### 3.4 Clonar el repositorio

```bash
mkdir -p ~/proyectos && cd ~/proyectos
git clone https://github.com/cristhianordano/ticketing-access.git
cd ticketing-access
```

Git pedirá usuario (`tu usuario de GitHub`) y contraseña: pega el **token** de la sección 0.2.

### 3.5 Instalar dependencias y comprobar (nivel A)

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
```

Resultado esperado: sin errores de `lint` ni `typecheck`, y las pruebas pasan (188 al escribir esta guía: 9 de `ticket-crypto`, 15 del panel, 139 de la API y 25 de la puerta, más 1 fallo esperado).

- Las pruebas de la API levantan **su propio PostgreSQL embebido**, así que no hace falta Docker para el nivel A.
- La primera vez `pnpm install` descarga el binario de PostgreSQL embebido y puede tardar un par de minutos.
- Si `pnpm` avisa de scripts bloqueados, el archivo `pnpm-workspace.yaml` ya permite los necesarios (`esbuild`, PostgreSQL embebido).

### 3.6 Desarrollo con recarga en vivo (sin Docker)

Necesitas la API y una base. Lo más simple es usar la base del Compose (parte B). Para solo las pantallas, con la API ya corriendo:

```bash
pnpm --filter @acceso/backoffice dev    # http://localhost:5174
pnpm --filter @acceso/door dev          # http://localhost:5173/puerta/  (la cámara funciona en localhost)
```

---

## Parte B. Pila completa con Docker Compose

Requiere Docker (secciones 1.3 o 2.2).

### B.1 Comprobar los puertos libres

La pila usa los puertos **5432** (base), **3000** (API) y **8443** (panel y puerta). Si alguno está ocupado por otro programa, Docker falla con
*"port is already allocated"*. Mira quién los usa:

```bash
docker ps --format '{{.Names}}\t{{.Ports}}'
ss -ltnp | grep -E ':(3000|5432|8443)\b'
```

Si el 3000 está ocupado por otro proyecto tuyo, no lo apagues: usa un archivo de override (paso B.3, variante B).

### B.2 Levantar la pila

Desde la raíz del repositorio:

```bash
docker compose -f infra/docker/docker-compose.yml up --build -d
```

La primera vez compila las imágenes y tarda varios minutos. Después comprueba:

```bash
docker compose -f infra/docker/docker-compose.yml ps
curl -s localhost:3000/health          # {"status":"ok"}
```

### B.3 Variante: el puerto 3000 está ocupado

Crea un archivo de override **fuera del repositorio** (por ejemplo `~/compose-override.yml`) con este contenido:

```yaml
services:
  api:
    ports: !override
      - "127.0.0.1:3100:3000"
```

y levanta con los dos archivos:

```bash
docker compose -f infra/docker/docker-compose.yml -f ~/compose-override.yml up --build -d
curl -s localhost:3100/health
```

### B.4 Cargar los datos de demostración (una sola vez)

```bash
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5432/acceso pnpm --filter @acceso/api seed:dev
```

Crea el organizador `demo`, sus usuarios y un evento de ejemplo, e imprime las claves en pantalla. Ese acceso con documento y clave es de desarrollo (`AUTH_DEV_LOGIN=true`, ya activado en Compose y kind); para entrar con Google ver [ACCESO.md](ACCESO.md). La clave privada de firma se guarda en `.dev/signing-keys.json`
(esa carpeta está ignorada por Git: **no la subas nunca**).

| Rol | Documento | Clave |
|---|---|---|
| Administrador | 100 | admin-demo |
| Cajero | 200 | caja-demo |
| Puerta | 300 | PIN 1234 |
| Supervisor | 400 | super-demo |

### B.5 Abrir el sistema

| Qué | Dirección |
|---|---|
| Panel (taquilla, soporte, administración, reportes) | https://localhost:8443/ |
| App de puerta | https://localhost:8443/puerta/ |

El navegador avisará de que el certificado no es de confianza: es el certificado propio de Caddy. Acepta la excepción, o instala su certificado raíz una vez:

```bash
docker compose -f infra/docker/docker-compose.yml cp web:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
```

Probar desde un **celular en la misma red** (la cámara exige HTTPS):
1. Averigua la IP de tu PC (`ip -4 addr` en Linux; en Windows, `ipconfig` en PowerShell).
2. Levanta con esa IP: `HOST=192.168.1.50 docker compose -f infra/docker/docker-compose.yml up -d web`.
3. En Windows, permite el puerto **8443** en el Firewall de Windows (*Seguridad de Windows → Firewall → Configuración avanzada → Reglas de entrada → Nueva regla → Puerto → TCP 8443*).
4. Instala `caddy-root.crt` en el celular (Android: *Ajustes → Seguridad → Instalar certificado CA*; iPhone: abrir el archivo, instalar el perfil y activarlo en *Ajustes → General → Información → Ajustes de certificados de confianza*).
5. Abre `https://192.168.1.50:8443/puerta/`. **Sin instalar el certificado la cámara abre, pero el modo sin conexión no funciona.**

Más detalle y el guion del ensayo con celulares: [PILOTO.md](PILOTO.md).

### B.6 Prueba de carga (opcional)

```bash
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5432/acceso SLUG=carga1 TICKETS=50000 pnpm --filter @acceso/api load
```

Crea un organizador aparte (`SLUG`) y no toca la demo. Con la variante del puerto 3100, agrega `API_URL=http://localhost:3100`. Dura varios minutos.
Resultados de referencia: [linea-base/2026-12-05-compose.md](linea-base/2026-12-05-compose.md).

### B.7 Detener y limpiar

```bash
docker compose -f infra/docker/docker-compose.yml down        # detiene, conserva la base
docker compose -f infra/docker/docker-compose.yml down -v     # detiene y BORRA la base
```

---

## Parte C. Kubernetes local con kind

Requiere el nivel B (Docker funcionando) y las herramientas de Kubernetes.

### C.1 Instalar kubectl, kind, helm, k6 y k9s

El repositorio trae un script que descarga cada herramienta, **verifica su checksum** y la instala en `~/.local/bin`, sin `sudo`:

```bash
bash infra/k8s/dev/install-tools.sh
```

Asegúrate de que esa carpeta esté en el `PATH` y que quede fija:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
kubectl version --client
kind version
helm version --short
k6 version
k9s version -s
```

Funciona en Linux y en WSL, en equipos amd64 y arm64. Las versiones están fijadas dentro del script.

### C.2 Crear el clúster

```bash
kind create cluster --name acceso --wait 120s
kubectl --context kind-acceso get nodes
```

Debe aparecer un nodo `acceso-control-plane` en estado `Ready`. Crear el clúster tarda unos 20 segundos.

### C.3 Construir las imágenes y cargarlas en el clúster

El clúster no ve las imágenes de tu Docker: hay que cargarlas con `kind load`.

```bash
docker build -f apps/api/Dockerfile -t acceso-api:dev .
docker build -f infra/docker/web.Dockerfile -t acceso-web:dev .
kind load docker-image acceso-api:dev acceso-web:dev --name acceso
```

### C.4 Desplegar la base, la migración, la API y la web

```bash
kubectl apply -f infra/k8s/dev/acceso.yaml
kubectl -n acceso wait --for=condition=complete job/migrate --timeout=150s
```

La API queda en `ContainerCreating` hasta que exista el secreto de claves (paso siguiente). Es normal.

### C.5 Cargar los datos de demostración y el secreto de claves

La clave de firma **no se guarda en el repositorio**: se genera con el `seed` y se entrega al clúster como un *Secret*.

```bash
kubectl -n acceso port-forward svc/db 5433:5432 &
sleep 3
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5433/acceso \
SIGNING_KEYS_FILE="$PWD/.dev/k8s-keys.json" \
pnpm --filter @acceso/api seed:dev
kill %1                                    # cierra el port-forward
kubectl -n acceso create secret generic signing-keys --from-file=signing-keys.json=.dev/k8s-keys.json
kubectl -n acceso rollout status deploy/api --timeout=120s
```

Se usa un archivo de claves aparte (`k8s-keys.json`) para no pisar el de Docker Compose.

### C.6 Abrir el sistema

```bash
kubectl -n acceso port-forward svc/web 8443:8443
```

Deja ese comando corriendo y abre https://localhost:8443/ (panel) y https://localhost:8443/puerta/ (puerta). Usuarios: los de la tabla B.4.
Si el 8443 está ocupado por Compose, usa otro puerto local: `port-forward svc/web 9443:8443` y abre `https://localhost:9443/`.

### C.6b Entrar por un ingress (Contour) en vez de `port-forward` al servicio

Un ingress es la entrada HTTP(S) del clúster: una regla ("este host va a este Service") que un controlador aplica. **No uses ingress-nginx**: se retiró en marzo de 2026. Aquí se usa **Contour** (que corre Envoy) solo para pruebas locales. En AWS la entrada es el AWS Load Balancer Controller (ALB); ver `docs/PLAN-MEJORAS.md`, paso 4.2.

```bash
kubectl apply -f https://projectcontour.io/quickstart/contour.yaml
kubectl -n projectcontour rollout status deploy/contour

# Certificado autofirmado para acceso.localhost (no se versiona)
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout /tmp/k.pem -out /tmp/c.pem \
  -subj "/CN=acceso.localhost" -addext "subjectAltName=DNS:acceso.localhost"
kubectl -n acceso create secret tls acceso-localhost-tls --cert=/tmp/c.pem --key=/tmp/k.pem
kubectl apply -f infra/k8s/dev/ingress.yaml

kubectl -n projectcontour port-forward svc/envoy 9443:443
```

Deja el último comando corriendo y abre **https://acceso.localhost:9443/** (acepta la advertencia del certificado). Chrome y Edge resuelven `*.localhost` solos.
Sigue habiendo un túnel, porque kind no publica puertos sin `extraPortMappings` al crear el clúster. `ingress.yaml` reescribe el `Host` a `localhost` porque Caddy solo atiende ese nombre.

### C.6c Abrirlo desde otros equipos de la red local

El `port-forward` solo escucha en `127.0.0.1`. Para la red local, un único puerto (**9443**) sirve tanto en la PC como en la red:

```bash
kubectl -n acceso set env deploy/web HOST=<IP de esta PC>      # Caddy incluye la IP en su certificado
kubectl -n acceso port-forward --address 0.0.0.0 svc/web 9443:8443
```

Desde otro equipo o celular: `https://<IP de esta PC>:9443/` (panel) y `https://<IP de esta PC>:9443/puerta/`. Usa la **IP**, no `localhost`: Caddy solo responde a esos dos nombres.

**Solo Windows con WSL2.** Windows reenvía los puertos de WSL únicamente a `127.0.0.1`, no a la red. En PowerShell **como administrador**, una vez:

```powershell
$wsl = (wsl hostname -I).Trim().Split(' ')[0]
netsh interface portproxy add v4tov4 listenaddress=<IP de esta PC> listenport=9443 connectaddress=$wsl connectport=9443
New-NetFirewallRule -DisplayName "Acceso K8s 9443" -Direction Inbound -Protocol TCP -LocalPort 9443 -Action Allow
```

La IP de WSL cambia al reiniciar: borra la regla (`netsh interface portproxy delete v4tov4 listenaddress=<IP de esta PC> listenport=9443`) y vuelve a crearla. Si otro programa de Windows ya usa un puerto (por ejemplo el 8443), `netstat -ano | findstr :9443` muestra quién lo tiene; elige otro puerto y cámbialo en los tres comandos.
Si el celular debe trabajar sin conexión, instala el certificado de Caddy en `https://<IP>:9443/caddy-root.crt`, como en Compose.
Este acceso va directo a Caddy, no por Contour: el ingress de C.6b responde solo a `acceso.localhost` y su certificado no incluye la IP.

### C.7 Instalar metrics-server (CPU y memoria por pod)

Sin esto, `kubectl top` y las columnas de CPU y memoria de Lens salen `N/A`. En `kind` hace falta agregar `--kubelet-insecure-tls`:

```bash
V=v0.9.1
curl -fsSL "https://github.com/kubernetes-sigs/metrics-server/releases/download/$V/components.yaml" -o /tmp/metrics-server.yaml
sed -i 's|        - --secure-port=10250|        - --secure-port=10250\n        - --kubelet-insecure-tls|' /tmp/metrics-server.yaml
kubectl --context kind-acceso apply -f /tmp/metrics-server.yaml
kubectl --context kind-acceso -n kube-system rollout status deploy/metrics-server --timeout=120s
sleep 25
kubectl --context kind-acceso -n acceso top pods
```

### C.8 Ver el clúster con k9s

`k9s` es una interfaz de terminal. Ábrela en una terminal normal (no desde un asistente ni con `!`):

```bash
k9s --context kind-acceso -n acceso
```

| Tecla | Acción |
|---|---|
| `:pods`, `:deploy`, `:svc`, `:hpa` | Cambiar de vista |
| `l` | Ver registros del pod seleccionado |
| `d` | Describir el recurso |
| `s` | Abrir una shell dentro del pod |
| `ctrl+d` | Borrar el pod (Kubernetes crea otro) |
| `/` | Filtrar |
| `?` / `:q` | Ayuda / salir |

### C.9 Ver el clúster con Lens (solo Windows)

Lens de Windows no lee el kubeconfig de WSL. Exporta el de `kind` a un archivo de Windows (se reemplaza `<tu usuario>` por tu usuario de Windows):

```bash
mkdir -p /mnt/c/Users/<tu usuario>/.kube
kind get kubeconfig --name acceso > /mnt/c/Users/<tu usuario>/.kube/kind-acceso.yaml
```

En Lens: *Catalog → Clusters → botón **+** → Add from kubeconfig* y selecciona ese archivo. Luego, en *Workloads → Pods*, cambia el filtro **Namespace** de `default` a `acceso`.
Ese archivo tiene credenciales de administrador del clúster de prueba: **no lo subas a Git**.

### C.10 Primeras pruebas útiles

```bash
kubectl -n acceso get pods -w                         # estado en vivo
kubectl -n acceso logs deploy/api --tail=50           # registros de la API
kubectl -n acceso delete pod -l app=api --wait=false  # mata las réplicas; Kubernetes las recrea
kubectl -n acceso scale deploy/api --replicas=4       # escala a mano
kubectl -n acceso top pods                            # CPU y memoria
```

### C.11 Borrar todo

```bash
kind delete cluster --name acceso
```

Elimina el clúster y todos sus datos. Las imágenes quedan en Docker; para liberarlas: `docker image rm acceso-api:dev acceso-web:dev`.

---

## Solución de problemas

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `docker: command not found` dentro de WSL | Falta la integración de Docker Desktop con WSL | Docker Desktop → Settings → Resources → WSL integration → activa tu distro → Apply & restart |
| `port is already allocated` al levantar Compose | Otro programa usa el 3000, 5432 u 8443 | Mira quién lo usa (`docker ps`, `ss -ltnp`); usa el override del paso B.3 |
| `Cannot connect to the Docker daemon` | Docker no está arrancado | Windows: abre Docker Desktop. Linux: `sudo systemctl start docker` |
| `permission denied` al usar `docker` en Linux | Tu usuario no está en el grupo `docker` | `sudo usermod -aG docker "$USER"` y vuelve a iniciar sesión |
| `pnpm: command not found` | Corepack no está activado o nvm no cargó | `nvm use 24 && corepack enable` |
| `pnpm install` o las pruebas van muy lentas en WSL | El repositorio está en `/mnt/c/...` | Clónalo en `~/proyectos` (sección 1.5) |
| `git push` responde `403` | El token no tiene permiso de escritura | Crea un token classic con scope `repo` |
| `git push` responde `without workflow scope` | Falta el scope `workflow` | Agrega `workflow` al token |
| `git push` pide usuario y falla desde una herramienta (`!`) | Ese entorno no es interactivo | Ejecuta el `git push` en una terminal normal |
| Pods `ErrImageNeverPull` o `ErrImagePull` | La imagen no está cargada en el clúster | `kind load docker-image acceso-api:dev acceso-web:dev --name acceso` y reinicia el deployment |
| Pods `api` en `ContainerCreating` para siempre | Falta el secreto `signing-keys` | Repite el paso C.5; mira `kubectl -n acceso describe pod <pod>` |
| Job `migrate` con varios reinicios | La base tarda en estar lista | Es normal las primeras veces; espera a `Completed` |
| `kubectl top` dice `Metrics API not available` | Falta metrics-server o aún no tiene datos | Paso C.7 y espera 30 segundos |
| Lens muestra 0 pods | Filtro de namespace en `default` | Cambia el filtro a `acceso` |
| El panel no carga en `https://localhost:8443/` | El `port-forward` se cerró | Vuelve a ejecutar el comando del paso C.6 |
| Por el ingress responde 200 vacío o 503 | Caddy solo atiende `localhost`, o el pod `web` se está reiniciando | Revisa que `ingress.yaml` tenga `requestHeadersPolicy` con `Host: localhost`; espera a que `web` esté `Running` |
| Aviso de certificado en el navegador | Certificado propio de Caddy | Acepta la excepción o instala `caddy-root.crt` |
| La cámara no abre en el celular | La página no es HTTPS o es una IP sin certificado confiable | Usa HTTPS con `HOST=<IP>` e instala `caddy-root.crt` (paso B.5) |
| `kind create cluster` falla por memoria | WSL tiene poca RAM | Sube `memory` en `.wslconfig` (sección 1.2) y ejecuta `wsl --shutdown` |

## Lista de comprobación final

- [ ] `node --version` → v24.x
- [ ] `pnpm --version` → 12.9.1
- [ ] `pnpm test` pasa
- [ ] `docker run --rm hello-world` funciona
- [ ] `curl -s localhost:3000/health` → `{"status":"ok"}` (nivel B)
- [ ] https://localhost:8443/ abre el panel y el cajero `200` / `caja-demo` inicia sesión
- [ ] `kubectl -n acceso get pods` muestra `api` ×2, `db-0` y `web` en `Running` (nivel C)
