# Stage 1: build the webapp. On the machine's own architecture: the result is the same for all.
FROM --platform=$BUILDPLATFORM node:22-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
# "debug" (make debug) turns on the webapp's debug tools
ARG WEB_MODE=production
# The build shown on the unlock screen (the Makefile sets it)
ARG VITE_VERSION=
RUN npm run build -- --mode "$WEB_MODE"

# Stage 2: the server, which also serves the webapp
FROM python:3.13-slim
COPY server/pyproject.toml /app/
COPY server/yuzu_server /app/yuzu_server
RUN pip install --no-cache-dir /app
COPY --from=web /web/dist /srv/web
VOLUME /data
# The installed applications the webapp links to: those the host has built (make apps),
# maybe none. .dockerignore keeps the debug variants out: they only serve plain HTTP and
# the self-signed HTTPS of make debug, where compose.yaml mounts app/dist over this directory.
# Not a COPY: it fails when app/dist is missing.
RUN --mount=type=bind,target=/context mkdir /downloads && \
    for file in /context/app/dist/yuzu-*; do [ ! -e "$file" ] || cp "$file" /downloads/; done
EXPOSE 8000
CMD ["yuzu_server", "--data_dir", "/data", "--static_dir", "/srv/web", "--downloads_dir", "/downloads"]
