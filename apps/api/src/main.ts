import { buildApp } from './app';
import { checkAuthConfig, loadConfig } from './config';
import { createDb } from './db/client';
import { oidcProvider } from './modules/identity/oidc';
import { keyStoreFromFile } from './modules/tickets/keys';

const config = loadConfig();
checkAuthConfig(config);
const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;
const { db, pool } = createDb(config.DATABASE_URL);
const app = await buildApp({
  db,
  keys: keyStoreFromFile(config.SIGNING_KEYS_FILE),
  printer: {
    host: config.PRINTER_HOST,
    port: config.PRINTER_PORT,
    dpi: config.PRINTER_DPI,
    widthMm: config.PRINTER_WIDTH_MM,
    heightMm: config.PRINTER_HEIGHT_MM,
  },
  sessionTtlHours: config.SESSION_TTL_HOURS,
  loginRateMax: config.LOGIN_RATE_MAX,
  secureCookies: config.NODE_ENV === 'production' || config.PUBLIC_URL.startsWith('https://'),
  publicUrl: config.PUBLIC_URL,
  devLogin: config.AUTH_DEV_LOGIN,
  google:
    clientId && clientSecret
      ? { provider: oidcProvider({ issuer: config.OIDC_ISSUER, clientId, clientSecret }), secret: clientSecret }
      : undefined,
  logger: true,
});

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
