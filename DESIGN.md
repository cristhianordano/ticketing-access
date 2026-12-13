---
name: Acceso
description: Sistema visual compartido de taquilla (panel) y puerta (PWA): señalética de estadio, donde cada sector es una placa de color con su letra.
colors:
  ink: "#101418"
  on-ink: "#ffffff"
  concrete: "#e6e8e8"
  sheet: "#f6f7f6"
  concrete-shaded: "#dadddd"
  ink-2: "#3f4650"
  ink-3: "#565e68"
  line: "#c3c8cc"
  field-edge: "#6b737d"
  focus-blue: "#1f5fd1"
  red: "#d7261e"
  red-ink: "#8e1510"
  red-wash: "#fbe6e4"
  ok-green: "#0b7a48"
  ok-green-ink: "#0b5a36"
  ok-green-wash: "#dcf2e6"
  warn-amber: "#8a5300"
  warn-amber-ink: "#5c3700"
  warn-amber-wash: "#fcefc9"
  sector-1: "#1f5fd1"
  sector-2: "#bd520e"
  sector-3: "#6d3fc5"
  sector-4: "#0a79a3"
  sector-5: "#b3266e"
  sector-6: "#4b5d73"
  plate-ink: "#ffffff"
  shift-dot-open: "#2fd17f"
  door-ok: "#0b7a48"
  door-bad: "#d7261e"
  door-warn: "#f5b942"
  door-warn-ink: "#101418"
  door-ink: "#ffffff"
  night-bg: "#13171b"
  night-surface: "#1b2025"
  night-surface-2: "#242a31"
  night-ink: "#e4e7ea"
  night-ink-2: "#aab2bb"
  night-ink-3: "#8f98a2"
  night-line: "#313942"
  night-field-edge: "#6f7883"
  night-focus: "#7da9ff"
  night-red: "#ff6b61"
  night-red-ink: "#ffa69e"
  night-red-wash: "#3a1b19"
  night-ok-green: "#3dd68c"
  night-ok-green-ink: "#9bf0c4"
  night-ok-green-wash: "#133524"
  night-warn-amber: "#f5b942"
  night-warn-amber-ink: "#ffd98a"
  night-warn-amber-wash: "#3a2d0c"
typography:
  display:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "clamp(3rem, 8vw, 6rem)"
    fontWeight: 700
    lineHeight: 0.95
    letterSpacing: "0"
  headline:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "0"
  title:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "0"
  total-figure:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "clamp(2.75rem, 4.2vw, 4rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0"
  body:
    fontFamily: "Barlow, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Barlow, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  sm: "4px"
  plate: "6px"
  menu: "8px"
  panel: "10px"
  popover: "14px"
  panel-plate: "16px"
  pill: "999px"
spacing:
  s1: "4px"
  s2: "8px"
  s3: "12px"
  s4: "16px"
  s5: "24px"
  s6: "32px"
  s7: "48px"
  s8: "64px"
  touch: "44px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.sm}"
    height: "44px"
    padding: "0 16px"
  button-secondary:
    backgroundColor: "{colors.concrete}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "44px"
    padding: "0 16px"
  button-danger:
    backgroundColor: "{colors.concrete}"
    textColor: "{colors.red-ink}"
    rounded: "{rounded.sm}"
    height: "44px"
    padding: "0 16px"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "44px"
    padding: "0 12px"
  pill-ok:
    backgroundColor: "{colors.ok-green-wash}"
    textColor: "{colors.ok-green-ink}"
    rounded: "{rounded.sm}"
    padding: "2px 8px"
  pill-bad:
    backgroundColor: "{colors.red-wash}"
    textColor: "{colors.red-ink}"
    rounded: "{rounded.sm}"
    padding: "2px 8px"
  pill-warn:
    backgroundColor: "{colors.warn-amber-wash}"
    textColor: "{colors.warn-amber-ink}"
    rounded: "{rounded.sm}"
    padding: "2px 8px"
  topbar:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.concrete}"
    padding: "0 24px"
  rail:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink-2}"
    width: "260px"
  nav-item-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.concrete}"
    height: "44px"
  panel:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.plate}"
    padding: "24px"
  sector-plate:
    backgroundColor: "{colors.sector-1}"
    textColor: "{colors.plate-ink}"
    rounded: "{rounded.plate}"
    size: "56px"
  total-plate:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.concrete}"
    rounded: "{rounded.plate}"
    padding: "24px"
  door-result-ok:
    backgroundColor: "{colors.door-ok}"
    textColor: "{colors.door-ink}"
  door-result-bad:
    backgroundColor: "{colors.door-bad}"
    textColor: "{colors.door-ink}"
  door-result-warn:
    backgroundColor: "{colors.door-warn}"
    textColor: "{colors.door-warn-ink}"
---

# Design System: Acceso

## Overview

**Creative North Star: "Señalética de estadio"**

Acceso se parece a los letreros de un estadio: superficies planas, tipografía condensada y contundente, y una placa de color por sector con su letra. Ese color viaja por toda la interfaz: el mismo sector tiene la misma placa en la taquilla y en la puerta, junto a su nombre escrito. La taquilla trabaja con la cabeza gacha y sin pausa; la puerta trabaja al sol, con una mano y a medio segundo por persona. Por eso el sistema es claro por defecto y el color fuerte se reserva para lo que hay que reconocer de un vistazo.

La pantalla es hormigón claro con hojas blancas, tinta casi negra para texto y acciones, y bloques de tinta (la placa del total, y la cifra principal de Caja, Panel en vivo y Reportes), y secciones que son tarjetas planas (hoja blanca, borde fino, esquina de 6px). Sin sombras ni degradados: la jerarquía sale del tamaño, del peso condensado y de los bloques de tinta (la placa del total y las cifras principales). El rojo no es de marca: significa error, rechazo o acción destructiva.

**Key Characteristics:**
- Cada sector es una placa cuadrada de color con su letra; el nombre completo siempre va al lado en texto.
- Acción primaria en tinta; el color fuerte de una pantalla lo ponen las placas, no los botones.
- Plano: sin sombras ni degradados; bordes y reglas de 1 px, y bloques de tinta.
- Objetivos táctiles de 44 px como mínimo.
- Claro por defecto; oscuro por sistema o por elección manual.

## Colors

Hormigón y tinta como base, seis colores de sector como único color de identidad y tres colores de estado que nunca se confunden con ellos.

### Primary
- **Tinta** (#101418 en acciones y barra; el texto principal usa #1a1f24; en oscuro #e4e7ea): acción primaria (botón lleno), texto principal, barra superior, ítem activo del riel, placa negra del total y barra de cobro móvil. En oscuro la placa del total es una hoja elevada (#242a31), no una losa clara.

### Secondary (placas de sector)
- **Sector 1, cobalto** (#1f5fd1), **Sector 2, naranja quemado** (#bd520e), **Sector 3, violeta** (#6d3fc5), **Sector 4, cian-azul** (#0a79a3), **Sector 5, magenta** (#b3266e), **Sector 6, pizarra** (#4b5d73): fondo de la placa de sector, en ese orden. Letra en #ffffff. En oscuro los seis se aclaran (#4b86f2, #e0762b, #9b7ae8, #4bb4de, #d4468a, #7a8ea8) y la letra pasa a #0e1114. Ninguno coincide con verde, rojo ni ámbar de estado.

### Tertiary (estado)
- **Rojo** (#d7261e; texto #8e1510; fondo suave #fbe6e4): error, rechazo y acciones destructivas, nada más.
- **Verde de ingreso** (#0b7a48; texto #0b5a36; fondo #dcf2e6): éxito y entrada válida.
- **Ámbar de aviso** (#8a5300; texto #5c3700; fondo #fcefc9): avisos y entradas a revisar.
- **Azul de foco** (#1f5fd1; en oscuro #7da9ff): anillo de foco de 3 px.

### Neutral
- **Hormigón** (#e6e8e8): fondo de página.
- **Hoja** (#f6f7f6, blanco hueso para cansar menos la vista): tarjetas de sección, riel, campos, diálogos, chips.
- **Hormigón sombreado** (#dadddd): hover de botones, pista de progreso, barras del esqueleto de carga.
- **Punto de turno abierto** (#2fd17f): solo el punto de la píldora de turno sobre la barra de tinta; turno cerrado usa #ff6b61 y sin verificar #f5b942.
- **Tinta 2** (#3f4650) y **Tinta 3** (#565e68): texto secundario y terciario.
- **Regla** (#c3c8cc): separadores finos. **Borde de campo** (#6b737d): contorno de campos y botón de tema (3:1).
- **Oscuro**: fondo #13171b, hoja #1b2025, hoja 2 #242a31, regla #313942, tinta #e4e7ea, tinta 2 #aab2bb, tinta 3 #8f98a2, borde de campo #6f7883; rojo #ff6b61, verde #3dd68c, ámbar #f5b942.
- **Resultado de puerta** (iguales en ambos temas): verde #0b7a48, rojo #d7261e, ámbar #f5b942 con tinta #101418, texto #ffffff.

### Named Rules
**La regla de la placa.** El color de un sector solo aparece como placa con su letra (o como esa placa agrandada en la puerta). No se usa como acento decorativo, fondo de sección ni color de estado.
**La regla de la tinta.** La acción primaria es tinta llena. No hay un segundo color de acción; el color fuerte de la pantalla lo aportan las placas.
**La regla del rojo.** El rojo es solo error, rechazo y acción destructiva. Nunca "pulse aquí" ni marca.

## Typography

**Display Font:** Barlow Semi Condensed (con Barlow, system-ui)
**Body Font:** Barlow (con system-ui, Segoe UI, Roboto)

**Character:** Condensada y firme para títulos, cifras y placas, como la rotulación de una tribuna; Barlow regular para leer datos sin esfuerzo. Autoalojadas, solo subconjunto latino (Barlow y Barlow Semi Condensed).

### Hierarchy
- **Display** (700, clamp(3rem, 8vw, 6rem), 0.95): título del login y resultado de la puerta (el resultado usa clamp(2.75rem, 13vw, 5rem)).
- **Headline** (700, 2.25rem, 1.1): título de página, cifras de los indicadores.
- **Title** (700, 1.5rem, 1.1): títulos de sección, nombre de tarifa; la marca de la barra superior va en 1.125rem, peso 800.
- **Total figure** (800, clamp(2.75rem, 4.2vw, 4rem), 1): total de la venta en la placa negra; la cifra de la barra de cobro móvil usa 1.5rem. Cantidad de cada tarifa y precio (1.5rem) también en condensada.
- **Body** (400, 1rem, 1.5): texto corrido y datos; líneas de hasta 68ch.
- **Label** (500, 0.875rem): etiquetas de campo, texto de tabla y metadatos; 0.75rem para ayudas mínimas.

### Named Rules
**La regla de las cifras.** El dinero y los conteos van en Barlow Semi Condensed con cifras tabulares, para que las columnas alineen; el total de la venta es la cifra más grande de la pantalla.

## Layout

Escritorio (más de 960px): menú lateral de 260px sobre hoja blanca, abierto por defecto: marca, turno en dos líneas (estado y hora), los grupos Operar, Consultar y Administrar separados por una regla (sin plegar; con un solo grupo no hay rótulo) y al pie el avatar (abre el botón de tema), el nombre, el rol y Salir. El botón fijo de arriba lo contrae a un riel de iconos de 76px, y la elección se recuerda. El contenido usa todo el ancho, sin máximo; las listas de usuarios, eventos y sedes van en columnas.

Celular y tablet vertical (hasta 960px): una barra superior fija con el botón de menú y el título de la sección, sin franja lateral; el menú es un cajón sobre el contenido. Una barra inferior con lo diario (Mi puesto, Venta, Caja, Buscar, Más) a un toque; en Venta la reemplaza la barra de cobro. Las tablas pasan a tarjetas: la primera celda es el título y el resto son pares etiqueta y valor. Los montos se escriben con separador de miles y sin decimales.

La venta tiene dos columnas que llegan hasta abajo: a la izquierda Entradas (ocupa el alto libre) y Comprador; a la derecha el cobro, de 380 a 520px. Hasta 960px el cobro se apila y una barra fija abajo (total y Cobrar) lo mantiene a la vista.

Espaciado en escala de 4 px: 4, 8, 12, 16, 24, 32, 48, 64. Las secciones son tarjetas sin borde, de relleno 16px por 24px (16px a los lados en celular), separadas por 16px. Tablas anchas se desplazan dentro de su caja. La puerta es una pantalla completa: escáner, barra superior, pie con acciones a la altura del pulgar y resultado a pleno color.

## Motion

El movimiento explica qué cambió y nunca hace esperar. Llegada con `cubic-bezier(0.16, 1, 0.3, 1)`, sin rebotes. Los botones se hunden al tocarlos (120ms); la pantalla, los avisos y las listas entran subiendo 8px (220 a 260ms, retraso de lista hasta 120ms); ventanas, hojas y menú se desplazan (280 a 320ms). Momento principal: al sumar una entrada, la cantidad y el total reaccionan. Con "reducir movimiento" no hay desplazamientos. Las reglas viven en `packages/design/src/base.css`.

## Elevation & Depth

Plano, sin sombras ni degradados. La profundidad se logra con contraste tonal (hoja blanca sobre hormigón), reglas, bloques de tinta y, en la puerta, un velo oscuro sobre la cámara. Los diálogos usan borde fino de tinta y un velo de fondo. Excepción: el menú del avatar (tema y sesión) es una hoja translúcida con desenfoque del fondo (`backdrop-filter`), borde de 1px y una sola sombra suave; es el único elemento flotante de la interfaz y no se extiende a otras superficies.

### Named Rules
**La regla del plano.** Ninguna sombra ni degradado en la interfaz; la jerarquía se dice con tamaño, peso y bloques de tinta. Las únicas excepciones son el menú del avatar y el botón de tema: un círculo de 44px con un cielo en degradado, donde la luna se pone y sale el sol (sigue al sistema hasta el primer toque).

## Shapes

En el panel, esquinas de 10px en botones, campos y diálogos, 16px en tarjetas y en la placa del total, 10px en las placas de sector, y círculos en el riel, el avatar y el botón de tema. La puerta conserva 4px y 6px. Las placas de sector son cuadradas y vienen en cuatro tamaños: 32 (sm), 56 (md), 72 (lg) y 128px (xl); en el resultado de la puerta la placa mide hasta 240px con contorno de 5px. Foco: anillo de 3px a 2px de separación.

## Components

### Buttons
- **Shape:** esquinas de 4px, alto mínimo 44px, padding horizontal 16px, peso 600.
- **Primary:** tinta llena con texto invertido (#ffffff; en oscuro #101418); hover mezcla la tinta con el fondo.
- **Secondary:** contorno de tinta de 1px sobre transparente; hover en hormigón sombreado.
- **Danger:** contorno y texto en rojo; solo para acciones destructivas.
- **Ghost / link:** sin marco, texto en tinta 2 o subrayado. Compacto (small): 36px, salvo botones de lista en la puerta, que conservan 44px. Grande (big): 56px a todo el ancho.

### Fields
- Alto 44px, fondo de hoja, borde de campo de 1px, esquinas de 4px. Hover oscurece el borde; invalido pasa a rojo; foco con el anillo azul de 3px.

### Pills and chips
- Píldoras de estado con fondo suave, texto de tinta del mismo matiz y siempre con palabra, nunca solo color. Chips: hoja blanca con borde de regla, solo informativos.

### Navigation
- **Barra superior (celular):** fondo hormigón, borde inferior de 1px, botón de menú fijo a la izquierda y el título de la sección en Barlow Semi Condensed 800. Barra inferior de 56px con cuatro accesos y Más; el activo en tinta con regla superior de 2px.
- **Menú:** ítems con esquinas de 10px; el activo relleno con el color de acción. Contraído, cada ítem es un círculo con su nombre como etiqueta accesible. En celular es un cajón.

### Sector plate (firma)
- Cuadrado de color de sector con la letra o número inicial del nombre en Barlow Semi Condensed 800, a 56% del lado. El color se asigna por hash del nombre (seis colores), de modo que el mismo nombre da la misma placa en panel y puerta. Es decorativa para lectores de pantalla: el nombre va en texto al lado.

### Sections (tarjetas)
- Hoja blanca sin borde sobre hormigón, esquinas de 16px en el panel; un título h2 y el contenido. Variante con borde verde para venta registrada. Nunca anidadas.

### Total plate and charge bar
- Placa de tinta con el total (etiqueta, cifra grande y desglose por sector, p. ej. "2 Platea · 1 Popular"), esquinas de 6px, arriba de la columna de cobro. El vuelto es una fila destacada con regla superior y cifras en condensada; si no alcanza, pasa a texto rojo. Cobrar (grande, tinta) queda al pie de la columna. Hasta 960px se repite como barra fija inferior de tinta con el botón Cobrar invertido.

### Rates and holders
- El color de un sector se elige en Sedes (6 muestras) y es del nombre: igual en todas las sedes, en el panel y en la puerta. Sin elegir, se asigna solo, sin repetir mientras queden.
- "Quién entra": hasta 3 titulares se ven juntos; con más, fichas numeradas (con desplazamiento propio), "N de M listas" y una sola ficha abierta. Enter en el nombre pasa a la próxima sin datos.
- Cada tarifa es una entrada de papel claro (en los dos temas) con muescas y un talón del color del sector con su nombre en vertical: es la placa alargada. Al lado, nombre, etapa, "Quedan N", precio y cantidad (botones de 48px). La elegida lleva un marco de tinta. Tocar cualquier parte suma una; teclado y lector de pantalla usan "+".
- Cada titular es una fila con placa pequeña, nombre, documento y una etiqueta: píldora de tinta "Comprador" o texto "Entrada N".

### Loading skeleton
- Mientras llegan los datos se dibuja la forma de la pantalla (tarjeta con barra de título y filas en hormigón sombreado) en lugar de "Cargando…". Pulsa (opacidad a 0,5, 1,4s) solo sin preferencia de movimiento reducido.

### Door result
- Pantalla completa a pleno color: verde (válida), rojo (rechazada) o ámbar (revisar documento). Placa de sector grande al centro, título en display, titular y detalle. "PEDIR DOCUMENTO" se parte en dos líneas con el documento en cifras grandes sobre una hoja blanca. Entrada con un único fundido de 160ms, solo si no hay preferencia de movimiento reducido.

### Tables
- Tablas con encabezado subrayado en tinta y filas con regla de 1px; cifras alineadas a la derecha y tabulares. En celular cada fila es una tarjeta con el primer dato como título.

## Do's and Don'ts

### Do:
- **Do** mostrar siempre la placa de sector junto al nombre escrito del sector.
- **Do** reservar el rojo (#d7261e) para error, rechazo y acciones destructivas.
- **Do** usar tinta (#101418) para la acción primaria y para los bloques de énfasis (barra superior, total).
- **Do** mantener 44px de alto táctil mínimo y anillo de foco visible de 3px.
- **Do** acompañar todo estado con palabra además de color.
- **Do** usar en el panel esquinas de 10px y 16px (la puerta, 4px y 6px), secciones como tarjetas planas sin borde, filas con reglas de 1px.

### Don't:
- **Don't** usar un color de sector como acento, fondo de sección o color de estado, ni verde, rojo o ámbar para un sector.
- **Don't** pintar un botón primario de rojo ni de color de sector.
- **Don't** usar sombras, degradados ni tarjetas anidadas; las secciones no llevan regla superior de color.
- **Don't** usar bordes laterales gruesos como acento de avisos.
- **Don't** depender solo del color para distinguir sector o resultado.
- **Don't** añadir rótulos pequeños en mayúsculas como adorno encima de títulos.

## Limitación conocida

El color de sector se asigna por un hash del nombre sobre los seis colores, de modo que dos sectores pueden compartir color (colisión conocida). La letra y el nombre siguen distinguiéndolos; si un organizador lo necesita, habrá que pasar a un color elegido por sector.
