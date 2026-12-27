# syntax=docker/dockerfile:1

# 1. The interface
FROM node:22-slim AS web
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build

# 2. Python packages, at the exact versions in the lock file
FROM python:3.12-slim AS packages
COPY backend/requirements.lock /tmp/
RUN python -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir --disable-pip-version-check -r /tmp/requirements.lock

# 3. What runs: one server for the interface, the API and indexing
FROM python:3.12-slim
ARG OCR_LANGS="eng"
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr $(for l in $OCR_LANGS; do echo "tesseract-ocr-$(echo $l | tr _ -)"; done) \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 10001 --create-home mindsearch \
 && mkdir -p /app/data/vectors /app/models /data/library \
 && chown -R mindsearch /app
COPY --from=packages /opt/venv /opt/venv
COPY backend/mindsearch /app/mindsearch
COPY --from=web /src/dist /app/static
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    OMP_THREAD_LIMIT=1 \
    ORT_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_TELEMETRY=1 DO_NOT_TRACK=1 \
    MINDSEARCH_MODE=docker MINDSEARCH_HOST=0.0.0.0 MINDSEARCH_PORT=80 \
    MINDSEARCH_DATA_DIR=/app/data MINDSEARCH_MODELS_DIR=/app/models \
    MINDSEARCH_STATIC_DIR=/app/static MINDSEARCH_LIBRARY_ROOTS=/data/library \
    MINDSEARCH_LOG_JSON=true
WORKDIR /app
USER mindsearch
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1/api/health', timeout=4)"]
CMD ["python", "-m", "mindsearch", "serve"]
