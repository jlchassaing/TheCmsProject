# Multi-stage Dockerfile sécurisé (non-root nginx) pour @cms/admin (SPA React/Vite)
FROM node:22-alpine AS builder
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY pnpm-lock.yaml* ./
COPY packages/ ./packages/
COPY apps/admin/ ./apps/admin/
RUN pnpm install --frozen-lockfile --filter @cms/admin... || pnpm install --filter @cms/admin...
RUN pnpm --filter @cms/admin build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runner
COPY --from=builder /app/apps/admin/dist /usr/share/nginx/html
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
