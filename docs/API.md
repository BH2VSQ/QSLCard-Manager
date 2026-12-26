# QSL Manager API 文档

## 📡 API 概览

QSL Manager 提供完整的 RESTful API，支持所有核心功能的程序化访问。

**Base URL**: `http://localhost:7055/api`

## 🔐 认证

当前版本不需要认证，所有 API 端点都是公开的。生产环境建议添加适当的认证机制。

## 📋 通用响应格式

### 成功响应

```json
{
  "success": true,
  "data": {
    // 响应数据
  },
  "message": "操作成功" // 可选
}
```

### 错误响应

```json
{
  "success": false,
  "error": "错误信息",
  "code": "ERROR_CODE" // 可选
}
```

## 🗂 API 端点

### 1. 系统状态 (System)

#### 健康检查

```http
GET /api/heartbeat
GET /api/health (legacy alias; same response)
```

**响应**:

```json
{
  "status": "ok",
  "timestamp": "2026-03-10T14:46:49.156Z"
}
```

#### 仪表板统计

```http
GET /api/stats/dashboard
```

**响应**:

```json
{
  "success": true,
  "data": {
    "total_logs": 150,
    "sent_cards": 45,
    "received_cards": 32,
    "pending_out": 8,
    "pending_in": 5,
    "out_stock": 37,
    "in_stock": 27
  }
}
```

#### 最近活动

```http
GET /api/stats/recent-activity?limit=10
```

**参数**:

- `limit` (可选): 返回记录数量，默认 10

### 2. 日志管理 (Logs)

#### 获取日志列表

```http
GET /api/logs?page=1&limit=50&my_callsign=&station_callsign=&mode=&band=&qsl_id=
```

**参数**:

- `page`: 页码，默认 1
- `limit`: 每页记录数，默认 50
- `my_callsign`: 我方呼号过滤
- `station_callsign`: 对方呼号过滤
- `mode`: 模式过滤
- `band`: 波段过滤
- `qsl_id`: QSL ID 过滤

**响应**:

```json
{
  "success": true,
  "data": {
    "logs": [
      {
        "id": 1,
        "my_callsign": "BH2VSQ",
        "station_callsign": "BA1PK",
        "qso_date": "20220321",
        "time_on": "1230",
        "freq": 14.205,
        "band": "20M",
        "mode": "SSB",
        "rst_sent": "59",
        "rst_rcvd": "59",
        "qsl_sent": "Y",
        "qsl_rcvd": "N",
        "comment": "Nice QSO"
      }
    ],
    "total": 150
  },
  "pagination": {
    "page": 1,
    "limit": 50,
    "total": 150,
    "pages": 3
  }
}
```

#### 获取单条日志

```http
GET /api/logs/:id
```

#### 创建日志

```http
POST /api/logs
Content-Type: application/json

{
  "my_callsign": "BH2VSQ",
  "station_callsign": "BA1PK",
  "qso_date": "20220321",
  "time_on": "1230",
  "freq": 14.205,
  "band": "20M",
  "mode": "SSB",
  "rst_sent": "59",
  "rst_rcvd": "59",
  "my_gridsquare": "PM01",
  "comment": "Nice QSO"
}
```

> 说明：`my_gridsquare`（我方网格，MY_GRIDSQUARE）为可选的网格坐标字段，服务端会自动将六位网格归一化为四位（如 `PM01aa` → `PM01`）。

#### 更新日志

```http
PUT /api/logs/:id
Content-Type: application/json

{
  "comment": "Updated comment"
}
```

#### 删除日志

```http
DELETE /api/logs/:id
```

#### ADIF 导入

```http
POST /api/logs/import
Content-Type: multipart/form-data

file: [ADIF文件]
```

**功能特性**:

- 支持完整的ADIF 3.1.0字段导入
- 智能重复检测和数据合并
- 自动处理信号报告、备注等缺失信息

**响应**:

```json
{
  "success": true,
  "data": {
    "imported_count": 10,    // 新导入记录数
    "merged_count": 3,       // 合并记录数
    "duplicate_count": 2,    // 重复跳过记录数
    "error_count": 0,        // 错误记录数
    "total_count": 15        // 总处理记录数
  },
  "message": "成功导入 10 条新记录，合并 3 条记录，跳过 2 条重复记录"
}
```

**智能合并规则**:

- 相同呼号、日期、时间(±5分钟)的记录会被检测为重复
- 如果新记录包含现有记录缺失的信息(如信号报告、备注)，会自动合并
- 备注和笔记字段采用追加模式，用" | "分隔符连接

#### ADIF 导出

```http
GET /api/logs/export/adif?my_callsign=&station_callsign=&mode=&band=
```

### 3. QSL 卡片管理 (QSL Cards)

#### 生成 QSL 卡片

```http
POST /api/qsl/generate
Content-Type: application/json

{
  "log_ids": [1, 2, 3],
  "direction": "TC", // TC 或 RC
  "mode": "multi", // single 或 multi
  "qsl_message": "PSE" // 可选，仅发卡(TC)使用：PSE -> "PSE QSL"，TNX -> "QSL TNX"
}
```

**响应**:

```json
{
  "success": true,
  "data": [
    {
      "qsl_id": "24000001TC001",
      "log_ids": [1]
    }
  ],
  "print_queue_items": [
    {
      "id": 1,
      "type": "qsl_label",
      "qsl_id": "24000001TC001",
      "layout": 1,
      "status": "ready"
    }
  ]
}
```

#### 搜索 QSL 卡片

```http
GET /api/qsl/search?prefix=24000001&status=pending,in_stock,out_stock
```

**参数**:

- `prefix`: QSL ID 前缀
- `status`: 状态过滤，逗号分隔

#### 扫码出入库

```http
POST /api/qsl/scan
Content-Type: application/json

{
  "qsl_id": "24000001TC001"
}
```

**响应**:

```json
{
  "success": true,
  "message": "Card 已出库 (Date: 20220321)",
  "data": {
    "qsl_id": "24000001TC001",
    "direction": "TC",
    "status": "out_stock",
    "date": "20220321",
    "updated_logs": 1,
    "callsign": "BA1PK",
    "station_callsign": "BH2VSQ",
    "log_count": 1
  }
}
```

#### 获取 QSL 卡片详情

```http
GET /api/qsl/:qsl_id
```

#### 回收 QSL 卡号

```http
DELETE /api/qsl/:qsl_id/log/:log_id
```

### 4. 打印管理 (Print)

#### 获取打印队列

```http
GET /api/print/queue
```

**响应**:

```json
{
  "success": true,
  "data": [
    {
      "id": 1,
      "type": "qsl_label",
      "qsl_id": "24000001TC001",
      "layout": 1,
      "logs": [
        {
          "id": 1,
          "station_callsign": "BA1PK",
          "qso_date": "20220321"
        }
      ],
      "status": "ready",
      "created_at": "2022-03-21T12:30:00.000Z"
    }
  ]
}
```

#### 添加到打印队列

```http
POST /api/print/queue
Content-Type: application/json

// QSL 标签
{
  "type": "qsl_label",
  "qsl_id": "24000001TC001",
  "layout": 1,
  "log_ids": [1],
  "qsl_message": "PSE"
}

// 地址标签
{
  "type": "address_label",
  "sender": {
    "name": "张三",
    "address": "北京市朝阳区",
    "zip": "100000",
    "phone": "13800138000"
  }
}
```

> 说明：`qsl_message` 仅对发卡(TC)标签（layout 1）生效，`PSE` 显示「PSE QSL」，`TNX` 显示「QSL TNX」；收卡(RC)标签无需该字段。

#### 生成打印 HTML

```http
GET /api/print/html/:queue_id
```

#### 批量打印 HTML

```http
POST /api/print/html/batch
Content-Type: application/json

{
  "queue_ids": [1, 2, 3]
}
```

#### 从队列移除

```http
DELETE /api/print/queue/:id
```

#### 清空队列

```http
DELETE /api/print/queue
```

### 5. 地址簿管理 (Address Book)

#### 获取地址列表

```http
GET /api/address?search=&page=1&limit=50
```

**参数**:

- `search`: 搜索关键词（呼号或姓名）
- `page`: 页码
- `limit`: 每页记录数

#### 获取单个地址

```http
GET /api/address/:callsign
```

#### 创建地址

```http
POST /api/address
Content-Type: application/json

{
  "callsign": "BA1PK",
  "name": "张三",
  "phone": "13800138000",
  "address": "北京市朝阳区某某街道",
  "postal_code": "100000",
  "country": "中国"
}
```

#### 更新地址

```http
PUT /api/address/:callsign
Content-Type: application/json

{
  "name": "李四",
  "phone": "13900139000"
}
```

#### 删除地址

```http
DELETE /api/address/:callsign
```

#### 获取默认发信人

```http
GET /api/address/sender/default
```

#### 设置默认发信人

```http
POST /api/address/sender/default
Content-Type: application/json

{
  "name": "BH2VSQ",
  "phone": "13800138000",
  "address": "上海市浦东新区",
  "postal_code": "200000",
  "country": "中国"
}
```

### 6. 配置管理 (Config)

#### 获取配置

```http
GET /api/config
```

#### 更新配置

```http
PUT /api/config
Content-Type: application/json

{
  "default_my_callsign": "BH2VSQ",
  "default_rst_sent": "59",
  "default_rst_rcvd": "59",
  "update_repo": "https://github.com/BH2VSQ/QSLCard-Manager"
}
```

> 说明：`update_repo` 为自动更新所用的 GitHub 仓库地址，默认 `https://github.com/BH2VSQ/QSLCard-Manager`。

#### 获取呼号列表

```http
GET /api/config/callsigns
```

### 7. 自动更新 (Update)

#### 检查更新

```http
GET /api/update/check
```

**响应**:

```json
{
  "success": true,
  "data": {
    "repo_url": "https://github.com/BH2VSQ/QSLCard-Manager",
    "current_version": "2.1.0",
    "latest_version": "2.1.0",
    "tag_name": "v2.1.0",
    "name": "v2.1.0",
    "release_notes": "更新内容...",
    "published_at": "2026-10-04T00:00:00Z",
    "html_url": "https://github.com/.../releases/tag/v2.0.1",
    "has_update": true
  }
}
```

> 说明：通过 GitHub Releases API 查询最新 release，与当前 `package.json` 版本比较（兼容 `v` 前缀）。无 release 时 `latest_version` 为 `null`，`has_update` 为 `false`，并在 `error` 字段说明原因。

#### 执行更新

```http
POST /api/update/apply
```

**行为**：依次执行 `git pull --ff-only` 与 `npm install`，成功后延迟重启服务（PM2 环境下 `pm2 restart qsl-manager`，否则 `process.exit(0)`）。

**响应**:

```json
{
  "success": true,
  "message": "更新完成，服务即将重启...",
  "steps": [
    { "step": "git pull", "ok": true, "output": "..." },
    { "step": "npm install", "ok": true, "output": "..." }
  ]
}
```

失败时返回：

```json
{
  "success": false,
  "error": "git pull 失败，请确认本地仓库没有未提交改动、与远程未分叉，或检查网络",
  "output": "..."
}
```

## 🔧 错误代码

| 代码  | 说明          |
| --- | ----------- |
| 400 | 请求参数错误      |
| 404 | 资源不存在       |
| 409 | 数据冲突（如重复记录） |
| 500 | 服务器内部错误     |

## 📝 使用示例

### JavaScript/Axios

```javascript
import axios from 'axios';

const api = axios.create({
  baseURL: 'http://localhost:7055/api',
  timeout: 10000
});

// 获取日志列表
const logs = await api.get('/logs?page=1&limit=10');

// 创建新日志
const newLog = await api.post('/logs', {
  my_callsign: 'BH2VSQ',
  station_callsign: 'BA1PK',
  qso_date: '20220321',
  time_on: '1230',
  freq: 14.205,
  mode: 'SSB'
});

// 生成 QSL 卡片
const qslCard = await api.post('/qsl/generate', {
  log_ids: [1],
  direction: 'TC',
  mode: 'single'
});
```

### Python/Requests

```python
import requests

base_url = 'http://localhost:7055/api'

# 获取日志列表
response = requests.get(f'{base_url}/logs?page=1&limit=10')
logs = response.json()

# 创建新日志
log_data = {
    'my_callsign': 'BH2VSQ',
    'station_callsign': 'BA1PK',
    'qso_date': '20220321',
    'time_on': '1230',
    'freq': 14.205,
    'mode': 'SSB'
}
response = requests.post(f'{base_url}/logs', json=log_data)
```

### cURL

```bash
# 获取健康状态
curl http://localhost:7055/api/health

# 获取日志列表
curl "http://localhost:7055/api/logs?page=1&limit=10"

# 创建新日志
curl -X POST http://localhost:7055/api/logs \
  -H "Content-Type: application/json" \
  -d '{
    "my_callsign": "BH2VSQ",
    "station_callsign": "BA1PK",
    "qso_date": "20220321",
    "time_on": "1230",
    "freq": 14.205,
    "mode": "SSB"
  }'
```

## 🔄 版本控制

API 版本通过 URL 路径管理：

- 当前版本: `/api/` (v1)
- 未来版本: `/api/v2/`

## 📊 限流

生产环境建议配置适当的限流策略：

- 每个 IP 每分钟最多 100 请求
- 文件上传限制 10MB
- 批量操作限制 1000 条记录

---

**注意**: API 文档会随着功能更新而变化，请关注版本更新说明。

## Mobile offline sync

`POST /api/sync` exchanges mobile mutations, incremental server changes, and queued print jobs. The request accepts `device_id`, `bootstrap`, independent `cursors.main` and `cursors.address` values, `changes[]`, and `print_jobs[]`. Each mutation includes a stable `change_id`, `entity`, `operation`, and JSON `payload`. Each print job includes a stable `client_job_id` and a print-queue payload.

A first request uses `bootstrap: true` and receives a complete snapshot of QSO logs, QSL cards, card/log relationships, callsigns, addresses, the default sender, serial counters, and the persistent print queue. The snapshot includes `snapshot_meta.complete`, schema `version`, and exact per-entity `record_counts`; clients must validate these counts before marking the local cache initialized. Later requests pull coalesced changes from SQLite change journals. Each response also includes `has_more.main` and `has_more.address`; clients should continue requesting pages until both are false. Mobile changes are acknowledged only after successful application. Duplicate mutation IDs and print-job IDs are safely acknowledged without applying them twice.

Supported synced entities are `logs`, `qsl_cards`, `qsl_log_link`, `callsigns`, `addresses`, `sender_default`, and `scan` (offline QSL stock scans). Offline edits include their local base snapshot when available. The server performs a three-way field merge: fields untouched by the phone retain the current server value; one-sided changes are retained; concurrent changes to the same field use the newer `updated_at` timestamp. Deletes use `deleted_at` conflict checks. The endpoint is designed for the mobile client's local SQLite queue and does not replace the existing REST routes used by the web UI.

The first bootstrap reconciles the full snapshot in a single local SQLite transaction, removes stale cached rows that no longer exist on the server, and preserves rows protected by pending offline edits. The client validates every required entity and the server-advertised record counts before setting its bootstrap schema marker. An app upgraded from an older partial-cache version performs one fresh full bootstrap. Incremental cursors are independent for the main and address databases. Change-journal timestamps are returned as UTC ISO-8601 strings. Print tasks are stored in the server database and deduplicated by `client_job_id`; the phone marks a task as synchronized only after receiving its acknowledgement.


## 跨平台数据库 `.pack` 备份接口

网页端和手机端共享 `qsl-manager-pack` v2 格式，schema 为 `qsl-manager-portable-database`。`.pack` 是平台无关的逻辑数据容器，不直接复制平台专属 SQLite 文件。双方都可导出和导入同一格式的备份。

共享实体为 `logs`、`qsl_cards`、`qsl_log_link`、`callsigns`、`addresses`、`sender_default`、`qsl_serial_counter` 和 `print_queue`。每个实体由 `base64-json` 数据段表示，并带有 `byte_length`、`record_count`、`sha256`。手机来源的包还包含可选 `mobile_state.pending_changes` 与 `mobile_state.sync_meta`。

### 导出服务端完整快照

`GET /api/backup/export`

返回 `.pack` v2，来源平台为 `web`，`scope` 为 `complete`。包含全部共享业务实体和服务端当前打印队列。服务端本地的同步事件游标、已处理 change ID 等运行状态不作为跨平台数据迁移对象；导入过程中由目标服务端自己的同步机制继续维护。

### 导入备份

`POST /api/backup/import`

使用 `multipart/form-data` 上传字段 `file`，文件扩展名必须为 `.pack`。

- 导入 `source.platform=web, scope=complete` 的服务端包：校验通过后完整替换服务端业务数据、地址簿和打印队列。
- 导入 `source.platform=mobile, scope=cache` 的手机包：将手机缓存数据合并到服务端，按 `updated_at` 和待同步修改的 `base_payload` 执行字段级冲突处理，并应用离线删除；不会删除手机没有缓存的服务端记录。只将手机端尚未确认的打印任务推入服务端队列，并以 `client_job_id` 去重。

导入时会检查格式版本、实体结构、Base64、字节长度、记录数和 SHA-256。默认上传上限为 256 MiB，可通过 `QSL_PACK_MAX_BYTES` 调整。旧版 v1 网页服务端 `.pack` 仍支持在网页端导入；v1 是平台专属 SQLite 备份，不能跨平台导入。
## 局域网发现协议

服务端监听 UDP `7056`，接收 UTF-8 消息 `QSL_MANAGER_DISCOVER_V1`，响应 JSON 字段 `service`、`protocol`、`name`、`host`、`port` 和 `api_url`。该发现服务只提供实例地址信息，不暴露数据库内容。局域网广播要求手机与服务端位于可互通的广播域。Docker bridge 对广播的转发取决于宿主机网络配置，建议优先使用 host 网络；若 bridge 容器已能收到请求但无法推断宿主机 LAN 地址，可设置 `QSL_DISCOVERY_HOST` 为手机可访问的 IPv4 地址。发现端口可由 `QSL_DISCOVERY_PORT` 配置，默认 UDP `7056`；API 端口以服务端实际 `PORT` 为准，二者均需放行。
