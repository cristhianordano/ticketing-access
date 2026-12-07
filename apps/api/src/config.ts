import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().int().positive().default(3000),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  LOGIN_RATE_MAX: z.coerce.number().int().positive().default(8),
  /** Dirección con que los usuarios abren el sistema. De ella salen la redirección de Google y los enlaces de invitación. */
  PUBLIC_URL: z.string().url().default('https://localhost:8443'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  OIDC_ISSUER: z.string().url().default('https://accounts.google.com'),
  /** Acceso con documento y clave, solo para desarrollo y pruebas. */
  AUTH_DEV_LOGIN: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Archivo JSON con las claves privadas de firma (en producción: gestor de secretos). */
  SIGNING_KEYS_FILE: z.string().optional(),
  /** Impresora térmica (Honeywell PM45, ZPL II por red). Sin PRINTER_HOST la impresión directa queda desactivada. */
  PRINTER_HOST: z.string().optional(),
  PRINTER_PORT: z.coerce.number().int().positive().default(9100),
  PRINTER_DPI: z.coerce.number().int().positive().default(203),
  PRINTER_WIDTH_MM: z.coerce.number().positive().default(80),
  PRINTER_HEIGHT_MM: z.coerce.number().positive().default(60),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

/** Si falta algo, el servidor no arranca: mejor fallar al iniciar que el día del evento. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuración inválida:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  return parsed.data;
}

/** Reglas del inicio de sesión. Las exige el servidor al arrancar (las tareas como migrar no las necesitan). */
export function checkAuthConfig(config: ReturnType<typeof loadConfig>) {
  const google = !!config.GOOGLE_CLIENT_ID && !!config.GOOGLE_CLIENT_SECRET;
  const host = new URL(config.PUBLIC_URL).hostname;
  if (config.AUTH_DEV_LOGIN && host !== 'localhost' && host !== '127.0.0.1')
    throw new Error('AUTH_DEV_LOGIN solo se permite con PUBLIC_URL en localhost: quítelo en este entorno.');
  if (!google && !config.AUTH_DEV_LOGIN) throw new Error('No hay forma de iniciar sesión: defina GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET.');
}
