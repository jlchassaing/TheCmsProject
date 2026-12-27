# Multi-stage Dockerfile sécurisé (non-root nginx) pour @cms/admin (SPA React/Vite)
FROM node:22-alpine AS builder
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@12.31.0
WORKDIR /app
COPY package.json pnpm-workspace.yaml tsconfig.base.json pnpm-lock.yaml ./
COPY packages/ ./packages/
COPY plugins/ ./plugins/
COPY apps/admin/ ./apps/admin/
RUN pnpm install --frozen-lockfile --filter @cms/admin...
ARG VITE_API_BASE_URL=http://127.0.0.1:4000
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN pnpm --filter @cms/admin build

FROM nginxinc/nginx-unprivileged:1.31-alpine AS runner
# SECURITY : patch des paquets OS Alpine puis retour immédiat sous l'UID non-root nginx (101)
USER root
RUN apk upgrade --no-cache
USER 101
COPY docker/admin.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/admin/dist /usr/share/nginx/html
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
