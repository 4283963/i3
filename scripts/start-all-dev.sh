#!/bin/bash

cd "$(dirname "$0")/.."

echo "========================================="
echo "🚢  启动开发环境 - 全部服务"
echo "========================================="

cleanup() {
    echo ""
    echo "🛑 正在停止所有服务..."
    kill 0
    exit 0
}
trap cleanup SIGINT

echo "🏠  启动陆地服务 (端口 8080)..."
cd land
if [ ! -d "node_modules" ]; then
  npm install
fi
npm start &
LAND_PID=$!

cd ..

sleep 3

echo "🚢  启动船端服务 (端口 3000)..."
cd ship
if [ ! -d "node_modules" ]; then
  npm install
fi
npm start &
SHIP_PID=$!

cd ..

sleep 3

echo "🖥️  启动前端大屏 (端口 5173)..."
cd frontend
if [ ! -d "node_modules" ]; then
  npm install
fi
npm run dev &
FRONTEND_PID=$!

cd ..

echo ""
echo "========================================="
echo "✅ 所有服务已启动!"
echo "   陆地服务: http://localhost:8080"
echo "   船端服务: http://localhost:3000"
echo "   前端大屏: http://localhost:5173"
echo "========================================="
echo "按 Ctrl+C 停止所有服务"

wait
