---
target: critique
total_score: 25
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice"
timestamp: 2026-11-20T02-54-53Z
slug: apps-backoffice
---
# Critique 2: Taquilla (apps/backoffice)

Method: dual-agent (A diseño y B detector, aislados). Sin navegador. A no revisó a fondo Events, Users, Venues, Reports, Live, Puesto, Control ni Batches.

| # | Heuristic | Score | Key Issue |
|---|---|---|---|
| 1 | Visibilidad del estado | 3 | Aviso de turno sin verificar (App.tsx:132-136). "Cargando…" sin estructura (Sell.tsx:207). |
| 2 | Mundo real | 3 | Léxico fiel. "Retícula" y "Puesto" son jerga interna. |
| 3 | Control y libertad | 2 | Cambiar de evento borra el borrador (Sell.tsx:243). Confirm cierra aunque la acción falle (Confirm.tsx). |
| 4 | Consistencia | 2 | Anular usa formulario-diálogo y cerrar turno usa Confirm (Support.tsx:141-236 vs Shift.tsx:136). |
| 5 | Prevención de errores | 3 | Anular en Soporte no muestra importe ni efecto en caja; Enter en "Motivo" lo ejecuta. |
| 6 | Reconocer | 3 | "Efectivo contado" se escribe sin ver el esperado (Shift.tsx:124-126). |
| 7 | Flexibilidad | 2 | Sin atajos en Venta. Stepper +/- hasta 50. |
| 8 | Minimalismo | 2 | Venta: 3 paneles numerados + cobro + resumen a la vez (Sell.tsx:214-394). |
| 9 | Recuperación | 3 | "Puede reintentar: la venta no se duplica". LoadError solo en algunas pantallas. |
| 10 | Ayuda | 2 | Microcopy útil, sin ayuda por pantalla. |
| **Total** | | **25/40** | Acceptable |

Especificidad: parcial. Contenido específico del dominio; piel visual genérica. Acento rojo = acción primaria y rechazo.
Detector: 0 hallazgos; sin cobertura verificada de .tsx; escaneo con navegador falló.

Prioridades: [P1] anular/devolver en Soporte sin confirmación con cifras; [P1] Confirm cierra aunque falle; [P2] Venta sobrecargada y sin atajos; [P2] 11 pestañas planas y Retícula expuesta; [P3] identidad genérica y rojo = error.

Personas: Alex (sin atajos, sin billetes rápidos), Sam (pestañas sin patrón tablist, total aria-live ruidoso), Jordan ("Puesto" y "Control físico" sin explicar).
