---
target: apps/backoffice
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice"
timestamp: 2026-12-08T15-45-02Z
slug: apps-backoffice
closed: true
---
# Critica 3: Taquilla (apps/backoffice) - 26/40
Method: dual-agent (A diseño, B detector y navegador). Con navegador.

Heuristicas: estado 3, mundo real 3, control 2, consistencia 2, prevencion 3, reconocer 3, eficiencia 2, minimalismo 3, recuperacion 3, ayuda 2.
Especificidad: Venta y Caja especificas; administracion generica.
Detector: 8 advisory en styles.css (320-321 colores de ticket: falsos positivos probables; 109/362/1755 tamaños; 731/749/969 radios). Navegador: contraste 2.4:1 en textarea de Puesto en oscuro (packages/design/src/base.css no estiliza textarea).

## Prioridades
- [P1] components/Confirm.tsx:22,:51 se puede cerrar mientras procesa y el fallo se pierde. locked={busy} y disabled={busy}. (harden)
- [P1] App.tsx:36-50,:112 todos aterrizan en Mi puesto y no en Venta. (shape)
- [P2] screens/Puesto.tsx:251-303 error rojo con formulario vacio, boton "de ... entradas", titulares en textarea "nombre; documento". (clarify)
- [P2] screens/Batches.tsx:79-99,:200 registra e imprime sin confirmar (no ejecutado). (harden)
- [P2] screens/Support.tsx buscador: "Buscar" cae a segunda linea a todo el ancho; styles.css:1421. (layout)

## Personas
Alex: sin atajos de tarifas ni a Venta. Sam: h1 no es la seccion. Casey: boton de Mi puesto bajo el pliegue.

## Menores
Live.tsx:130-158 "Todo en orden" sin datos; faltante de caja sin siguiente paso; etiqueta "Usted" parece boton (Users.tsx:171); medios de pago en rejilla 2+1; botones de Reportes de 36px.

## Preguntas
¿Mi puesto deberia ser un modo dentro de Venta? ¿Que hace el cajero si la caja no cuadra?
