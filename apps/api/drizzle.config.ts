import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './migrations',
  schemaFilter: ['org', 'identity', 'catalog', 'sales', 'cashier', 'tickets', 'access', 'audit'],
});
