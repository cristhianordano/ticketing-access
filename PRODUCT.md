# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Operario de taquilla (cajero y supervisor):** vende entradas nominativas en mostrador, en PC o tablet fija, con muchas ventas repetidas por turno. Necesita velocidad y claridad: cobrar, imprimir y cerrar caja sin errores.
- **Soporte:** busca entradas por documento o nombre, reimprime o cambia el nombre de una entrada. Trabaja en mostrador y con frecuencia ante una persona que reclama.
- **Administrador:** configura eventos, sedes, tarifas y usuarios. Uso menos frecuente, en oficina.
- **Operario de puerta:** valida entradas con el celular propio o de la empresa, a menudo al sol, a veces de noche o con poca luz, con una mano y en lectura rápida y repetida (cientos de escaneos por hora).
- **Contador y organizador externo:** revisan reportes y cierres. Solo lectura.

## Product Purpose

Plataforma de venta de entradas nominativas y control de acceso para eventos de 1.000 a 50.000 personas. Vende en taquilla, valida el ingreso desde celulares y funciona sin internet en la puerta. Éxito: una entrada se valida en menos de 1,5 segundos, nunca se acepta dos veces, y la caja cuadra al final del turno.

## Positioning

Una entrada que ya ingresó no puede volver a entrar, ni siquiera sin conexión: la validación ocurre en el celular de cada puerta y el servidor concilia los conflictos. Los QR van firmados con clave privada del organizador, así que no se pueden falsificar aunque se capturen.

## Operating Context

- Taquilla: mostrador o tablet fija, a veces con impresora térmica de 80 mm, cobro en efectivo, POS, transferencia o cortesía, y cierre de caja por turno con arqueo.
- Puerta: celulares de la empresa o propios del operario, en exterior con sol fuerte o de noche, con guantes en algunos casos, redes móviles saturadas durante el evento.
- Soporte: reimpresión y cambio de nombre frente al asistente, con verificación del documento en persona.
- Administración y reportes: oficina, con descarga de listas a Excel.

## Capabilities and Constraints

- Idioma de la interfaz: español (Paraguay). Montos en guaraníes enteros, sin decimales.
- Funciona como PWA instalable en celulares; la app de puerta debe abrir y validar sin conexión tras la primera carga.
- La cámara del celular solo se habilita en páginas seguras (https).
- Ventas, anulaciones y reimpresiones exigen sesión. Se entra con Google por invitación; la puerta usa además un PIN local para desbloquearse.
- Nadie anula una venta que hizo.
- Terminología fija de dominio: "entrada" (no ticket en la interfaz), "sector", "tarifa", "fecha" (sesión), "puerta" (punto de control), "anular", "reimprimir", "arqueo", "cierre de caja".
- Pantallas de la puerta: resultado en verde (permitido), rojo (rechazado) o ámbar (advertencia), a pantalla completa.
- Sin decisiones aún: nombre comercial definitivo, dominio de producción y hosting final (producción en nube, Fase 3).

## Brand Commitments

- Nombre de trabajo: **Acceso**. Se conserva.
- No hay logo, paleta ni tipografía de marca definidos; la identidad visual es parte de este rediseño.

## Evidence on Hand

- `PLAN.md` y `docs/` describen las reglas de negocio, los casos de uso y los resultados de carga (≈280 escaneos/s con un solo proceso) y el guion del piloto.
- No hay fotos, testimonios, casos de estudio ni logos. No inventar clientes, cifras comerciales ni citas.

## Product Principles

1. Cada resultado de la puerta se entiende en menos de un segundo, sin leer.
2. Un error de cobro o de ingreso es más costoso que una demora: confirmar antes de ejecutar lo irreversible (anular, devolver, cerrar caja).
3. El operario decide con la información justa en pantalla: nombre, sector, motivo; el resto está a un toque.
4. Lo que se ve ocurrir se puede verificar: cada venta, anulación e ingreso deja rastro visible.

## Accessibility & Inclusion

- Contraste AA mínimo en ambos temas, incluido el de la puerta bajo sol.
- Objetivos táctiles de al menos 44 px; resultados de la puerta legibles a un metro.
- El estado nunca se transmite solo por color: cada resultado combina color, texto y, en la puerta, sonido o vibración distintos.
- Teclado completo en el panel de taquilla y foco visible.
