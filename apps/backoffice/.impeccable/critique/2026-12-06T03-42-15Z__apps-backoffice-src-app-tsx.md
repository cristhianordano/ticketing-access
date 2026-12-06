---
target: panel de taquilla (apps/backoffice)
total_score: 29
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice/apps/backoffice/src/App.tsx"
timestamp: 2026-12-06T03-42-15Z
slug: apps-backoffice-src-app-tsx
---
# Critica: panel de taquilla (apps/backoffice/src/App.tsx)

Method: dual-agent (A: revision de diseno · B: detector y mediciones de navegador). Modo Operate.

## Design Health Score: 29/40 (Bueno, tramo bajo)
1 Visibilidad del estado 3 · 2 Lenguaje real 4 · 3 Control y libertad 3 · 4 Consistencia 2 · 5 Prevencion de errores 3 · 6 Reconocimiento 3 · 7 Flexibilidad 3 · 8 Minimalismo 3 · 9 Recuperacion de errores 3 · 10 Ayuda 2.

## Veredicto de especificidad
Distintivo en Venta (placa negra del total, placa de sector), generico en ~80% de las pantallas (Caja, Buscar, Panel en vivo, Usuarios). Detector: 7 hallazgos en styles.css y 1 en base.css (tamano tipografico clamp 2.5rem, radios 14/8 px, colores #000/#777 de la vista previa del ticket). Coinciden A y B en la desviacion del menu de vidrio (radio 14 px, backdrop-filter). DESIGN.md esta desactualizado respecto al codigo (barra superior con pestanas vs. riel lateral con grupos).

## Prioridades
- [P1] La firma (color/tinta) desaparece fuera de Venta. Fix: placa de contexto de tinta (evento y turno) en cada pantalla operativa y total de tinta en Caja. /impeccable bolder
- [P1] Cierre de caja con jerarquia invertida: "Corregir efectivo inicial" pesa mas que "Cerrar turno". Fix: correccion discreta, Cerrar turno en tinta al escribir el monto, diferencia en vivo. /impeccable clarify, /impeccable harden
- [P1] Movil: el motivo del bloqueo de "Cobrar" esta lejos y el boton deshabilitado se lee mal (2,9:1; los controles inactivos estan exentos de AA). Fix: razon dentro de la barra de cobro y boton legible. Solapamiento de barras fijas sin confirmar. /impeccable adapt
- [P2] Reportes y Panel en vivo sin jerarquia (5 KPI iguales, Gs. 0 x8, descargas partidas). Fix: KPI heroe y descargas en un menu. /impeccable layout
- [P2] Deriva del sistema: menu de vidrio y radio 14 px contradicen "plano"; DESIGN.md desactualizado. Decision de duenos. /impeccable polish, /impeccable document

## Personas
Cajero de mostrador: sin "Nueva venta" ni foco devuelto tras cobrar; atajos de monto fijos; Ctrl+Enter a ~11 px gris. Soporte: Buscar en movil parece roto, sin ejemplos; anular exige leer el dialogo con el cliente esperando. Sam: foco de 3 px correcto; texto de turno ~11 px. Casey: menu arriba a la izquierda, "Mas" esconde 6 secciones, "Reiniciar clave" y "Desactivar" a ~12 px.

## Menores
18 elementos de 36 px en escritorio (44 en tactil); fechas largas de Eventos en movil; tarjetas de tarifa de 5 filas; "Disponibles [G]" sin nombre; hueco de ~250 px en la columna de cobro del escritorio; 401 en consola por carga (probable consulta de sesion previa al login).

## Preguntas
Por que Caja no usa tinta si la placa es la firma? El vidrio responde a una necesidad real? Por que el cajero aterriza en Mi puesto y no en Venta? Cual es la fuente de verdad: DESIGN.md o el riel actual?
