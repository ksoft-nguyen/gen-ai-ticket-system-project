FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@10.32.1
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
FROM nginxinc/nginx-unprivileged:1.28.2-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 docker/15-devflow-resolver.sh /docker-entrypoint.d/15-devflow-resolver.sh
COPY --from=build /app/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
