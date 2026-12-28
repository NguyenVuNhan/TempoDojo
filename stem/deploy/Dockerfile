# Two images from one file: --target nas and --target worker.
FROM node:24-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web ./
RUN npm run build

FROM python:3.12-slim AS python
COPY --from=ghcr.io/astral-sh/uv:0.13.13 /uv /bin/uv
WORKDIR /app
# Compiling now makes every later start faster.
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_NO_CACHE=1
COPY pyproject.toml uv.lock README.md ./

FROM python AS nas-packages
RUN uv sync --frozen --no-dev --no-install-project

# One of the worker's packages has to be compiled. The compiler stays here.
FROM python AS compiled
RUN apt-get update && apt-get install -y --no-install-recommends gcc g++ libc6-dev
RUN uv export --frozen --no-dev --no-hashes --extra worker | grep '^diffq==' | cut -d ' ' -f 1 > diffq.txt \
    && pip wheel --no-deps --wheel-dir /wheels -r diffq.txt

FROM python:3.12-slim AS service
WORKDIR /app
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY server/stemapp/*.py stemapp/

FROM service AS nas
COPY --from=nas-packages /app/.venv .venv
COPY server/stemapp/nas stemapp/nas
COPY --from=web /web/dist web
ENV STEMAPP_DATA=/data STEMAPP_WEB=/app/web STEMAPP_HOST=0.0.0.0
USER 1026:100
EXPOSE 8420
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["python", "-c", "import urllib.request as r; r.urlopen('http://127.0.0.1:8420/internal/ready', timeout=4)"]
CMD ["python", "-m", "stemapp.nas"]

# The AI packages take several GB, so they are installed right here, in one step and only once,
# instead of being copied from another stage.
FROM python AS worker
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
RUN --mount=type=bind,from=compiled,source=/wheels,target=/wheels \
    export UV_NO_CACHE=0 UV_CACHE_DIR=/app/.cache UV_LINK_MODE=hardlink \
    && uv sync --frozen --no-dev --no-install-project --extra worker --no-install-package diffq \
    && uv pip install --no-deps /wheels/*.whl \
    && rm -rf .cache .venv/lib/python3.12/site-packages/torch/include .venv/lib/python3.12/site-packages/torch/test \
    && find .venv -name '*.a' -delete
RUN useradd --create-home worker && mkdir -p /work /models && chown worker /work /models
COPY server/stemapp/*.py stemapp/
COPY server/stemapp/worker stemapp/worker
COPY sections /app/sections
USER worker
ENV STEMAPP_WORK=/work STEMAPP_MODELS=/models
VOLUME ["/work", "/models"]
CMD ["python", "-m", "stemapp.worker"]
