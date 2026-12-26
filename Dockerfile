# One process, one store. Build: docker compose build
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/storage-json/package.json packages/storage-json/
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY scripts scripts
COPY packages packages
COPY apps apps
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production POS_HOST=0.0.0.0 POS_PORT=8080 POS_DATA_DIR=/data/store POS_BACKUP_KEY_FILE=/keys/backup.key POS_WEB_DIR=/app/dist/web
WORKDIR /app
COPY --from=build /src/package.json ./
COPY --from=build /src/node_modules node_modules
COPY --from=build /src/packages packages
COPY --from=build /src/apps/api/package.json apps/api/
COPY --from=build /src/dist dist
COPY templates templates
RUN mkdir -p /data /keys /backups && chown node:node /data /keys /backups && chmod 700 /data /keys /backups
USER node
EXPOSE 8080
VOLUME ["/data", "/keys", "/backups"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/api/server.mjs"]
