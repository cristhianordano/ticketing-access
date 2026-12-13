---
target: apps/backoffice
total_score: 31
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice"
timestamp: 2026-12-13T01-58-17Z
slug: apps-backoffice
---
# Panel 31/40. Method: dual-agent (A diseño, B detector y navegador). Base: main con #26.
Heuristicas: 3,4,3,3,3,3,3,3,3,3.
P2: aria-label ausente en Events, Users, Shift, Support, Control (por codigo, sin verificar con lector de pantalla); pista de teclado de Venta solo visible en escritorio (Sell.tsx:504); texto en --fs-xs (12px) en ~6 reglas del mostrador; 13 bloques @media 960px dispersos en styles.css.
P3: outline none en styles.css:1496 (revisar foco alterno); menu movil abierto corta "Lotes" bajo el bloque de usuario (sin verificar scroll); en 1280 los objetivos de puntero miden 30-36px.
Detector: 9 advisory en styles.css (4 fuente, 5 color), todos escala de DESIGN.md o sombras; sin antipatrones. Navegador 390 y 1280, 11 pantallas: sin desborde, sin objetivos <44 en movil, sin contraste bajo.
Cerrado desde la ronda anterior: P1 duplicado Faltan X, orden de cierres de caja, hora y flecha en la barra del turno, ayuda en Reportes y Eventos, error real de cierres de caja.
