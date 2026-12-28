FROM caddy:2-alpine AS gateway
# Listen on high ports so the proxy can also run without Linux capabilities.
RUN mkdir -p /config /data && chown -R 1000:1000 /config /data \
    && if command -v setcap >/dev/null; then setcap -r /usr/bin/caddy || true; fi
COPY Caddyfile /etc/caddy/Caddyfile
USER 1000:1000
RUN DOMAIN=room.example.org caddy validate --config /etc/caddy/Caddyfile

FROM node:24-bookworm-slim AS relay
WORKDIR /app
RUN install -d -o node -g node -m 0700 /data
ENV AGENTROOM_DATA_DIR=/data
COPY admin.mjs db.mjs server.mjs worker.mjs ./
COPY drizzle/0000_init.sql ./drizzle/0000_init.sql
USER node
CMD ["node", "server.mjs"]
