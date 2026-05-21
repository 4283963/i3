#!/bin/bash

cd "$(dirname "$0")/../land"

echo "========================================="
echo "🏠 启动陆地中心服务..."
echo "========================================="

if [ ! -d "node_modules" ]; then
  echo "📦 安装依赖..."
  npm install
fi

npm start
