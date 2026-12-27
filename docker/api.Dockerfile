# Multi-stage Dockerfile sécurisé (non-root) pour @cms/api
FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@12.31.0

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-workspace.yaml tsconfig.base.json pnpm-lock.yaml ./
COPY packages/ ./packages/
COPY plugins/ ./plugins/
COPY apps/api/ ./apps/api/
RUN pnpm install --frozen-lockfile --filter @cms/api...
RUN pnpm --filter @cms/api build
RUN CI=true pnpm prune --prod

FROM node:22-alpine AS runner
WORKDIR /app/apps/api
ENV NODE_ENV=production
# SECURITY : exécution sous utilisateur non-root dédié
USER node
COPY --from=builder --chown=node:node /app/node_modules /app/node_modules
COPY --from=builder --chown=node:node /app/apps/api/node_modules /app/apps/api/node_modules
COPY --from=builder --chown=node:node /app/apps/api/package.json ./package.json
COPY --from=builder --chown=node:node /app/apps/api/dist ./dist
EXPOSE 4000
CMD ["node", "dist/server.js"]
