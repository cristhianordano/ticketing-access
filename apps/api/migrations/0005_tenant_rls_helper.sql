-- Función reutilizable: toda migración que cree una tabla con organizer_id debe llamarla.
-- (La prueba "toda tabla con organizer_id tiene RLS" falla si alguien lo olvida.)
CREATE FUNCTION org.enable_tenant_rls(p_table regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s USING (organizer_id = org.current_organizer()) WITH CHECK (organizer_id = org.current_organizer())',
    p_table);
END $$;--> statement-breakpoint

SELECT org.enable_tenant_rls('sales.refund');
