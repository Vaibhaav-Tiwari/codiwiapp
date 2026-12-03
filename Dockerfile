FROM node:22-alpine AS base
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages/ ./packages/
COPY apps/cloud-server/ ./apps/cloud-server/

RUN pnpm install --no-frozen-lockfile --filter @codesync/cloud-server...
RUN pnpm --filter @codesync/cloud-server... build

ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "apps/cloud-server/dist/src/bin/server.js"]
