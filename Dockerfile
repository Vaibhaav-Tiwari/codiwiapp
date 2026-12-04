FROM node:22-alpine AS base
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages/ ./packages/
COPY apps/cloud-server/ ./apps/cloud-server/

RUN pnpm install --no-frozen-lockfile --filter @codesync/cloud-server...
RUN pnpm --filter @codesync/cloud-server... build

RUN wget -qO /tmp/dbip-country.mmdb.gz https://download.db-ip.com/free/dbip-country-lite-2026-12.mmdb.gz \
    && echo '377db6bea7629904eace4bfc84291d1bf9008bc05c71a1b24af2ffa37b10c521  /tmp/dbip-country.mmdb.gz' | sha256sum -c - \
    && gzip -dc /tmp/dbip-country.mmdb.gz > /app/dbip-country.mmdb \
    && rm /tmp/dbip-country.mmdb.gz

ENV CODIWI_COUNTRY_DB=/app/dbip-country.mmdb
ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "apps/cloud-server/dist/src/bin/server.js"]
