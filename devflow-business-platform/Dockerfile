FROM node:24.22.3-bookworm-slim AS base
WORKDIR /app

FROM base AS build
RUN npm install -g pnpm@10.32.1
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM build AS tooling
# Read-only schema compatibility checks; Data Platform owns migrations.
USER node

FROM build AS production-deps
RUN pnpm prune --prod

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./package.json
USER node
EXPOSE 4000

FROM runtime AS workflow-worker
CMD ["node", "dist/workers/workflow.worker.js"]

FROM runtime AS workspace-worker
CMD ["node", "dist/workers/workspace.worker.js"]

FROM runtime AS jira-worker
CMD ["node", "dist/workers/jira.worker.js"]

FROM runtime AS api
CMD ["node", "dist/main.js"]
