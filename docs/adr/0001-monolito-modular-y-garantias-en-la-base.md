# ADR 0001: Monolito modular y garantías en la base de datos

Estado: aceptada

## Decisión

- Un solo backend (Node.js + TypeScript + Fastify) dividido en módulos, uno por esquema de PostgreSQL. No microservicios.
- Las reglas que no pueden fallar se aplican en la base, no solo en el código:
  - Cupo: `CHECK (sold <= quota)` y descuento con `UPDATE` condicional.
  - Un ingreso por entrada y sesión: clave primaria `(ticket_id, session_id)` en `access.presence`.
  - Auditoría de solo inserción: trigger que bloquea `UPDATE`, `DELETE` y `TRUNCATE`.
  - Aislamiento entre organizadores: Row Level Security con el rol `acceso_app`, que además no puede borrar.
- Toda operación de negocio corre dentro de `withTenant`, que declara el organizador de la transacción.
- Los ids son UUID v7 generados por la aplicación (también por el celular), para que reenviar un lote no duplique.

## Por qué

Ventas, cupos y validación necesitan transacciones en una sola base; separar servicios obligaría a compensaciones y
a diagnosticar fallas entre servicios el día del evento. Ver PLAN.md 4A.

## Consecuencias

- Toda tabla nueva con `organizer_id` debe habilitar RLS en su migración (hay una prueba que lo exige).
- La base de producción debe ser PostgreSQL 16 o superior. El entorno de pruebas usa PostgreSQL 18.
- `access` es el primer candidato a separarse como servicio si la carga lo pide.
