#!/bin/bash

cd "$(dirname "$0")/../ship"

echo "========================================="
echo "🚢 启动船上采集服务..."
echo "========================================="

if [ ! -d "node_modules" ]; then
  echo "📦 安装依赖..."
  npm install
fi

npm start
