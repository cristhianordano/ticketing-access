-- Aislamiento por organizador en las tablas de lotes y entradas físicas (misma regla que el resto).
SELECT org.enable_tenant_rls('tickets.batch');--> statement-breakpoint
SELECT org.enable_tenant_rls('tickets.physical_ticket');
