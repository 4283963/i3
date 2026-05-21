#!/bin/bash

cd "$(dirname "$0")/../frontend"

echo "========================================="
echo "🖥️  启动前端大屏..."
echo "========================================="

if [ ! -d "node_modules" ]; then
  echo "📦 安装依赖..."
  npm install
fi

npm run dev
