SELECT org.enable_tenant_rls('identity.invitation');--> statement-breakpoint

-- Como el inicio con contraseña, esto ocurre antes de saber el organizador: se exponen funciones que devuelven lo mínimo.
CREATE FUNCTION identity.invitation_lookup(p_token_hash bytea)
RETURNS TABLE (invitation_id uuid, organizer_id uuid, user_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.id, i.organizer_id, u.id, u.email
  FROM identity.invitation i
  JOIN identity.app_user u ON u.id = i.user_id
  JOIN org.organizer o ON o.id = i.organizer_id
  WHERE i.token_hash = p_token_hash AND i.used_at IS NULL AND i.expires_at > now()
    AND u.active AND (u.expires_at IS NULL OR u.expires_at > now()) AND o.status = 'active'
$$;--> statement-breakpoint

CREATE FUNCTION identity.google_memberships(p_sub text)
RETURNS TABLE (user_id uuid, organizer_id uuid, slug text, organizer_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, o.id, o.slug, o.name
  FROM identity.app_user u
  JOIN org.organizer o ON o.id = u.organizer_id
  WHERE u.google_sub = p_sub AND u.active AND (u.expires_at IS NULL OR u.expires_at > now()) AND o.status = 'active'
  ORDER BY o.name
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION identity.invitation_lookup(bytea), identity.google_memberships(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION identity.invitation_lookup(bytea), identity.google_memberships(text) TO acceso_app;
