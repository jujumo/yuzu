# Stage 1: build the webapp
FROM node:22-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
# "debug" (make debug) turns on the webapp's debug tools
ARG WEB_MODE=production
RUN npm run build -- --mode "$WEB_MODE"

# Stage 2: the server, which also serves the webapp
FROM python:3.13-slim
COPY server/pyproject.toml /app/
COPY server/yuzu_server /app/yuzu_server
RUN pip install --no-cache-dir /app
COPY --from=web /web/dist /srv/web
VOLUME /data
# The installed applications, when the host has built them (make app-windows).
RUN mkdir /downloads
EXPOSE 8000
CMD ["yuzu_server", "--data_dir", "/data", "--static_dir", "/srv/web", "--downloads_dir", "/downloads"]
