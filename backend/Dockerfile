# KEYASR — build context 是 repo root（見 docker-compose.yml）
# 第一階段：打包前端 SPA；node_modules 不從主機複製（.dockerignore 排除），一律 npm ci
FROM node:22-alpine AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# 第二階段：後端映像，同時提供打包後的 SPA
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PATH="/app/.venv/bin:/root/.local/bin:$PATH"

# ffmpeg（含 libmp3lame 與 ffprobe）：worker 解碼／編碼片段，POST /jobs/{id}/complete 用 ffprobe 取 duration_ms
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/

WORKDIR /app

# 先只複製相依定義，讓 layer cache 在原始碼變動時仍然有效
COPY pyproject.toml uv.lock README.md ./
COPY backend/keyasr/__init__.py backend/keyasr/__init__.py
RUN uv sync --frozen --no-dev

COPY backend/ backend/
COPY scripts/ scripts/

# 後端直接提供 SPA（FRONTEND_DIST_DIR 預設 ./frontend/dist，REPO_ROOT 在映像內為 /app）
COPY --from=web /app/frontend/dist /app/frontend/dist

# VAD 與聲紋模型（約 30 MB）烘進映像，容器啟動不必連外抓；sha256 不符會讓建置失敗
RUN MODELS_DIR=/app/models uv run --no-sync python scripts/fetch_models.py

EXPOSE 8000

CMD ["uv", "run", "--no-sync", "uvicorn", "keyasr.main:app", "--host", "0.0.0.0", "--port", "8000"]
