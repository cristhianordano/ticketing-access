---
target: apps/backoffice
total_score: 29
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice"
timestamp: 2026-12-12T18-13-59Z
slug: apps-backoffice
---
# Panel 29/40. Method: dual-agent (A diseño, B detector).
Heuristicas: 3,3,3,3,3,3,2,3,3,3.
P1: vuelto fantasma en Mi puesto (Puesto.tsx:267 no exige total>0; el commit 786be3f lo introdujo).
P2: estado del turno oculto en celular (App.tsx:226,319); ayuda de Mi puesto contradice la UI (Help.tsx:440); alerta "repetidos" aun por nombre (Live.tsx:145-151,238).
P2: sin atajos de billetes ni "justo" (H7=2).
P3: deriva de DESIGN.md (esquinas, sombra del cajon styles.css:863).
Detector: 9 advisory en styles.css (4 fuente, 5 color); #f1ebdf (2083) es deriva real. Sin navegador: nada sobre contraste ni tactil.
Para 36+: turno visible en celular, vuelto corregido y unico, atajos de billetes, deshacer ultima venta, "revisar si se registro", ayuda arriba y sin contradicciones.
