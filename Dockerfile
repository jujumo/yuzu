# Étape 1 : compiler la webapp
FROM node:22-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# Étape 2 : le serveur, qui sert aussi la webapp
FROM python:3.13-slim
COPY server/pyproject.toml /app/
COPY server/yuzu_server /app/yuzu_server
RUN pip install --no-cache-dir /app
COPY --from=web /web/dist /srv/web
VOLUME /data
EXPOSE 8000
CMD ["yuzu_server", "--data_dir", "/data", "--static_dir", "/srv/web"]
