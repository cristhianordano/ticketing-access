-- Los permisos salen solo de identity.role_assignment: las funciones dejan de devolver el rol.
DROP FUNCTION identity.auth_lookup(text, text);--> statement-breakpoint
CREATE FUNCTION identity.auth_lookup(p_slug text, p_document text)
RETURNS TABLE (user_id uuid, organizer_id uuid, name text, password_hash text, pin_hash text, active boolean, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, u.organizer_id, u.name, u.password_hash, u.pin_hash, u.active, u.expires_at
  FROM org.organizer o
  JOIN identity.app_user u ON u.organizer_id = o.id
  WHERE o.slug = p_slug AND o.status = 'active' AND u.document = p_document
$$;--> statement-breakpoint

DROP FUNCTION identity.session_lookup(bytea);--> statement-breakpoint
CREATE FUNCTION identity.session_lookup(p_token_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, organizer_id uuid, name text, grants jsonb,
               auth_method text, device_id uuid, device_key jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, u.id, s.organizer_id, u.name,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('role', a.role, 'eventId', a.event_id))
      FROM identity.role_assignment a
      WHERE a.user_id = u.id AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())
    ), '[]'::jsonb),
    s.auth_method, s.device_id, d.public_key
  FROM identity.session s
  JOIN identity.app_user u ON u.id = s.user_id
  JOIN org.organizer o ON o.id = s.organizer_id
  LEFT JOIN identity.device d ON d.id = s.device_id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.active AND (u.expires_at IS NULL OR u.expires_at > now())
    AND o.status = 'active'
    -- Un celular dado de baja deja sin efecto sus sesiones.
    AND (s.device_id IS NULL OR d.status = 'active')
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION identity.auth_lookup(text, text), identity.session_lookup(bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION identity.auth_lookup(text, text), identity.session_lookup(bytea) TO acceso_app;
