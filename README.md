# 🚢 集装箱温控全栈监控系统

远洋货轮在公海上网络极度不稳定场景下的集装箱温控监控解决方案。

## 系统架构

```
┌─────────────────────────────────────────────────────────────┐
│                      货 轮 局 域 网                          │
│  ┌───────────┐    ┌───────────────┐    ┌─────────────────┐  │
│  │  采集服务  │────│  SQLite 本地  │────│  Vue3 监控大屏  │  │
│  │ Node.js   │    │    数据库     │    │   (船员舱)      │  │
│  └───────────┘    └───────┬───────┘    └─────────────────┘  │
│                            │                                 │
│                      ┌─────▼─────┐                           │
│                      │ 离线同步  │◄─── 网络状态检测 (Ping)  │
│                      │  模块     │                           │
│                      └─────┬─────┘                           │
└────────────────────────────┼─────────────────────────────────┘
                             │
                      卫星通信 (不稳定)
                             │
┌────────────────────────────┼─────────────────────────────────┐
│                       陆 地 中 心                           │
│                      ┌─────▼─────┐                           │
│                      │ 分片接收  │                           │
│                      │ 解压合并  │                           │
│                      └─────┬─────┘                           │
│                            │                                 │
│                      ┌─────▼─────┐                           │
│                      │  中心数据库 │                           │
│                      └───────────┘                           │
└─────────────────────────────────────────────────────────────┘
```

## 核心特性

- ✅ **本地数据采集**: 每分钟采集冷藏箱温度、湿度、压缩机电流
- ✅ **离线优先**: 网络中断时数据在本地 SQLite 持久化存储
- ✅ **智能同步**: 卫星信号恢复后自动触发断网续传
- ✅ **断点续传**: 数据分片上传，支持网络抖动下的可靠传输
- ✅ **压缩传输**: GZIP 压缩减少带宽占用
- ✅ **实时监控**: Vue3 大屏实时展示所有集装箱状态
- ✅ **异常告警**: 超阈值参数高亮闪烁报警

## 目录结构

```
I3/
├── ship/                    # 船上端服务
│   ├── src/
│   │   ├── server.js        # 主服务 (HTTP + WebSocket)
│   │   ├── collector.js     # 数据采集器
│   │   ├── database.js      # SQLite 操作封装
│   │   ├── network.js       # 网络状态监测
│   │   ├── sync.js          # 离线同步核心模块
│   │   └── config.js        # 配置文件
│   ├── data/                # SQLite 数据存储
│   └── package.json
├── land/                    # 陆地中心服务
│   ├── src/
│   │   ├── server.js        # 接收服务
│   │   ├── database.js      # 中心数据库操作
│   │   └── config.js        # 配置文件
│   ├── data/
│   │   └── temp/            # 分片临时存储
│   └── package.json
├── frontend/                # Vue3 前端大屏
│   ├── src/
│   │   ├── App.vue          # 主界面
│   │   └── main.js
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
└── scripts/                 # 启动脚本
    ├── start-ship.sh
    ├── start-land.sh
    └── start-frontend.sh
```

## 快速开始

### 环境要求
- Node.js >= 16
- npm >= 8

### 1. 启动陆地中心服务

```bash
./scripts/start-land.sh
```

陆地服务默认运行在 `http://localhost:8080`

### 2. 配置船上服务

修改 `ship/src/config.js` 中的陆地服务器地址：

```javascript
network: {
  pingUrl: 'https://your-land-server.com/ping',
  // ...
},
sync: {
  landServerUrl: 'https://your-land-server.com',
  // ...
}
```

### 3. 启动船上采集服务

```bash
./scripts/start-ship.sh
```

船端服务默认运行在 `http://localhost:3000`

### 4. 启动前端大屏

```bash
./scripts/start-frontend.sh
```

前端访问地址: `http://localhost:5173`

## 离线同步机制详解

### 1. 网络检测

`NetworkMonitor` 每 10 秒 ping 一次陆地服务器：
- 连续 2 次成功 → 判定为在线
- 连续 3 次失败 → 判定为离线

### 2. 数据打包

当检测到网络恢复时，`SyncManager` 自动执行：
1. 从 SQLite 读取未同步数据（按时间排序）
2. 每 1000 条记录为一个批次
3. JSON 序列化后 GZIP 压缩（压缩率约 80%）
4. 按 1MB 切片，生成 MD5 校验和

### 3. 分片上传

每个分片独立上传，格式：
```json
{
  "shipId": "SHIP-XXX",
  "batchId": "SHIP-XXX-1234567890-abcdef",
  "chunkIndex": 0,
  "totalChunks": 5,
  "checksum": "md5-hash",
  "data": "base64-encoded-chunk"
}
```

### 4. 服务端合并

陆地服务端：
1. 接收分片并写入临时目录
2. 校验分片完整性
3. 所有分片接收完成后合并解压
4. 批量写入中心数据库（去重）
5. 清理临时文件

### 5. 失败重试

- 单批次最多重试 5 次
- 重试间隔 30 秒指数退避
- 超过最大重试标记为失败，等待下次网络恢复时重试

## API 接口

### 船端服务 (localhost:3000)

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查 |
| GET | `/api/containers` | 获取所有集装箱状态 |
| GET | `/api/containers/:id/telemetry` | 获取历史数据 |
| GET | `/api/sync/status` | 同步状态 |
| GET | `/api/network/status` | 网络状态 |
| POST | `/api/sync/trigger` | 手动触发同步 |

### 陆地服务 (localhost:8080)

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/ping` | 网络探测接口 |
| GET | `/api/health` | 健康检查 |
| POST | `/api/upload-chunk` | 上传数据分片 |
| POST | `/api/complete-batch` | 完成批次上传 |
| GET | `/api/ships` | 船舶列表 |
| GET | `/api/batches/stats` | 同步统计 |

## 配置说明

### 船端配置 (ship/src/config.js)

```javascript
{
  collectorInterval: 60000,      // 采集间隔 (毫秒)
  network: {
    pingUrl: '...',              // 探测地址
    pingTimeout: 5000,           // 超时时间
    checkInterval: 10000,        // 检测间隔
    retryDelay: 30000            // 重试延迟
  },
  sync: {
    chunkSize: 1048576,          // 分片大小 (1MB)
    batchSize: 1000,             // 每批记录数
    maxRetries: 5                // 最大重试次数
  },
  thresholds: {                  // 告警阈值
    tempMin: -25,
    tempMax: 5,
    humidityMin: 30,
    humidityMax: 70,
    currentMax: 15
  }
}
```

## 生产环境部署

### 船端 (工业级嵌入式设备)

```bash
# 使用 PM2 守护进程
npm install -g pm2
pm2 start ship/src/server.js --name container-monitor
pm2 startup
pm2 save
```

### 陆地端 (云服务器)

```bash
# 使用 Docker 部署
docker build -t container-land-server .
docker run -d -p 8080:8080 -v /data:/app/data container-land-server
```

### Nginx 反向代理配置

```nginx
location / {
    proxy_pass http://localhost:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    client_max_body_size 50M;
}
```

## 数据存储容量估算

假设 6 个冷藏箱，每分钟采集一次：

- 每条记录: ~50 bytes
- 每天: 6 × 60 × 24 × 50 = 432,000 bytes ≈ 0.4 MB/天
- 每月: ~12 MB
- 每年: ~144 MB

SQLite 数据库可以轻松存储数年的数据。

## 扩展建议

1. **数据安全**: 启用 SQLite 加密 (SQLCipher)
2. **多船支持**: 陆地端按船舶分库或分表
3. **告警通知**: 集成短信/邮件/钉钉告警
4. **数据分析**: 添加机器学习模型预测设备故障
5. **OTA 升级**: 支持船端软件远程更新

## License

MIT
