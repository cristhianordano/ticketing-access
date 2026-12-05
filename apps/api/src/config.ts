import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().int().positive().default(3000),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  LOGIN_RATE_MAX: z.coerce.number().int().positive().default(8),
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
