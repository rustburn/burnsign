# SignCraft 电子签章系统 — 生产环境 Docker 镜像
# 包含：Node.js 22 LTS (内置 node:sqlite + 原生 TypeScript 运行) + 可选 LibreOffice 1:1 转 PDF 引擎 + 中文字体

FROM node:22-bookworm-slim

ARG INSTALL_LIBREOFFICE=true
ARG NPM_REGISTRY=""

WORKDIR /app

# 安装系统基础工具及可选 LibreOffice + 思源黑体中文字体（保证 Word/Excel 转 PDF 排版不乱码）
RUN apt-get update && apt-get install -y --no-install-recommends \
      curl \
      ca-certificates \
      fontconfig \
    && if [ "$INSTALL_LIBREOFFICE" = "true" ]; then \
      apt-get install -y --no-install-recommends \
        libreoffice-writer \
        libreoffice-calc \
        fonts-noto-cjk \
        fonts-wqy-zenhei \
      && fc-cache -fv; \
    fi \
    && rm -rf /var/lib/apt/lists/*

# 安装依赖并构建前端生产产物 (dist/)
COPY package.json bun.lock* package-lock.json* ./
RUN npm config set legacy-peer-deps true \
    && if [ -n "$NPM_REGISTRY" ]; then \
         npm install --registry="$NPM_REGISTRY" --legacy-peer-deps --no-audit --no-fund \
         || (echo "Mirror install failed, falling back to https://registry.npmjs.org ..." \
             && npm install --registry="https://registry.npmjs.org" --legacy-peer-deps --no-audit --no-fund); \
       else \
         npm install --legacy-peer-deps --no-audit --no-fund; \
       fi

COPY . .

RUN npm run build \
    && npm prune --omit=dev --legacy-peer-deps \
    && npm cache clean --force \
    && mkdir -p /app/data/uploads/documents /app/data/uploads/seals

ENV NODE_ENV=production
ENV PORT=3000
ENV SIGNCRAFT_DATA_DIR=/app/data

EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.ts"]
