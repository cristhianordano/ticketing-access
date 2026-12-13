// Permisos y roles. La API comprueba permisos (nunca nombres de rol); las apps usan el mismo mapa para mostrar solo lo permitido.
// Ver docs/adr/0002-acceso-con-google-y-rbac.md.

export const roles = ['admin', 'cashier', 'gate', 'supervisor', 'support', 'auditor', 'external_organizer'] as const;
export type Role = (typeof roles)[number];

export const ROLE_NAMES: Record<Role, string> = {
  admin: 'Administrador',
  supervisor: 'Supervisor',
  cashier: 'Cajero',
  support: 'Soporte',
  gate: 'Puerta',
  auditor: 'Contador / auditor',
  external_organizer: 'Organizador externo',
};

const SELLERS = ['admin', 'supervisor', 'cashier'] as const;
const DESK = ['admin', 'supervisor', 'cashier', 'support'] as const;
const STAFF = ['admin', 'supervisor'] as const;

/** Qué roles tienen cada permiso. */
export const PERMISSIONS = {
  'shift.operate': SELLERS,
  'shift.manage_opening': ['admin'],
  'sale.create': SELLERS,
  'sale.courtesy': STAFF,
  'sale.confirm_identity': STAFF,
  'ticket.read': DESK,
  'ticket.print': DESK,
  'ticket.reissue': DESK,
  'ticket.rename': ['admin', 'supervisor', 'support'],
  'ticket.void': STAFF,
  'event.read': STAFF,
  'event.manage': ['admin'],
  'user.manage': ['admin'],
  'physical.assign': STAFF,
  'physical.control': STAFF,
  'physical.sell': SELLERS,
  'batch.manage': STAFF,
  'batch.stock': SELLERS,
  'report.view': ['admin', 'supervisor', 'auditor', 'external_organizer'],
  'report.cash': ['admin', 'supervisor', 'auditor'],
  'report.export': ['admin', 'auditor'],
  'gate.scan': ['supervisor', 'gate'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

/** Una asignación vigente: un rol en todo el organizador (`eventId: null`) o solo en un evento. */
export interface Grant {
  role: Role;
  eventId: string | null;
}

const allows = (g: Grant, p: Permission) => (PERMISSIONS[p] as readonly Role[]).includes(g.role);

/** Sin `eventId` exige alcance de organizador; con `eventId` vale la asignación del organizador o la de ese evento. */
export const can = (grants: readonly Grant[], p: Permission, eventId?: string | null): boolean =>
  grants.some((g) => allows(g, p) && (g.eventId === null || (!!eventId && g.eventId === eventId)));

/** Tiene el permiso en algún lado (organizador o cualquier evento). */
export const canAnywhere = (grants: readonly Grant[], p: Permission): boolean => grants.some((g) => allows(g, p));

/** Eventos donde tiene el permiso: `null` significa todos. */
export function eventsWith(grants: readonly Grant[], p: Permission): string[] | null {
  const mine = grants.filter((g) => allows(g, p));
  if (mine.some((g) => g.eventId === null)) return null;
  return [...new Set(mine.map((g) => g.eventId as string))];
}

/** Permisos que tiene en algún lado: solo para ordenar la interfaz. */
export const permissionsOf = (grants: readonly Grant[]): Permission[] =>
  (Object.keys(PERMISSIONS) as Permission[]).filter((p) => canAnywhere(grants, p));

/** Motivos con que el servidor devuelve a la pantalla de inicio tras pasar por Google (`?error=`). */
export const LOGIN_ERRORS: Record<string, string> = {
  sin_acceso: 'Esa cuenta de Google no tiene acceso. Pida una invitación a su administrador.',
  invitacion_invalida: 'La invitación ya se usó o venció. Pida un enlace nuevo.',
  otro_correo: 'Entró con una cuenta distinta a la invitada. Elija la cuenta del correo que recibió la invitación.',
  vencido: 'El inicio de sesión tardó demasiado. Intente de nuevo.',
  google: 'No se pudo completar el inicio con Google. Intente de nuevo.',
};
