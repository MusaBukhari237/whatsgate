# Whatsgate server image: the bridge, the owner app and remote MCP in one container.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    WHATSGATE_MODE=server \
    WHATSGATE_DATA=/data \
    WHATSGATE_PORT=48731 \
    WHATSGATE_CHROME=/usr/bin/chromium

# Chromium runs WhatsApp Web; fonts render names and emoji in QR pages and messages.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji ca-certificates tini curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src ./src
COPY web ./web
COPY LICENSE README.md ./

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 48731
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD curl -fsS http://127.0.0.1:48731/health || exit 1
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--no-warnings", "src/server.mjs"]
