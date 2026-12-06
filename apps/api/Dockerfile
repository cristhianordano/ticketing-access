# Contexto de build: la raíz del repositorio (ver infra/docker/docker-compose.yml).
FROM node:26-slim
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/ticket-crypto/package.json packages/ticket-crypto/
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile --filter @acceso/api...
COPY tsconfig.base.json ./
COPY packages/ticket-crypto packages/ticket-crypto
COPY packages/contracts packages/contracts
COPY apps/api apps/api
WORKDIR /repo/apps/api
USER node
# shortcut: se ejecuta con tsx (sin paso de build); pasar a un bundle compilado antes de producción.
# Sin pnpm en el arranque: evita que descargue herramientas o reinstale dependencias en cada inicio.
CMD ["node_modules/.bin/tsx", "src/main.ts"]
