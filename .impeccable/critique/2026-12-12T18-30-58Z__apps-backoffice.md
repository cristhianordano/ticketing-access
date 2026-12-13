---
target: apps/backoffice
total_score: 31
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice"
timestamp: 2026-12-12T18-30-58Z
slug: apps-backoffice
---
# Panel 31/40. Method: dual-agent (A diseño, B detector y navegador).
Heuristicas: 3,4,3,2,4,3,3,3,3,3.
P1: Mi puesto en celular sin barra de total fija (Puesto.tsx:326-352 vs Sell.tsx:538); cobro en efectivo distinto entre Venta y Mi puesto (Justo/Exacto, Recibido con total 0, vuelto 0 omitido Puesto.tsx:164).
P2: barra superior movil aria-hidden y no tocable (App.tsx:226); Control y Reportes sin jerarquia, rango from-to engaña (Control.tsx:201).
P3: ayuda al pie y ausente en Reportes/admin, la de Control promete "debe rendir"; estados vacios sin siguiente paso.
Detector: 12 advisory en styles.css (8 color, 4 fuente); 247-248 es el ticket de impresion (falso positivo); 1156-1162 son los colores del turno que agregue (deriva real).
Navegador 390 y 1280, 12 pantallas: sin desborde, sin objetivos <44px en movil, sin contraste bajo. .topbar-shift visible en movil.
Para 36+: componente de cobro en efectivo compartido, barra del turno tocable y accesible, total fijo en Mi puesto movil, ayuda contextual.
