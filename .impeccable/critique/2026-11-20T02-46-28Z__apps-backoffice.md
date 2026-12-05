---
target: critique
total_score: 23
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 4
target_identity: "file:/mnt/c/Users/ordano/Documents/Clientes-Consultoria/acceso/apps/backoffice"
timestamp: 2026-11-20T02-46-28Z
slug: apps-backoffice
---
# Critique: Taquilla (apps/backoffice)

Method: dual-agent (A diseño y B detector, aislados). Browser scan not run: Chrome no lanza desde WSL. Evidencia solo de código.
Mode: Operate. All 10 heuristics applied.

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|---|---|---|
| 1 | Visibility of System Status | 2 | Pantallas que quedan en "Cargando…" si falla la carga (Puesto.tsx:124, Control.tsx:86, Batches.tsx:108). Turno no verificado se muestra como cerrado (App.tsx:83-89). |
| 2 | Match System / Real World | 3 | Terminología de dominio sólida ("Caja cuadrada", "Devolver a bodega"). Fugas técnicas: "N.º" con 8 caracteres del ID (Support.tsx:66). |
| 3 | User Control and Freedom | 2 | Cambiar de evento borra el borrador sin aviso (Sell.tsx:204). El reporte de cierre se pierde al salir (Shift.tsx:17). |
| 4 | Consistency and Standards | 2 | Sell ofrece impresora y navegador, Support solo navegador. Confirmación nativa en Events (Events.tsx:285) y Dialog en el resto. |
| 5 | Error Prevention | 2 | Cierre de turno sin confirmación (Shift.tsx:112-119). Anular con motivo de 3 caracteres (Puesto.tsx:247-254). Desactivar usuario directo (Users.tsx:143). Positivo: cobrar deshabilitado hasta validar (Sell.tsx:350). |
| 6 | Recognition Rather Than Recall | 3 | Tarifas con precio y cupo a la vista (Sell.tsx:219-244). Resultados con nombre, documento y sector (Support.tsx:60-68). |
| 7 | Flexibility and Efficiency | 2 | 40 entradas = 40 toques en +/- (Sell.tsx:228-241). "Nueva venta" no repite la última. Positivo: rangos "1-5, 8" (Puesto.tsx:177). |
| 8 | Aesthetic and Minimalist Design | 3 | Estructura por reglas, sin tarjetas anidadas. Sobrecarga: 11 pestañas de admin (App.tsx:39), cuatro acciones en la cabecera de evento (Events.tsx:262-295). |
| 9 | Error Recovery | 2 | Buen reintento sin duplicar (Sell.tsx:99-103). "Error inesperado" genérico (Puesto.tsx:97, Shift.tsx:27). Reports muestra "No hay turnos" si falla la carga (Reports.tsx:56). |
| 10 | Help and Documentation | 2 | Ayuda inline breve (Puesto.tsx:177). Sin ayuda a nivel de pantalla. |
| **Total** | | **23/40** | **Acceptable** (20-27) |

## Design Specificity Verdict

LLM assessment: parcialmente específica. La identidad es sobria (Arimo, radios de 2 px, regla de tinta de 2 px, rojo como único acento). La composición (barra lateral, paneles, tablas, fila de KPI) serviría sin cambios a un CRM. Lo que la ancla al producto está en el flujo y el copy: "Caja cuadrada / Sobra / Falta", "Devolver a bodega", el ticket de 80 mm con QR. El chrome no tiene nada del ticket ni de la caja.

Deterministic scan: `detect` sobre src, src/screens y src/components devolvió 0 hallazgos. Cobertura parcial: no verificado para .tsx ni estilos inline. No hay falsos positivos que anotar.

## Overall Impression

Operativo y sobrio, con buen flujo de cobro y soporte. Lo que falla está en los bordes: confirmaciones, estados de error y el comprobante que desaparece. La mayor oportunidad es tratar bien lo irreversible.

## What's Working

1. Cobro (Sell.tsx:350-353): el total es lo primero que se lee y el botón dice qué va a cobrar.
2. Venta idempotente en Sell (Sell.tsx:57-60, 93-103): clave estable y mensaje "esta venta ya estaba registrada".
3. Diálogos de Soporte (Support.tsx:197-226): el botón usa el verbo de la acción, el motivo es obligatorio y el reembolso aparece solo al anular.

## Priority Issues

1. **[P1] Venta física puede duplicarse tras error de red.** Puesto.tsx:89 genera `crypto.randomUUID()` en cada envío, así que un reintento crea una clave nueva. Sell.tsx:57-60 ya resuelve esto con una clave estable. Por qué importa: viola "nunca se acepta dos veces" en la taquilla. Fix: usar una clave estable por intento, como Sell. Verificar con el backend que la clave es lo que deduplica. Comando: `/impeccable harden`.
2. **[P1] Acciones irreversibles sin confirmación.** Cerrar turno (Shift.tsx:112-119), anular y devolver (Puesto.tsx:244-254), desactivar usuario (Users.tsx:146), pasar evento a en venta (Events.tsx:275). Viola el principio 2 de PRODUCT.md. Fix: confirmación con resumen (cantidad, monto, medio) y frase "no se puede deshacer", usando el Dialog existente. Comando: `/impeccable clarify`.
3. **[P1] Errores de carga que se ven como otra cosa.** Puesto, Control y Batches muestran "Cargando…" o quedan vacíos cuando falla la carga (Puesto.tsx:124, Control.tsx:86, Batches.tsx:108). Reports muestra "No hay turnos" (Reports.tsx:56). El turno no verificado cuenta como cerrado (App.tsx:83-89). Fix: estado de error con reintento y turno con tres valores (abierto, cerrado, no verificado). Comando: `/impeccable harden`.
4. **[P1] Comprobante de venta desaparece.** Tras cobrar no queda número de orden, medio, recibido ni vuelto (Sell.tsx:116-123), justo cuando el cajero los necesita. Fix: bloque de comprobante fijo hasta "Nueva venta". Comando: `/impeccable clarify`.
5. **[P2] El rojo significa demasiadas cosas.** Es la acción primaria (base.css:130-139), la destructiva (base.css:141-144), el error (base.css:83-86), el foco (tokens.css:33) y el punto de turno (styles.css:100-108). Fix: primario en tinta, rojo solo para anular, cerrar y errores. Comando: `/impeccable quieter`.

## Persona Red Flags

- **Sam (teclado y lector de pantalla):** el turno cerrado se marca solo con un punto rojo (App.tsx:129-134). "Desactivar" explica el bloqueo solo en `title` y el botón deshabilitado no recibe foco (Users.tsx:144-145). Retícula y Salir miden 36 px, por debajo de los 44 px de PRODUCT.md (App.tsx:59, styles.css:119-121). El panel en vivo se actualiza cada 3 s sin región aria-live (Live.tsx:16).
- **Alex (eficiencia):** 40 entradas son 40 toques (Sell.tsx:228-241). "Nueva venta" borra todo (Sell.tsx:110-115), aunque la venta repetida es el caso frecuente según PRODUCT.md.
- **Jordan (primera vez):** el formato "nombre; documento" por línea (Puesto.tsx:217-222) no se explica en pantalla.

## Minor Observations

- "Retícula" de herramienta de diseño aparece a todos los roles (App.tsx:54-69).
- `.center` no está definida, así que el "Cargando…" inicial no se centra (App.tsx:101).
- Dos formatos de moneda (Batches.tsx:33, api.ts:35).
- Batches.tsx:192 no muestra la columna `batches` que sí trae el tipo (Batches.tsx:22).
- "Rechazada" se repite en cada fila (Live.tsx:215).

## Questions to Consider

- Si el rojo es la acción primaria, cobrar y anular se ven igual. ¿Qué pasa si el rojo queda solo para lo que quita dinero o entradas?
- ¿Qué elemento (el ticket de 80 mm, el QR, el arqueo) podría llevar la identidad a taquilla sin decorarla?
- Un operario que anula la entrada 9 en vez de la 10: ¿cómo lo ve antes de confirmar?

## Run Notes

- Assessment A no revisó en detalle Events.tsx, Users.tsx ni Venues.tsx (solo búsqueda), ni ThemeSwitch.tsx.
- Verificado en el código: Puesto.tsx:89 y Shift.tsx:112-119.
- Sin navegador: no hay overlay visible ni prueba de uso.
