FROM node:24.23.0-bookworm-slim AS deps
WORKDIR /opt/pulse
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/core/package.json packages/core/
COPY packages/types/package.json packages/types/
COPY packages/sdk/package.json packages/sdk/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
COPY apps/pulse/package.json apps/pulse/
COPY plugins/package.json plugins/
COPY extensions/ extensions/
RUN corepack pnpm --version

FROM deps AS build
ARG CACHE_SCOPE=local
RUN --mount=type=cache,id=pulse-pnpm-${CACHE_SCOPE},target=/pnpm/store corepack pnpm install --store-dir=/pnpm/store --frozen-lockfile
COPY . .
RUN corepack pnpm build

FROM deps AS production-deps
ARG CACHE_SCOPE=local
RUN --mount=type=cache,id=pulse-pnpm-${CACHE_SCOPE},target=/pnpm/store corepack pnpm --filter pulse install --store-dir=/pnpm/store --prod --frozen-lockfile

FROM node:24.23.0-bookworm-slim AS runtime
WORKDIR /opt/pulse
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 PULSE_DATA_DIR=/data
# Use unprivileged ICMP datagram sockets, without file capabilities or setuid.
RUN apt-get update && apt-get install -y --no-install-recommends iputils-ping \
    && install -m 0755 /usr/bin/ping /tmp/ping && mv /tmp/ping /usr/bin/ping \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir /data && chown node:node /data && chmod 700 /data

FROM runtime
COPY --from=production-deps /opt/pulse/node_modules ./node_modules
COPY --from=build /opt/pulse/dist/pulse.mjs ./dist/pulse.mjs
COPY --from=build /opt/pulse/dist/probe.mjs ./dist/probe.mjs
COPY --from=build /opt/pulse/dist/agent.mjs ./dist/agent.mjs
COPY --from=build /opt/pulse/dist/sync.mjs ./dist/sync.mjs
COPY --from=build /opt/pulse/packages/web/dist ./packages/web/dist
USER node
EXPOSE 3001
VOLUME /data
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","dist/pulse.mjs"]
