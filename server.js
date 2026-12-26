import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 7055;

// 中间件
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// 静态文件服务
app.use('/temp', express.static(path.join(__dirname, 'temp')));
app.use('/fonts', express.static(path.join(__dirname, 'fonts')));
// 添加字体文件的直接访问
app.use('/MapleMonoNL-Regular.ttf', express.static(path.join(__dirname, 'MapleMonoNL-Regular.ttf')));
app.use('/Cinese.ttf', express.static(path.join(__dirname, 'Cinese.ttf')));

// 确保必要的目录存在
const ensureDirectories = () => {
  const dirs = ['database', 'temp', 'fonts'];
  dirs.forEach(dir => {
    const dirPath = path.join(__dirname, dir);
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
  });
};

ensureDirectories();

// 数据库会在导入路由时自动初始化
// （database.js 使用 top-level await）

// 导入路由
import logsRouter from './server/routes/logs.js';
import qslRouter from './server/routes/qsl.js';
import addressRouter from './server/routes/address.js';
import printRouter from './server/routes/print.js';
import configRouter from './server/routes/config.js';
import statsRouter from './server/routes/stats.js';
import updateRouter from './server/routes/update.js';
import syncRouter from './server/routes/sync.js';
import backupRouter from './server/routes/backup.js';
import { startLanDiscovery } from './server/services/lanDiscovery.js';

// 注册路由
app.use('/api/logs', logsRouter);
app.use('/api/qsl', qslRouter);
app.use('/api/address', addressRouter);
app.use('/api/print', printRouter);
app.use('/api/config', configRouter);
app.use('/api/stats', statsRouter);
app.use('/api/update', updateRouter);
app.use('/api/sync', syncRouter);
app.use('/api/backup', backupRouter);

// 心跳与健康检查。/api/heartbeat 是移动端当前使用的标准接口；
// /api/health 保留为兼容入口，供旧版网页、移动端及监控程序继续使用。
const healthCheckHandler = (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    service: 'qsl-card-manager-api',
    timestamp: new Date().toISOString(),
  });
};

app.get('/api/heartbeat', healthCheckHandler);
app.get('/api/health', healthCheckHandler);

// 生产环境：提供静态文件
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, 'dist')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'dist', 'index.html'));
  });
}

// 错误处理
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
});

// 启动 HTTP 服务：优先使用 IPv6 通配地址并明确启用双栈，
// 使 localhost 解析为 ::1 或 127.0.0.1 时都能访问同一个服务。
// 在系统未启用 IPv6 的环境中，自动回退到 IPv4 通配地址。
const listenPort = Number(PORT);
let ipv4FallbackStarted = false;

function onServerStarted(server) {
  const address = server.address();
  const boundHost = typeof address === 'object' && address
    ? (address.family === 'IPv6' ? `[${address.address}]` : address.address)
    : 'unknown';

  startLanDiscovery({
    httpPort: listenPort,
    discoveryPort: Number(process.env.QSL_DISCOVERY_PORT || 7056),
  });
  console.log(`🚀 Server listening on ${boundHost}:${listenPort}`);
  console.log(`📊 API available at http://localhost:${listenPort}/api`);
  console.log(`🌐 Environment: ${process.env.NODE_ENV || 'development'}`);
}

function startHttpServer(host, ipv6Only) {
  const listenOptions = { port: listenPort, host };
  if (ipv6Only !== undefined) listenOptions.ipv6Only = ipv6Only;

  const server = app.listen(listenOptions, () => onServerStarted(server));
  server.on('error', error => {
    const ipv6Unavailable = host === '::'
      && ['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EINVAL', 'EPROTONOSUPPORT', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code);

    if (ipv6Unavailable && !ipv4FallbackStarted) {
      ipv4FallbackStarted = true;
      console.warn(`IPv6 listen unavailable (${error.code}); falling back to IPv4 0.0.0.0`);
      startHttpServer('0.0.0.0');
      return;
    }

    console.error(`HTTP server failed to listen on ${host}:${listenPort}:`, error);
    process.exitCode = 1;
  });
}

startHttpServer('::', false);

export default app;
