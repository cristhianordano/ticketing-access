# Guía del piloto: ensayo con celulares reales

Objetivo: comprobar con **equipos, QR impresos y operarios reales** lo que las pruebas automáticas no pueden: lectura de la cámara,
luz, impresión, red y facilidad de uso. Dura de 2 a 3 horas con 2 o 3 celulares y 3 personas.

> Datos de esta instalación: la PC tiene la dirección **192.168.100.67** en la red. Si cambia (por DHCP), hay que repetir el paso 1.2 con la
> nueva (el certificado nombra la dirección). Conviene reservar esa IP en el router.

## 0. Qué se quiere comprobar

| Criterio | Meta |
|---|---|
| Tiempo por persona (escaneo → resultado), 20 pasadas seguidas | menos de 1,5 s |
| Entradas aceptadas dos veces | 0 |
| QR falso aceptado | 0 |
| Con el celular en modo avión | sigue validando y, al volver la red, sube todo sin perder nada |
| Lectura de QR impresos (térmico, papel arrugado, poca luz, sol) | al menos 95 % a la primera |
| Un operario nuevo | valida bien después de 10 minutos de explicación |
| Caja | cuadra al centavo, incluida una devolución |

## 1. Preparar la PC (una vez)

**1.1 Requisitos.** Docker Desktop encendido. La PC y los celulares en la **misma red wifi** (cuidado con redes de invitados que aíslan los equipos).

**1.2 Levantar todo** (en la carpeta del proyecto, desde Ubuntu/WSL):

```bash
HOST=192.168.100.67 docker compose -f infra/docker/docker-compose.yml up --build -d
DATABASE_URL=postgres://acceso:acceso_dev@localhost:5432/acceso pnpm --filter @acceso/api seed:dev   # solo la primera vez
```

Comprobación: abrir **https://192.168.100.67:8443/** en la PC. Debe aparecer la pantalla "Taquilla" (el navegador avisará del certificado: es normal hasta el paso 1.4).

**1.3 Firewall de Windows.** La red está marcada como "Pública" y Docker ya tiene una regla de entrada, así que probablemente no haga falta nada.
Si un celular no llega a la página (paso 1.5), abrir PowerShell **como administrador** y ejecutar:

```powershell
New-NetFirewallRule -DisplayName "Acceso 8443" -Direction Inbound -Protocol TCP -LocalPort 8443 -Action Allow -Profile Any
```

**1.4 Certificado (quita la advertencia y es obligatorio para el modo sin conexión).** El certificado lo firma una autoridad propia de Caddy; hay que
instalarla **una vez en cada equipo**. Se descarga desde **https://192.168.100.67:8443/caddy-root.crt** (la primera vez pasar la advertencia).

| Equipo | Cómo |
|---|---|
| Windows (la PC) | Doble clic en el archivo → Instalar certificado → *Equipo local* → *Colocar todos los certificados en el siguiente almacén* → **Entidades de certificación raíz de confianza**. Reiniciar el navegador |
| Android | Abrir la dirección en Chrome y descargar. Ajustes → Seguridad (o Seguridad y privacidad) → Cifrado y credenciales → **Instalar un certificado → Certificado de CA** → elegir el archivo |
| iPhone | Abrir la dirección en Safari → *Permitir* → Ajustes → *Perfil descargado* → Instalar. Luego Ajustes → General → Información → **Ajustes de certificados de confianza** → activar "Caddy Local Authority" |

**1.5 Comprobar desde cada celular.** Abrir **https://192.168.100.67:8443/**: debe verse la pantalla de inicio de sesión **sin advertencia**. Si no carga, ver "Si algo falla" (sección 7).

## 2. Configurar el evento del piloto (administrador)

Ingresar a https://192.168.100.67:8443/ con el administrador (organizador `demo`, documento `100`, clave `admin-demo`).

1. **Antes de usar datos reales, entrar con Google** ([ACCESO.md](ACCESO.md)): hace falta un dominio, invitar al primer administrador y poner `AUTH_DEV_LOGIN=false`. Un piloto en red local con IP usa el acceso de desarrollo y las claves de demostración, solo con datos de prueba.
2. **Sedes**: la demostración ya trae "Estadio Demo" con General (5.000) y VIP (200), y dos puertas. Para probar un caso propio: crear una sede, sus sectores y puertas indicando qué sectores acepta cada una.
3. **Eventos → Nuevo evento**: nombre, sede, máximo de entradas por documento y la fecha de hoy.
4. **Agregar tarifa** por sector (precio, cupo). Para ver el precio por etapas, crear dos tarifas del mismo sector (por ejemplo "Preventa" y "General").
5. En *Control de documento en la puerta*, marcar **VIP: pedir documento** (se probará en el ensayo).
6. **Poner a la venta.**
7. **Usuarios**: invitar un cajero, un supervisor, un soporte y a cada operario de puerta, con su correo de Google. El personal eventual puede llevar fecha de vencimiento. (En el piloto de red local se usan los usuarios de demostración.)

## 3. Vender e imprimir las entradas del ensayo

Entrar como **cajero** → *Caja* → abrir turno con el efectivo inicial (anotarlo) → *Venta*.

- Vender unas **40 entradas** en varias ventas: algunas General, unas pocas VIP, una venta de varias entradas a nombres distintos, una con pago por transferencia (con número de operación).
- Una **cortesía**: la hace el supervisor (el cajero no ve ese medio de pago).
- **Imprimir** (botón *Imprimir entradas*). La plantilla es de 80 mm: elegir la impresora térmica. Sin impresora, usar "Guardar como PDF" e imprimir en papel común, o probar también una captura en pantalla.
- Probar el papel real: **arrugado, mojado, doblado, bajo el sol**. Es parte del ensayo.

## 4. Preparar los celulares de puerta

En cada celular: abrir **https://192.168.100.67:8443/puerta/**.

1. Iniciar sesión (con Google, o con el acceso de desarrollo: organizador `demo`, `300` / `1234`) y crear el PIN del celular.
2. Elegir **evento, fecha y puerta** → *Descargar y empezar*. Permitir la cámara cuando lo pida.
3. **Instalar como app**: Android (Chrome) menú ⋮ → *Instalar aplicación*; iPhone (Safari) Compartir → *Agregar a pantalla de inicio*. Abrir desde el ícono.
4. **Prueba obligatoria antes de empezar:** activar el *modo avión*, cerrar la app y volver a abrirla. Tiene que abrir directo en el escáner con el nombre de la puerta. Si no abre, el certificado no está bien instalado (paso 1.4).

**Qué ve el operario** (explicarlo 10 minutos y nada más):

| Pantalla | Qué hacer |
|---|---|
| **Verde** · ACCESO PERMITIDO + nombre | Dejar pasar. Si dice **PEDIR DOCUMENTO**, comprobar que termina en esos 3 dígitos |
| **Rojo** · YA INGRESÓ | No dejar pasar. Muestra a qué hora y por qué puerta entró la primera vez |
| **Rojo** · ENTRADA NO VÁLIDA / ANULADA / REEMPLAZADA | No dejar pasar. Si es "reemplazada", pedir la entrada nueva |
| **Ámbar** · SECTOR INCORRECTO / OTRA FECHA | Indicar la puerta o la fecha correcta |
| Etiqueta **"Validado en el celular"** | Es normal: se validó con los datos del celular y se confirma después |
| **Buscar** | Para QR dañados: escribir el nombre o el comienzo de la cédula. La lista sale sin conexión; dar el ingreso necesita conexión |
| Aviso rojo "N avisos" | Mostrárselo al supervisor |

## 5. Guion del ensayo

Marcar cada fila. Anotar el resultado real, no solo si "salió bien".

| # | Acción | Resultado esperado | ✔ |
|---|---|---|---|
| A | Escanear una entrada válida | Verde con el nombre, en menos de 1,5 s | |
| B | Escanear **la misma** otra vez | Rojo "Ya ingresó" con hora y puerta | |
| C | Dos celulares escanean **la misma entrada casi a la vez** | Uno verde, el otro rojo | |
| D | Entrada VIP en la puerta que no acepta VIP (la demostración: Puerta 2) | Ámbar "Sector incorrecto" | |
| E | Un QR cualquiera, o una foto de una entrada **con un retoque** | Rojo "Entrada no válida" | |
| F | VIP con documento obligatorio | Verde con "Pedir documento · termina en XXX" | |
| G | **Modo avión** en un celular: escanear 5 entradas válidas | Verdes con etiqueta "Validado en el celular" y "5 por subir" | |
| H | Salir del modo avión | Pasa a "En línea", "por subir" llega a 0. En el *Panel en vivo* aparecen los 5 ingresos | |
| I | Cerrar y reabrir la app **sin internet** | Abre directo en el escáner | |
| J | **Dos celulares en modo avión** escanean la *misma* entrada | Ambos verdes (no hay forma de evitarlo sin conexión). Al reconectar: aviso en el celular y **conflicto** en el panel | |
| K | QR dañado: *Buscar* por nombre → *Dejar pasar* | Verde, queda marcado como manual en el reporte | |
| L | El supervisor **anula** una entrada con devolución en efectivo; luego se escanea | Rojo "Entrada anulada" | |
| M | Soporte **reimprime** una entrada; se prueba el QR viejo y el nuevo | Viejo: rojo "reemplazado". Nuevo: verde | |
| N | Soporte **cambia el nombre** de una entrada no usada | El QR nuevo muestra el nombre nuevo | |
| O | **Cerrar la caja**: contar el efectivo y declararlo | Diferencia 0 (la devolución resta en la caja del supervisor) | |
| P | Durante todo el ensayo, mirar el **Panel en vivo** | Las cifras coinciden con lo que se hizo; las puertas muestran su última actividad | |
| Q | *Reportes* → descargar *Entradas* y abrir en Excel | Tildes correctas, columnas separadas | |

**Pruebas de campo (anotar en cada una):** luz directa del sol; interior oscuro con la linterna del escáner; QR en papel térmico arrugado; pantalla
de celular con brillo bajo; entrada sostenida a 20 y a 40 cm; **20 personas seguidas con cronómetro**; batería gastada después de 1 hora con la pantalla encendida.

## 6. Qué anotar

| Dato | Cómo |
|---|---|
| Tiempo por persona | Cronometrar 20 pasadas seguidas y dividir |
| Lecturas fallidas | Cuántos QR hubo que acercar, mover o reintentar, sobre el total |
| Dudas del operario | Qué pantalla o botón no entendió y qué preguntó |
| Batería | Porcentaje al empezar y a la hora |
| Impresión | Qué papel e impresora; si el QR salió nítido |
| Cualquier cosa rara | Hora aproximada, qué celular, captura de pantalla |

## 7. Si algo falla

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| El celular no carga la página | Otra red, red de invitados, firewall o IP cambiada | Misma wifi; ejecutar el comando del paso 1.3; confirmar la IP de la PC con `ipconfig` |
| Advertencia de certificado | No se instaló la autoridad, o la IP cambió | Paso 1.4. Si cambió la IP: repetir 1.2 con la nueva y reinstalar el certificado |
| La cámara no abre | Se abrió con `http` o sin permiso | Usar siempre `https://`. Permitir la cámara en el navegador y recargar |
| La app no abre sin internet | El certificado no está instalado, así que el navegador no guarda la app | Instalar el certificado (1.4), volver a abrir con internet una vez y reintentar |
| Dice "Sin conexión" aunque hay wifi | No llega al servidor | Revisar la wifi y que la PC esté encendida con Docker |
| "Sesión vencida" | La sesión dura 12 horas | Volver a iniciar sesión: lo pendiente no se pierde |
| El administrador perdió el acceso | | Otro administrador le genera un enlace nuevo en *Usuarios*. Si no hay otro: `identity:invite-admin` ([ACCESO.md](ACCESO.md)) |

## 8. Apagar, reiniciar y respaldar

```bash
docker compose -f infra/docker/docker-compose.yml stop                 # apagar (conserva los datos)
HOST=192.168.100.67 docker compose -f infra/docker/docker-compose.yml up -d    # volver a encender
docker compose -f infra/docker/docker-compose.yml exec -T db pg_dump -U acceso acceso > respaldo.sql   # respaldo
docker compose -f infra/docker/docker-compose.yml down -v              # BORRA todo (base y certificados) para empezar de cero
```

Si se borra todo (`down -v`) hay que repetir el paso 1.4 en los equipos: el certificado cambia.

## 9. Después del ensayo

Enviar las notas (sección 6) y las filas del guion que no salieron como se esperaba. Con eso se decide si el piloto pasa a un evento chico real
o si hay que ajustar primero. Resultados de rendimiento del servidor: ver [CARGA.md](CARGA.md) (≈ 280 escaneos/s sostenidos con un solo proceso).
