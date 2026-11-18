#!/bin/sh
set -eu

# SignCraft 一键镜像编译与启动脚本（兼容 sh / dash / bash）
# 用法：
#   sh start.sh               # 标准构建并后台启动（含 LibreOffice + 中文字体，端口 3000）
#   sh start.sh --cn          # 使用国内 npm 镜像源加速编译并启动
#   sh start.sh --no-office   # 精简镜像构建（跳过 LibreOffice，仅签署 PDF）
#   sh start.sh --port 8080   # 指定宿主机对外端口
#   sh start.sh restart       # 重启服务
#   sh start.sh stop          # 停止并移除容器（保留 ./data 数据）
#   sh start.sh logs          # 查看实时运行日志
#   sh start.sh status        # 查看运行状态与健康检查

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

ACTION="up"
APP_PORT="${APP_PORT:-3000}"
INSTALL_LIBREOFFICE="${INSTALL_LIBREOFFICE:-true}"
NPM_REGISTRY="${NPM_REGISTRY:-}"
IMAGE_NAME="signcraft:latest"
CONTAINER_NAME="signcraft"

while [ "$#" -gt 0 ]; do
  case "$1" in
    up|start|stop|restart|logs|status|build)
      ACTION="$1"
      shift
      ;;
    --no-office)
      INSTALL_LIBREOFFICE="false"
      shift
      ;;
    --cn)
      NPM_REGISTRY="https://registry.npmmirror.com"
      shift
      ;;
    --port)
      if [ "$#" -lt 2 ]; then
        echo "参数 --port 需要指定端口号"
        exit 1
      fi
      APP_PORT="$2"
      shift 2
      ;;
    -h|--help)
      sed -n '4,13p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "未知参数: $1"
      echo "使用 sh start.sh --help 查看帮助"
      exit 1
      ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "[错误] 未检测到 docker 命令，请先安装 Docker 后重试。"
  exit 1
fi

COMPOSE_MODE="none"
if docker compose version >/dev/null 2>&1; then
  COMPOSE_MODE="v2"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_MODE="v1"
fi

export APP_PORT INSTALL_LIBREOFFICE NPM_REGISTRY

mkdir -p "$SCRIPT_DIR/data/uploads/documents" "$SCRIPT_DIR/data/uploads/seals"

run_compose() {
  if [ "$COMPOSE_MODE" = "v2" ]; then
    docker compose "$@"
  elif [ "$COMPOSE_MODE" = "v1" ]; then
    docker-compose "$@"
  else
    return 1
  fi
}

wait_healthy() {
  port="$1"
  echo "⏳ 正在等待 SignCraft 服务就绪 (http://127.0.0.1:${port}/api/health)..."
  i=1
  while [ "$i" -le 40 ]; do
    if command -v curl >/dev/null 2>&1; then
      if curl -fsS "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
        echo ""
        echo "✅ SignCraft 启动成功！"
        echo "   • 访问地址: http://服务器IP:${port}"
        echo "   • 本机健康检查: curl http://127.0.0.1:${port}/api/health"
        echo "   • 数据持久化目录: ${SCRIPT_DIR}/data (含 signcraft.db 与 uploads/)"
        echo "   • 初始管理员账号: 黄微  |  初始密码: abc123 (登录后请及时修改)"
        return 0
      fi
    fi
    i=$((i + 1))
    sleep 1
  done
  echo "⚠️ 服务仍在启动或检查超时，请执行 sh start.sh logs 查看日志。"
  return 0
}

case "$ACTION" in
  stop)
    if [ "$COMPOSE_MODE" != "none" ]; then
      run_compose down
    else
      docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
    fi
    echo "✅ 服务已停止（./data 数据已保留）。"
    ;;
  restart)
    if [ "$COMPOSE_MODE" != "none" ]; then
      run_compose restart
    else
      docker restart "$CONTAINER_NAME"
    fi
    wait_healthy "$APP_PORT"
    ;;
  logs)
    if [ "$COMPOSE_MODE" != "none" ]; then
      run_compose logs -f --tail=120
    else
      docker logs -f --tail=120 "$CONTAINER_NAME"
    fi
    ;;
  status)
    if [ "$COMPOSE_MODE" != "none" ]; then
      run_compose ps
    else
      docker ps -a --filter "name=${CONTAINER_NAME}"
    fi
    if command -v curl >/dev/null 2>&1; then
      echo ""
      curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" || echo "健康检查暂未响应"
      echo ""
    fi
    ;;
  build)
    echo "🔨 正在编译 SignCraft 生产镜像 (INSTALL_LIBREOFFICE=${INSTALL_LIBREOFFICE})..."
    if [ "$COMPOSE_MODE" != "none" ]; then
      run_compose build
    else
      docker build \
        --build-arg "INSTALL_LIBREOFFICE=${INSTALL_LIBREOFFICE}" \
        --build-arg "NPM_REGISTRY=${NPM_REGISTRY}" \
        -t "$IMAGE_NAME" .
    fi
    echo "✅ 镜像编译完成: ${IMAGE_NAME}"
    ;;
  up|start)
    echo "🚀 正在编译镜像并启动 SignCraft (端口: ${APP_PORT}, LibreOffice: ${INSTALL_LIBREOFFICE})..."
    if [ "$COMPOSE_MODE" != "none" ]; then
      run_compose up -d --build
    else
      docker build \
        --build-arg "INSTALL_LIBREOFFICE=${INSTALL_LIBREOFFICE}" \
        --build-arg "NPM_REGISTRY=${NPM_REGISTRY}" \
        -t "$IMAGE_NAME" .
      docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
      docker run -d \
        --name "$CONTAINER_NAME" \
        --restart unless-stopped \
        -p "${APP_PORT}:3000" \
        -e NODE_ENV=production \
        -e PORT=3000 \
        -e SIGNCRAFT_DATA_DIR=/app/data \
        -v "${SCRIPT_DIR}/data:/app/data" \
        "$IMAGE_NAME"
    fi
    wait_healthy "$APP_PORT"
    ;;
esac
