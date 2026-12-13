---
target: apps/backoffice
total_score: 29
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice"
timestamp: 2026-12-12T18-57-46Z
slug: apps-backoffice
---
# Panel 29/40. Method: dual-agent (A diseño, B detector y navegador). Revisor A distinto y mas estricto que el de la corrida anterior (31).
Heuristicas: 3,3,3,3,3,3,3,3,3,2.
P1: "Faltan X" duplicado en Mi puesto (why + CashTender, dos role=status; Puesto.tsx:315-319, CashTender.tsx:28). Reportes muestra solo 5 cierres sin ordenar por diferencia (Reports.tsx:243,264).
P2: topbar-shift sin affordance ni hora de apertura (App.tsx:231-240); ayuda de Caja inexacta para admin que ve efectivo esperado antes de contar (Shift.tsx:202, rompe conteo a ciegas).
P3: Control.tsx:201 rango from-to sin formatRanges; ayuda ausente en Reportes y Eventos; .quick-cash triplicado en styles.css; Recibido aparece y desaparece en Mi puesto.
Detector: 9 advisory en styles.css (4 fuente, 5 color), sin antipatrones. Navegador 390 y 1280, 8 pantallas: sin desborde, sin objetivos <44 en movil, sin contraste bajo; topbar-shift es boton de 117x44 y lleva a Caja; Justo da Vuelto Gs. 0. En 1280 hay objetivos de puntero de 23 a 36px.
Para 36+: ayuda en las pantallas faltantes, quitar duplicados, hora y affordance en la barra del turno, formatRanges en Control, Puesto con METHOD_LABEL y change(), separar error de permiso y red en Reportes.
