<p align="center">
  <img src="assets/wordmark.svg" width="600" alt="Pulse">
</p>
<p align="center">
  <strong>自托管的服务可用性监控、故障告警与公开状态页</strong>
</p>
<p align="center">
  <a href="https://github.com/MMitsuha/Pulse/actions/workflows/ci.yml"><img src="https://github.com/MMitsuha/Pulse/actions/workflows/ci.yml/badge.svg?branch=main" alt="Pulse CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5145dc" alt="MIT License"></a>
  <a href="docs/deployment.md"><img src="https://img.shields.io/badge/Docker-Compose-2563eb?logo=docker&amp;logoColor=white" alt="Docker Compose"></a>
</p>
<p align="center">
  <a href="#快速开始">快速开始</a>　·　<a href="#告警策略">告警策略</a>　·　<a href="#文档">文档</a>　·　<a href="README.en.md">English</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-zh-dark.png">
  <img src="docs/images/overview.png" width="100%" alt="Pulse 控制台，显示 12 个服务的状态、24 小时响应时间曲线和近期故障">
</picture>

Pulse 定期检查网站、接口和后台任务。服务出错时，你可以查看最近一次请求的结果、确认故障、记录处置过程，并追踪每条通知是否送达。面向用户的状态页可以单独设置服务名称、分组和公告。

单个容器即可运行。默认使用 SQLite，支持 PostgreSQL，无需 Redis。

## 快速开始

准备好 Git、Docker 和 Docker Compose v2，在终端执行以下命令。

```bash
git clone https://github.com/MMitsuha/Pulse.git
cd Pulse
docker compose up -d
```

打开 **[http://127.0.0.1:3001](http://127.0.0.1:3001)**，创建第一个管理员账号。首次启动会从源码构建镜像，可以用 `docker compose ps` 查看服务是否已就绪。

**试一次本机监控**。在「监控 → 添加监控」选择 HTTP / HTTPS，将目标设为 `http://127.0.0.1:3001/healthz`。使用管理员账号为这项监控开启「允许所有保留地址」，保存后就能看到 Pulse 对自身健康接口的检测结果。

> [!IMPORTANT]
> 只监控你拥有或已获授权的服务。默认端口仅绑定本机。对外开放前，请先[配置 HTTPS 和初始化代码](docs/deployment.md)。升级前请备份数据库和实例主密钥。

## 告警策略

例如，你希望生产环境的支付接口偶尔超时时不打扰值班人员，但持续故障必须有人跟进。可以在控制台为带有 `production` 标签的服务配置这条规则。

| 触发条件                  | Pulse 的处理                                     |
| ------------------------- | ------------------------------------------------ |
| 第一次检测失败            | 创建故障记录，暂不通知                           |
| 连续 3 次失败             | 通过 Telegram 通知值班人员                       |
| 故障持续 5 分钟且无人确认 | 通过邮件升级通知                                 |
| 服务恢复正常              | 向收到过故障通知的渠道发送恢复消息，附上故障时长 |

这个例子将监控的故障判定阈值设为 1，告警规则的连续异常次数设为 3。两个阈值可以独立调整。[查看完整配置步骤](docs/alerts.md) · [查看规则编辑器](docs/images/rule-editor.png)

通知支持 **Telegram、Discord、Email / SMTP、Webhook、Bark、ntfy、Gotify、飞书、企业微信和钉钉**。消息先写入数据库，重启后继续投递。自动重试沿用同一投递 ID，接收方是否支持幂等处理会影响最终去重效果。

## 日常运维

|                    [检测历史](docs/monitors.md#检测历史与-csv)                     |                      [故障时间线](docs/alerts.md#故障规则与策略)                       |                        [计划维护](docs/monitors.md#安排维护)                        |                          [公开状态页](docs/status-pages.md)                          |
| :--------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------: |
| <img src="docs/images/checks-mobile.png" width="210" alt="筛选失败记录并导出 CSV"> | <img src="docs/images/timeline-mobile.png" width="210" alt="故障确认、解决和内部备注"> | <img src="docs/images/maintenance-mobile.png" width="210" alt="为多项服务安排维护"> | <img src="docs/images/public-mobile.png" width="210" alt="用户可查看的公开服务状态"> |

- **检测服务**　检查 HTTP 状态码、关键词和 JSON 字段，探测 TCP、DNS、TLS 证书与 WebSocket，或让定时任务主动上报心跳。
- **定位异常**　从概览点击服务状态，或在监控列表选择[「需关注」](docs/monitors.md#查找需要关注的服务)，查看故障、性能下降和未达到故障阈值的连续失败。可按类型、分组和标签进一步筛选。
- **排查故障**　按结果、时间和重试情况筛选采样，导出最近 2,000 条匹配记录。在故障时间线中写下处置和复盘备注。
- **安排维护**　选择多个服务立即维护、预约时段或提前结束。维护期间停止检测和自动告警，手动暂停的服务保持暂停。
- **发布状态**　为不同受众创建独立页面，展示 30 天可用率、故障和维护公告。内部监控地址、凭据和处置备注不会随页面公开。

<sub>截图来自隔离的本机测试环境。概览中的 24 小时历史由加速时钟下的回环 HTTP 检测生成。</sub>

### 值班与报表

- [证书到期中心](docs/certificates.md)按 7、14、30 天筛选 TLS 监控。[多地域探针](docs/probes.md)可独立对照各地最近 36 次检测。
- [SLA 月报](docs/reports.md)展示逐服务可用率、故障时长和剩余错误预算，支持 CSV 导出。概览与监控详情可查看 P95 和 P99 响应时间。
- [复制监控与模板](docs/monitors.md#复制监控与复用模板)复用检测设置。维护计划支持按周、按月重复。状态页可按监控分组或一次添加全部服务。
- 设置[上游依赖](docs/dependencies.md)可在上游故障时暂缓下游通知。通知策略可选中英文，在消息模板页预览六种场景。处理故障时可[导出 Markdown 复盘报告](docs/incident-reports.md)，其中包含内部备注，分享前请核对内容。

> [!IMPORTANT]
> 本次升级会自动迁移到数据库版本 8。启动新版前请备份数据库和实例主密钥。配置导出不包含历史数据、探针注册和探针令牌。

## 文档

| 主题   | 指南                                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| 自托管 | [安装与升级](docs/deployment.md) · [加密备份与恢复](docs/backup.md)                                         |
| 监控   | [监控类型与目标授权](docs/monitors.md) · [状态页与隐私](docs/status-pages.md)                               |
| 值班   | [规则、静默与升级](docs/alerts.md) · [通知渠道配置](docs/channels.md)                                       |
| 开发   | [REST API 与 WebSocket](docs/api.md) · [架构与数据模型](docs/architecture.md) · [插件 SDK](docs/plugins.md) |
| 验证   | [回归测试、容器验收与性能复测](docs/verification.md)                                                        |

## 本地开发

前后端均使用 TypeScript。后端由 Cordis 管理插件、服务依赖和生命周期，前端使用 React、Vite、Tailwind CSS、TanStack Query / Router 和 ECharts。

需要 Node.js 24.14 或更高的 24.x 版本、Corepack 和 OpenSSL。

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm start
```

开发时，在两个终端分别执行 `corepack pnpm dev` 和 `corepack pnpm dev:web`。运行 `corepack pnpm verify` 检查类型、执行 Vitest 并构建生产版本。

从[可用率报告插件](extensions/availability-report/index.ts)可以了解如何声明依赖、配置表单和导航入口。插件与主程序共享进程，只应加载经过审核的代码。当前采用单实例调度，请勿让多个实例共享同一组业务表。

## 许可证

[MIT](LICENSE) © 2026 Pulse contributors · [第三方许可](packages/web/THIRD_PARTY_LICENSES.md)
