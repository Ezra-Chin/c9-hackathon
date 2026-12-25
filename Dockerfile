# Recon in one container: the API serving the production website on one port.
# The image holds code only, no GRID data: docker/entrypoint.sh downloads it from GRID's official repo
# into a volume on first run and builds the database there (see docker-compose.yml).

FROM node:24-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM python:3.14-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY pipeline/requirements.txt pipeline/requirements.txt
RUN pip install --no-cache-dir -r pipeline/requirements.txt
COPY pipeline/ pipeline/
COPY --from=web /app/web/dist web/dist
COPY scripts/ scripts/
COPY docker/entrypoint.sh /usr/local/bin/recon-entrypoint
RUN chmod +x /usr/local/bin/recon-entrypoint && mkdir -p /app/pipeline/out /data/grid-data
ENV GRID_DATA_DIR=/data/grid-data PYTHONUNBUFFERED=1
EXPOSE 8787
ENTRYPOINT ["recon-entrypoint"]
