# API 与权限

REST 路径在 `/api` 下。请求和响应使用 JSON，应用时间戳为 Unix 毫秒。写入通常返回对象或 `{"ok": true}`。错误响应含 `error` 代码及可选的 `field`。校验错误一般返回 400，未登录返回 401，权限不足返回 403，找不到记录返回 404，状态冲突返回 409，限流返回 429。请求体最多 2 MiB。

## 认证

浏览器登录后使用七天的 HttpOnly、SameSite=Strict Cookie。启用 HTTPS 的 `PULSE_ORIGIN` 会加上 Secure。已认证的 Cookie 写操作还要带 `X-Pulse-Request: 1`，并通过来源校验。API 客户端从「设置 → API 令牌」获取一次性显示的令牌，使用 `Authorization: Bearer <token>`。请通过环境或凭据管理器注入，不要硬编码。

```bash
curl --fail -H "Authorization: Bearer $PULSE_TOKEN" http://127.0.0.1:3001/api/monitors
```

| 身份     | 能力                                                                         |
| -------- | ---------------------------------------------------------------------------- |
| 未登录   | 首次初始化、登录、公开状态页、持密钥的心跳上报与健康检查                     |
| viewer   | 查看监控、统计、故障、规则和投递摘要，管理自己的登录与令牌                   |
| operator | 另可管理监控、故障、规则、策略及状态页                                       |
| admin    | 另可管理用户、审核清单内插件、渠道、模板、备份，查看审计、测试发送和人工重发 |

Token 的权限是所属用户角色与勾选范围的交集。可选范围有 `read`、`monitors:write`、`incidents:write`、`alerts:write`、`status:write`，期限 1 至 365 天。管理员入口与个人账户操作仅允许浏览器会话。撤销令牌立即生效，修改密码会使旧会话和 Token 失效。登录和改密默认每个直连 IP 一分钟 8 次，成功后重置。

## 路由索引

下表省略 `/api` 前缀。路径参数使用 `:id` 表示。创建或更新业务对象的字段可在 [共享类型](../packages/types/src) 中查阅完整校验范围。

| 方法和路径                                                   | 说明                                                                               |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| GET /session                                                 | 是否待初始化、是否需初始化代码、当前账户摘要                                       |
| POST /setup、POST /login                                     | username、password，首次设置可附加 code                                            |
| POST /logout、PUT /password                                  | 登出或使用 current、password 修改密码                                              |
| GET /users、POST /users、DELETE /users/:id                   | 管理用户，创建时附加 role                                                          |
| GET /tokens、POST /tokens、DELETE /tokens/:id                | 自己的令牌，创建时使用 name、scopes 和 days                                        |
| GET /audit、GET /system                                      | 最近审计记录、进程和插件运行情况                                                   |
| GET /providers                                               | 当前注册的监控与通知类型、配置字段、渠道能力                                       |
| GET /plugins、PUT /plugins/:id                               | 可信插件清单、配置、启停和重载                                                     |
| GET /extensions、GET /extensions/:path                       | 当前用户可见的受控扩展导航和声明式页面                                             |
| GET /overview?range=24h、GET /history/:id?range=7d           | 汇总与分桶历史，可选 24h、7d、30d、90d                                             |
| GET /monitors、POST /monitors                                | 列表及创建，Token 写入要求 authorized 为 true                                      |
| GET /monitors/:id、PUT /monitors/:id                         | 查看和完整更新，不能变更监控类型                                                   |
| GET /monitors/:id/results?limit=150                          | 原始采样，最新优先，最多 2,000 条                                                  |
| POST /monitors/bulk                                          | ids 数组和 action，支持 pause、resume、check、delete、maintenance、end-maintenance |
| POST /monitors/:id/push-key                                  | 轮换上报密钥，并使旧密钥立即失效                                                   |
| POST /push/:key                                              | 心跳上报，无须 Cookie，密钥视为凭据                                                |
| GET /events、GET /incidents                                  | 监控事件与故障记录，可用 monitorId 过滤                                            |
| GET /incidents/counts                                        | 按状态统计符合当前服务、名称、等级和时间条件的全部故障                             |
| POST /incidents/:id/notes                                    | 追加内部备注，需要 incidents:write 权限                                            |
| GET /incidents/:id                                           | 故障详情和时间线                                                                   |
| POST /incidents/:id/acknowledge、POST /incidents/:id/resolve | 确认、解决                                                                         |
| GET /rules、GET /policies                                    | 告警规则与通知策略                                                                 |
| GET /channels、GET /templates                                | 渠道和模板，敏感字段不会原样返回                                                   |
| GET /status-pages                                            | 需要状态页写权限，包含草稿                                                         |
| POST /channels/:id/test、POST /templates/preview             | 测试投递或使用 template、variables 预览                                            |
| GET /deliveries                                              | 分页查询，支持渠道、故障、监控、类型及投递状态筛选                                 |
| GET /deliveries/:id                                          | 单次投递详情，包含上游投递 parentId                                                |
| POST /deliveries/:id/resend                                  | 对终态记录发起一次新的人工投递                                                     |
| GET /public/status/:slug                                     | 公开页的最小数据集，草稿返回 404                                                   |
| POST /backup/export、POST /backup/restore                    | 加密导出和空实例恢复，见[备份文档](backup.md)                                      |

`rules`、`policies`、`channels`、`templates` 和 `status-pages` 使用 POST 集合路径创建，PUT 或 DELETE 带 ID 的资源路径更新或删除。测试渠道和重发返回队列记录 ID，实际送达状态从投递记录读取。配置表单更新时默认保留未重填的敏感值，清空可选密钥使用 `clearSecrets` 数组，更换地址需重新提供或清除关联凭据。

## 渠道网络设置

管理员可在 `POST /channels` 和 `PUT /channels/:id` 的请求体中传入独立于 `config` 的 `network` 对象。例如，仅开启该渠道的 Fake-IP 时使用 `"network": {"allowFakeIp": true}`。支持布尔字段 `allowPrivate`、`allowFakeIp`、`allowReserved` 和可选的 `proxyUrl`、`caPem` 字符串。控制台的「允许所有保留地址」同时读写这三个布尔值，旧客户端仍可分别提交。新增时默认关闭所有额外许可。目标不变时，更新会保留未传入的字段。传入 `null` 可清除代理或 CA。更换目标来源或 SMTP 主机、端口时，未重新指定的网络设置会重置。

管理员读取时只会看到三个开关与 `hasProxy`、`hasCa` 标记，其他角色和令牌不会得到网络设置。详见[渠道高级设置](channels.md#高级设置)。

## 排障和报表接口

| 接口                                                                           | 行为                                                                                     |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| GET /certificates                                                              | [证书预警分级与最近一次有效观测](certificates.md)                                        |
| GET /reports/monthly、GET /percentiles                                         | [月报、SLA 目标与响应时间分位数](reports.md)                                             |
| GET /incidents/:id/report?lang=zh                                              | [故障 Markdown 复盘报告](incident-reports.md)，包含内部备注                              |
| GET /monitor-templates、POST /monitor-templates、DELETE /monitor-templates/:id | 需要 monitors:write。新建传入 name 和 monitorId，返回模板 ID。读取的是可复用的非敏感设置 |
| GET /monitors/:id/probes、POST /monitors/:id/probes、DELETE /probes/:id        | [地域探针](probes.md)，管理员注册和移除，有 read 权限可查看                              |

创建或更新监控可传入 [`dependsOn`](dependencies.md) 指定最多 20 项直接上游。更新时省略会保留原依赖，传空数组会清除。通知策略的 `language` 可选 `zh` 或 `en`，见[通知说明](channels.md)。

## 批量维护

`POST /api/monitors/bulk` 需要 `monitors:write`，每次接受 1 至 300 个监控 ID。一次请求用同一事务、同一时间基准，重复 ID 仅处理一次。返回 `{"affected":2}` 表示两个监控发生变更。该操作不修改探测目标或凭据。

立即维护 30 分钟的请求示例，使用时替换为实际监控 ID。

```json
{
  "ids": ["c3f740d9-ff98-42c2-8080-b30cd98424ef"],
  "action": "maintenance",
  "window": { "title": "服务发布", "durationSec": 1800 }
}
```

- `durationSec` 是 60 至 604800 的整数。预约维护时改为同时传入 `startsAt`、`endsAt`，使用 Unix 毫秒。维护包含开始时刻，排除结束时刻。相同标题和起止时间的时段不会重复添加。
- 预约时可在与 `window` 平级的位置传 `"repeat":{"frequency":"monthly","count":6,"offsetMin":480}`。支持 `weekly` 和 `monthly`，总次数为 2 至 50，固定 UTC 偏移量为 −720 至 840 分钟。整批在同一事务内生成，超出时段上限时整批回滚，`affected` 仍按监控数量计算。立即维护不支持重复。
- 提前结束时传 `action: "end-maintenance"` 和 `ids`，省略 `window`。尚未开始的计划和手动暂停状态均保留。
- 不存在的监控返回 404，过期时段返回 400，超过每个监控 50 个时段的上限返回 409。出现这些错误时整批回滚。
- `PUT /api/monitors/:id` 可传入编辑前的完整时段数组 `expectedWindows`。服务端会保留他人并发更新且本次未修改的时段列表，冲突时返回 409 和 `maintenance_conflict`。显式传入 `expectedWindows: []` 表示编辑前没有计划。省略 `expectedWindows` 时，服务端用提交的 `windows` 完整替换原计划，此时省略 `windows` 或传入空数组都会清空计划。

## 历史筛选与翻页

以下三个列表的响应均为数组。先按筛选条件选出记录，再按时间和 ID 倒序排列。控制台每页 50 条。程序调用时可以单独指定 `limit`。

| 接口                        | 时间字段    | 默认条数 / 上限 | 其他可选参数                                                                                |
| --------------------------- | ----------- | --------------- | ------------------------------------------------------------------------------------------- |
| `GET /monitors/:id/results` | `at`        | 150 / 2,000     | `outcome=passed`、`failed`、`degraded`、`retried`                                           |
| `GET /incidents`            | `startedAt` | 200 / 500       | `monitorId`、`q`、`severity=Info\|Warning\|Critical`、`status=open\|acknowledged\|resolved` |
| `GET /deliveries`           | `createdAt` | 200 / 200       | `monitorId`、`incidentId`、`channelId`、`kind`、`status`                                    |

- 时间可选最近 `1h`、`24h`、`7d`、`30d`，例如 `range=24h`。也可指定 `from` 和 / 或 `to`，使用 Unix 毫秒，包含起点、排除终点。相对时间与绝对时间不能混用。跨页导出时建议使用固定的起止时间。
- 下一页传 `before=<上页末项的时间>:<上页末项的 id>`，保持其他筛选参数相同。游标排除上一页的末项。相同时间戳下的记录也能逐条翻页。在前方新增一条记录不会把原第一页的最后一项挤进第二页。
- 检测结果中 `failed` 包括还没达到故障阈值的失败，`passed` 排除性能下降，`retried` 指尝试次数大于 1，可能最终成功或失败。
- 故障搜索 `q` 是最长 120 字符的服务名称片段，百分号和下划线按字面匹配。`GET /incidents/counts` 忽略 `status`、`limit` 和 `before`，返回各状态的完整计数，包含零值。
- 投递状态可选 `pending`、`sending`、`retry`、`sent`、`failed`、`cancelled`。类型可选 `initial`、`reminder`、`escalation`、`recovery`、`resolved`、`test`、`manual`、`fallback`。列表和详情只向管理员浏览器会话返回正文，其他用户和所有 API 令牌收到空字符串。

例如，可用以下请求查询最近一天所有等待重试的首报，单页最多 50 条。

```bash
curl --fail -H "Authorization: Bearer $PULSE_TOKEN" \
  'http://127.0.0.1:3001/api/deliveries?range=24h&kind=initial&status=retry&limit=50'
```

向 `POST /incidents/:id/notes` 提交 `{"text":"已回滚，等待下一次检测。"}`。正文去除首尾空白后须为 1 到 2,000 个字符。服务端填写 `author` 和 `at`。备注保存在故障时间线，写入不改变故障状态、不触发通知，也不会在公开状态页展示。

## 创建监控的请求体

将以下测试域名换为自己已获准定期检查的地址后，提交到 `POST /api/monitors`。在控制台中创建监控也遵循同一份校验规则。

```json
{
  "name": "Orders",
  "provider": "http",
  "config": {
    "url": "https://orders.example.test/health",
    "statusCodes": "200-204",
    "jsonCondition": { "path": "ready", "op": "eq", "value": true }
  },
  "authorized": true,
  "allowPrivate": false,
  "allowReserved": false,
  "group": "Production",
  "tags": ["production", "orders"],
  "severity": "Critical",
  "intervalSec": 60,
  "timeoutMs": 5000,
  "retries": 1,
  "failureThreshold": 3,
  "responseThresholdMs": 800,
  "windows": []
}
```

控制台保存会检查会话、角色和同源请求，无须重复勾选授权。使用 API Token 创建或更新监控时需要 monitors:write 范围并传入 `authorized: true`。只有管理员会话可变更内网许可 `allowPrivate`、保留地址许可 `allowReserved`，或调整启用了任一许可的探测目标。API 保留这两个独立字段以兼容旧客户端。控制台的「允许所有保留地址」统一读写两项，默认关闭。心跳任务不支持开启。

心跳监控使用 `provider: "heartbeat"`。创建时返回 `pushKey`，请即刻安全保存。在任务成功后向 `/api/push/<pushKey>` 发送 POST 请求即可。不要将完整上报地址写到代理日志或监控名中。

## WebSocket

控制台使用当前来源的 `/api/live` 和浏览器会话。服务器握手成功后发送 `{"type":"ready"}`。变更以 `{"type":"invalidate","topic":"monitors","id":"…"}` 通知。客户端按主题合并刷新相关 REST 查询，单个监控变化只更新列表、概览及该监控的详情和历史，断开时退避重连，重新就绪后刷新快照。客户端无须向连接写入应用消息。登出、账户移除和会话到期均会关闭相应连接。

健康检查路径为 `GET /healthz`。该路径没有 API 前缀。
