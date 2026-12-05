-- Garantías que viven en la base y no dependen de que el código se acuerde de cumplirlas.

-- 1. Rol de la aplicación: sin BYPASSRLS, sin DELETE. Nada de negocio se borra.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acceso_app') THEN
    CREATE ROLE acceso_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;--> statement-breakpoint

GRANT USAGE ON SCHEMA org, identity, catalog, sales, cashier, tickets, access, audit TO acceso_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA org, identity, catalog, sales, cashier, tickets, access TO acceso_app;--> statement-breakpoint
-- La auditoría solo se lee y se inserta.
GRANT SELECT, INSERT ON audit.log TO acceso_app;--> statement-breakpoint
-- Las tablas que agreguen migraciones futuras nacen con los mismos permisos.
ALTER DEFAULT PRIVILEGES IN SCHEMA org, identity, catalog, sales, cashier, tickets, access
  GRANT SELECT, INSERT, UPDATE ON TABLES TO acceso_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA audit GRANT SELECT, INSERT ON TABLES TO acceso_app;--> statement-breakpoint

-- 2. Auditoría inmutable: ni siquiera el dueño de la tabla puede modificarla sin quitar el trigger a propósito.
CREATE FUNCTION audit.forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit.log es de solo inserción';
END $$;--> statement-breakpoint
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit.log
  FOR EACH ROW EXECUTE FUNCTION audit.forbid_change();--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit.log
  FOR EACH STATEMENT EXECUTE FUNCTION audit.forbid_change();--> statement-breakpoint

-- 3. Aislamiento entre organizadores: cada transacción declara su organizador (app.organizer_id)
--    y la base solo le muestra y le deja escribir sus propias filas. Sin declararlo, no ve nada.
CREATE FUNCTION org.current_organizer() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.organizer_id', true), '')::uuid
$$;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION org.current_organizer() TO acceso_app;--> statement-breakpoint

DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT table_schema AS s, table_name AS n
    FROM information_schema.columns
    WHERE column_name = 'organizer_id'
      AND table_schema IN ('org','identity','catalog','sales','cashier','tickets','access','audit')
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.s, t.n);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I.%I USING (organizer_id = org.current_organizer()) WITH CHECK (organizer_id = org.current_organizer())',
      t.s, t.n);
  END LOOP;
END $$;--> statement-breakpoint

-- La tabla de organizadores se aísla por su propio id.
ALTER TABLE org.organizer ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON org.organizer
  USING (id = org.current_organizer()) WITH CHECK (id = org.current_organizer());
