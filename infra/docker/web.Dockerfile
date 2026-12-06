# Contexto de build: la raíz del repositorio. Compila las dos apps y las sirve con Caddy.
FROM node:26-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY apps/door/package.json apps/door/
COPY apps/backoffice/package.json apps/backoffice/
COPY packages/ticket-crypto/package.json packages/ticket-crypto/
COPY packages/contracts/package.json packages/contracts/
COPY packages/design/package.json packages/design/
RUN pnpm install --frozen-lockfile --filter @acceso/door... --filter @acceso/backoffice...
COPY packages packages
COPY apps/door apps/door
COPY apps/backoffice apps/backoffice
RUN pnpm --filter @acceso/door build && pnpm --filter @acceso/backoffice build

FROM caddy:2
COPY infra/docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/door/dist /srv/door
COPY --from=build /repo/apps/backoffice/dist /srv/backoffice
