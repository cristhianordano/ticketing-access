-- Aislamiento por organizador de la tabla nueva y referencia al evento.
SELECT org.enable_tenant_rls('identity.role_assignment');--> statement-breakpoint
ALTER TABLE identity.role_assignment ADD CONSTRAINT role_assignment_event_fk FOREIGN KEY (event_id) REFERENCES catalog.event(id);--> statement-breakpoint

-- Cada usuario conserva exactamente lo que tenía: su rol, en todo el organizador.
-- El organizador externo exige un evento; los que existan quedan asignados a cada evento del organizador.
INSERT INTO identity.role_assignment (id, organizer_id, user_id, role)
SELECT gen_random_uuid(), organizer_id, id, role FROM identity.app_user WHERE role <> 'external_organizer';--> statement-breakpoint
INSERT INTO identity.role_assignment (id, organizer_id, user_id, role, event_id)
SELECT gen_random_uuid(), u.organizer_id, u.id, u.role, e.id
FROM identity.app_user u JOIN catalog.event e ON e.organizer_id = u.organizer_id
WHERE u.role = 'external_organizer';--> statement-breakpoint

-- La sesión devuelve además las asignaciones vigentes: revocar surte efecto en la petición siguiente.
DROP FUNCTION identity.session_lookup(bytea);--> statement-breakpoint
CREATE FUNCTION identity.session_lookup(p_token_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, organizer_id uuid, name text, role text, grants jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, u.id, s.organizer_id, u.name, u.role,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('role', a.role, 'eventId', a.event_id))
      FROM identity.role_assignment a
      WHERE a.user_id = u.id AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())
    ), '[]'::jsonb)
  FROM identity.session s
  JOIN identity.app_user u ON u.id = s.user_id
  JOIN org.organizer o ON o.id = s.organizer_id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.active AND (u.expires_at IS NULL OR u.expires_at > now())
    AND o.status = 'active'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION identity.session_lookup(bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION identity.session_lookup(bytea) TO acceso_app;
