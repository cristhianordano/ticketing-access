-- Las sesiones también se aíslan por organizador (las tablas nuevas no heredan la política de 0001).
ALTER TABLE identity.session ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON identity.session
  USING (organizer_id = org.current_organizer()) WITH CHECK (organizer_id = org.current_organizer());--> statement-breakpoint

-- Iniciar sesión y reconocer un token ocurren ANTES de saber el organizador, así que no pueden pasar por RLS.
-- En vez de darle a la aplicación acceso a todas las filas, se exponen dos funciones que devuelven lo mínimo.
CREATE FUNCTION identity.auth_lookup(p_slug text, p_document text)
RETURNS TABLE (user_id uuid, organizer_id uuid, name text, role text, password_hash text, pin_hash text, active boolean, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, u.organizer_id, u.name, u.role, u.password_hash, u.pin_hash, u.active, u.expires_at
  FROM org.organizer o
  JOIN identity.app_user u ON u.organizer_id = o.id
  WHERE o.slug = p_slug AND o.status = 'active' AND u.document = p_document
$$;--> statement-breakpoint

CREATE FUNCTION identity.session_lookup(p_token_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, organizer_id uuid, name text, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, u.id, s.organizer_id, u.name, u.role
  FROM identity.session s
  JOIN identity.app_user u ON u.id = s.user_id
  JOIN org.organizer o ON o.id = s.organizer_id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.active AND (u.expires_at IS NULL OR u.expires_at > now())
    AND o.status = 'active'
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION identity.auth_lookup(text, text), identity.session_lookup(bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION identity.auth_lookup(text, text), identity.session_lookup(bytea) TO acceso_app;
