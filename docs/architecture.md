# Pulse 架构与数据模型

## 运行时

Pulse 使用单进程、单实例调度的模块化单体。浏览器通过 REST 读取快照、执行操作，通过 WebSocket 接收受限的变更通知。长时间任务由 Cordis 插件管理。检查、事件处理、规则评估与外部投递通过数据库事务衔接，默认无需 Redis、PostgreSQL 或额外的队列服务。

| 目录                                      | 职责                                                          |
| ----------------------------------------- | ------------------------------------------------------------- |
| [apps/pulse](../apps/pulse/src)           | 处理进程环境、装配审核通过的插件、开放端口、接收退出信号      |
| [packages/core](../packages/core/src)     | Cordis 根上下文、插件实例、服务、生命周期、错误隔离与配置回滚 |
| [packages/types](../packages/types/src)   | 浏览器和服务端共享的数据契约及输入 Schema                     |
| [packages/sdk](../packages/sdk/src)       | 提供器、Service、类型化事件、后台任务、可逆副作用工具         |
| [packages/server](../packages/server/src) | 路由表、HTTP 与 WebSocket、网络策略、数据库迁移、公共数据校验 |
| [plugins](../plugins)                     | 独立业务插件和内置提供器，共享辅助文件只放入公共目录          |
| [packages/web](../packages/web/src)       | 路由与按需加载、查询缓存、响应式控制台、匿名状态页            |
| [extensions](../extensions)               | 经过审阅、默认关闭的第三方扩展示例                            |
| [tests](../tests)                         | 本机夹具、数据库契约、故障时序、队列恢复及浏览器工作流        |

## Cordis 版本依据

精确锁定 `cordis@4.0.0-rc.16`。核查了官方 [组件](https://github.com/cordiverse/cordis/blob/master/docs/reference/cordis/component.md)、[副作用](https://github.com/cordiverse/cordis/blob/master/docs/guide/essentials/effects.md)、[Service 源码](https://github.com/cordiverse/cordis/blob/master/packages/core/src/service.ts)、[Fiber 源码](https://github.com/cordiverse/cordis/blob/master/packages/core/src/fiber.ts) 和对应 npm 发布包中的类型与执行代码。官方总指南仍在重写。依赖锁文件固定实际安装内容，升级前要复测加载、依赖丢失、配置更新、异常、并发卸载和退出。

每个业务组件通过 `ctx.use()` 挂载到独立的 Fiber。运行时读取 `inject` 声明，由 Cordis 决定组件是否具备执行条件。注册表和类型化信号服务继承 `Service`，其他插件通过 `ctx.provide()` 提供公开能力。动态路由和提供器由 `ctx.effect()` 收集释放函数。未完成的受管任务绑定到拥有它的 Fiber。完成插件装配后才提供 `workersReady` 服务，避免慢启动扩展错过首轮检查或投递。

## 主要服务依赖

| 提供方                               | 输入                                                       | 公开能力                               |
| ------------------------------------ | ---------------------------------------------------------- | -------------------------------------- |
| 根运行时                             | 受信清单                                                   | log、bus、manager、workersReady        |
| database-sqlite 或 database-postgres | 实例配置                                                   | db、references                         |
| vault、auth                          | db                                                         | vault、auth                            |
| http、identity、web                  | auth、db、bus、log                                         | api、身份路由、静态资源                |
| network、providers                   | 出站策略、Cordis 生命周期                                  | network、providers                     |
| monitor-_、notifier-_                | providers                                                  | 按 ID 注册执行函数及配置元数据         |
| events、statistics、retention        | db、api、metrics                                           | journal、metrics、数据清理             |
| monitors、scheduler                  | db、api、vault、journal、metrics、providers、network、bus  | monitors、scheduler                    |
| incident、policies                   | db、api、bus、incidents                                    | incidents、policies                    |
| templates、outbox、channels          | db、api、vault、providers、bus                             | templates、outbox、渠道配置            |
| alert、dispatcher                    | incidents、policies、templates、outbox、network、providers | alerts、dispatcher                     |
| status-page、backup、plugin-manager  | db、api、manager、vault、providers、bus                    | 公开投影、配置迁移、插件管理和扩展页面 |

表中将相关插件合并展示。每个插件实际注入的列表见其源文件和管理页。组件仅通过公开服务和共享契约交互。可选插件失败会被记录，其他插件继续运行。必需服务启动失败时拒绝带病启动。热重载使用本次编译的受信代码。需要替换源码时重建镜像。

## 数据表

SQLite 使用 WAL、完整同步、外键和串行事务。PostgreSQL 用连接池、事务连接和到期行锁。时间戳使用毫秒，业务主键使用随机 UUID。数据库迁移清单在 [migrations.ts](../packages/server/src/migrations.ts)，每一版在事务内执行。PostgreSQL 迁移额外使用事务级 advisory lock。应用不会读取比自身更新的 Schema。

| 表                                            | 关键数据和约束                                                                   |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| schema_migrations、settings                   | 已应用版本、初始化标识、主密钥校验值                                             |
| users、sessions、api_tokens                   | 唯一用户名、口令摘要、角色、会话和令牌摘要、范围、过期时间                       |
| monitors                                      | 类型、非敏感设置、加密配置、授权人和时间、状态、连续失败数、版本、下次运行和租约 |
| maintenance_windows                           | 监控外键、标题、起止时间，结束晚于开始                                           |
| monitor_templates                             | 独立名称和可复用设置，按允许的字段保存，不包含探测目标与凭据                     |
| monitor_probes                                | 地域、监控外键、令牌摘要、租约和最近 36 条采样，按监控和地域唯一                 |
| monitor_results                               | 带时间索引的实际采样、延迟、成功标记、状态、尝试次数和证书信息                   |
| metrics                                       | 按监控、粒度和桶起点唯一，保存样本数、成功数、总耗时与最大耗时                   |
| events                                        | 顺序编号、转换或观测快照、处理时间。未处理事件不按普通采样淘汰                   |
| incidents、incident_history                   | 每个监控最多一个未结束故障，保存确认、解决方式、内部备注及作者                   |
| alert_rules、notification_policies            | 匹配条件与通知策略分别存储。监控可选择独立策略                                   |
| alert_work、alert_state                       | 待评估时间、阶段、触发轮次、批次、入队时间和实际送达时间                         |
| notification_channels、notification_templates | 加密目标配置、启用标记、模板正文与格式                                           |
| deliveries、delivery_sources                  | 唯一去重键、投递状态、租约、下次尝试、失败原因、原始投递及来源映射               |
| plugin_configs、status_pages                  | 持久化插件开关与加密设置、唯一公开路径、草稿或发布、公开显示名及公告             |
| audit_log                                     | 操作者、动作、资源标识和时间，避免记录请求正文和原始凭据                         |

迁移版本 7 为 `incident_history` 增加可空的 `author` 字段，升级前的时间线条目保留原文和时间，作者为空。为按状态查询故障和投递以及按监控查询失败样本增加索引。迁移后旧版服务不能直接启动，升级前请保留[可恢复的备份](deployment.md#升级和恢复)。

监控列表、概览、故障详情、公开状态页和备份导出采用一致的读取快照。SQLite 使用独立的读事务，PostgreSQL 使用只读的 REPEATABLE READ 事务。统计以请求时刻为界。对于包含未来样本的最后一个时间桶，通过尚未清理的原始记录重算截止时刻内的指标。

迁移版本 8 新增监控模板和地域探针表。监控的上游引用及通知语言使用已有定义字段保存。周期维护生成独立时段，继续使用原有调度、告警和公开页逻辑。旧版程序无法直接读取版本 8 的数据库，回退需要恢复升级前的数据库及主密钥。

## 调度与一致性

1. 调度器依据剩余并发槽领取到期且未暂停的监控。租约约束同一监控的执行，配置版本拒绝修改、暂停和心跳上报前的迟到结果。
2. 批量维护在单一事务内按监控 ID 顺序加锁。同一时段结束时，重新评估相关故障和延期投递，保留正常重试及聚合的最早发送时间。新增的未来时段在当前租约结束之后开始时保留正在执行的检测，提交或释放租约时重新读取维护计划。
3. 每次尝试合并调度器、提供器、单任务、超时和维护期限的取消信号。插件必须遵守取消协议。在提供器延迟返回期间保留其占用记录，避免重叠调用。
4. 同一数据库事务写入最终采样、状态、小时及日汇总和必要的事件。外部请求在事务之外执行。只有事务提交成功后才向 WebSocket 客户端发送刷新提示。
5. 故障插件在独立事务中消费持久事件并更新待评估工作。引擎在一笔事务内记录规则阶段及 Outbox。投递器重新核对匹配状态，按实际发送的来源记录成功。参见[告警语义](alerts.md)。
6. 优雅退出时停止接收新任务，取消探测和投递，释放监听器、网络连接和数据库。未确认的持久任务可在后续启动时重新评估。外部调用与本地确认之间不具有跨系统原子性。

## 数据边界

- 登录口令使用独立随机盐和 scrypt。会话、API 令牌及心跳密钥只保存摘要。敏感配置使用 AES-256-GCM，加密时绑定记录用途和 ID。主密钥来自独立文件或部署环境。备份另有口令和加密封装。
- 所有写操作由服务端验证角色、权限和输入。管理 API 只列出编译时审阅清单。公开页读取单独投影，不携带监控 ID、内部名称、地址、错误、配置或私有标题。
- 控制台按监控写权限校验保存操作并记录目标授权人。API Token 还需显式提交目标授权。管理员可以为单个任务分别授权内网和保留地址，调度器只为当前探测提供临时的主机许可。网络服务检查解析结果并把连接固定到批准的 IP，保留原始 Host 和 TLS 身份验证。建议部署层另行限制出站路径。
- 通知投递记录中的正文只向管理员会话返回。模板和人工填写的公开文本同样需要避免放入密钥、内部地址等敏感数据。
- 角色管理、会话撤销、公开页、插件可见性和备份恢复的责任边界由集成测试与浏览器工作流共同验证。
