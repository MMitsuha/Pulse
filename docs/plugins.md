# 扩展 Pulse

扩展是经过审核、编译进部署包的 TypeScript 模块。它与 Pulse 共享进程和系统权限。Cordis 可以管理依赖和副作用，但不能隔离恶意代码、阻塞事件循环的同步循环或任意原生模块。不要从控制台安装未经审阅的代码。

## 先运行已有扩展

1. 查看 [可用率报告](../extensions/availability-report/index.ts)。它通过 `inject: ['metrics']` 读取真实汇总，用 `fields` 声明统计周期，通过 `navigation` 和 `page` 提供受限的报告。
2. 查看 [审核清单](../apps/pulse/src/trusted.ts)。部署维护者只在审阅源码、依赖、权限、网络目标和退出清理后加入清单。清单中的额外扩展默认关闭。
3. 管理员在「插件」搜索 `availability-report`，选择周期并启用。管理员和运维人员可通过侧栏打开报告，只读用户无法列出或直连该页面。
4. 修改周期，观察配置更新与日志。重启后配置保留。停用后导航消失，页面数据接口返回 404。

## 新增一个监控提供器

在 `extensions/<目录名>/` 中建立工作区包。可参考 [扩展包清单](../extensions/availability-report/package.json)。依赖 `@pulse/sdk` 与 `@pulse/types` 使用 `workspace:*`。只有直接导入 Cordis 的包需要声明和平台相同的精确版本。只依赖公开契约，不引用别的业务插件的目录。

下面的扩展由调度器对已授权健康端点执行一次 HEAD 检查。

```ts
import { defineMonitor, parseFields, Problem, type Field } from '@pulse/sdk'

const fields: Field[] = [
  {
    key: 'url',
    type: 'secret',
    required: true,
    destination: true,
    target: 'url',
    label: { zh: '健康检查地址', en: 'Health URL' },
  },
]

export const headCheck = defineMonitor({
  id: 'health-head',
  name: 'Health HEAD',
  fields,
  validate(input) {
    const values = parseFields(fields, input)
    const raw = String(values.url)
    if (!URL.canParse(raw)) throw new Problem(400, 'invalid_field', 'url')
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
      throw new Problem(400, 'invalid_field', 'url')
    }
    return { url: url.href }
  },
  async check({ config, network, signal }) {
    const result = await network.request(String(config.url), { method: 'HEAD', signal })
    const ok = result.status >= 200 && result.status < 300
    return { ok, code: result.status, message: ok ? 'Healthy' : 'Unexpected response' }
  },
})
```

导入该对象并将它加入审核清单，运行工作区安装更新锁文件，测试后重建部署包。管理员启用 `monitor-health-head` 后，创建监控时会自动出现该类型与 URL 表单。这个过程不需要修改调度器、状态机或监控编辑器。

在监控提供器的唯一目标字段上声明 `target: 'url'` 或 `target: 'host'` 即可显示内网和保留地址选项。调度器从经过校验的配置提取主机。HTTP 提供器可另用一个 `redirectTarget: true` 字段显式声明允许跳转的 HTTPS 来源，该来源只可继承保留地址许可。使用传入的 network 对象才能继承此次检查的许可。标记为 `advanced: true` 的字段会归入「更多配置」。

## 新增通知渠道

请参考 [Webhook 插件](../plugins/notifier-webhook/index.ts) 和 [SDK 类型](../packages/sdk/src/providers.ts)。使用 `defineNotifier` 声明唯一 ID、名称、配置字段、格式能力、`validate` 和 `send`。

- `validate(config)` 校验并规范化配置，返回可再次通过校验的普通 JSON。拒绝未知字段。错误使用固定的 `Problem` 代码和可公开的字段名。
- 在 `defineNotifier` 中声明 `networkTarget` 即可启用渠道高级设置。固定 HTTPS 来源用 `{ type: 'origin', origin: 'https://notify.example.org' }`，用户配置的 URL 用 `{ type: 'url', field: 'url' }`，SMTP 用 `{ type: 'smtp', field: 'host' }` 并提供规范化端口 `port`。未声明目标的插件保留原默认网络策略。
- `send({ config, message, signal, network })` 只在渠道确认接收后完成。HTTP 2xx 仍可能含供应商的业务失败码，请同时检查。
- 将 `message.idempotencyKey` 传给支持它的渠道。投递器拥有重试与备用路由，适配器不要再实现独立重试。
- HTTP 请求使用 `network.request`。原始 TCP、TLS 或 SMTP 使用 `network.resolve` 返回的批准地址连接，同时保留原始域名的 TLS 身份校验。不要进行二次解析或自动跟随重定向。
- 纯文本、Markdown、富文本、按钮和更新可分别由 `text`、`markdown`、`rich`、`buttons`、`update` 声明。只声明渠道真正支持的能力。当前消息编辑器提供文本与 Markdown。
- 对外展示的失败原因使用 `DeliveryError` 和受控说明，不包含底层异常、供应商响应正文、密钥、地址或请求头。未知异常会显示通用失败原因。

## 配置、Service 与生命周期

插件元数据见 [PulsePlugin](../packages/sdk/src/plugin.ts)。`id` 和扩展路径以小写字母起始，只允许小写字母、数字和短横线，最多 64 个字符。所有配置由字段 Schema 生成，支持 text、secret、number、boolean、select、textarea、json、条件显示、默认值与取值上下界。字段 `secret: true` 或 `type: 'secret'` 隐藏旧值，`destination: true` 标识改变时必须重新确认关联凭据的地址或端口。不要将凭据放入默认值、名称或描述。

当一个字段的推荐值取决于另一个字段时，可声明 `defaultWhen`。例如 SMTP 的端口字段使用 `default: 587` 和 `defaultWhen: { key: 'secure', equals: true, value: 465 }`。用户修改另一个字段时，控制台仅更新仍跟随推荐值的输入，已手动设置的端口保持原值。SDK 的 `parseFields` 在缺少字段值时使用相同规则。数值字段可用 `integer: true` 约束整数。

通用业务扩展使用 `definePlugin`。在 `inject` 声明依赖，在 `apply(ctx, config)` 中使用 `ctx.provide` 或继承 Cordis `Service` 注册能力。TypeScript 可使用模块扩充为 `cordis.Context` 增添类型。用 `ctx.bus.on` 订阅 [类型化信号](../packages/sdk/src/services.ts)，使用 `ctx.api.route(ctx, method, path, permission, handler)` 注册受权限控制的路由。路径不含 `/api` 前缀。不要返回未经筛选的数据库行。

```ts
ctx.effect(() => {
  const timer = setInterval(refresh, 60_000)
  return () => clearInterval(timer)
})
```

每个实例由独立 Fiber 管理。监听器、服务、路由、注册表条目和通过 `ctx.effect` 注册的释放函数随 Fiber 卸载。传递并遵守 AbortSignal，给网络请求设置上限，及时清理套接字。异步任务可以使用 `ctx.fiber.task`。需要等全部插件启动后才运行的后台任务使用 SDK `worker`，并声明 `log` 依赖。同步调用必须快速返回。

管理台的配置更新会校验输入、停止旧实例、启动新实例并持久化配置。新实例启动失败时尝试恢复旧配置。重载使用当前构建包中的受信代码。源码变化需要重新构建。启动必需的基础插件受到保护。依赖服务被禁用时，依赖方进入 PENDING，服务返回后由 Cordis 重新激活。

## 测试清单

- 正常与非法配置、保存再加载、密钥省略、切换目标、错误脱敏。
- 正常结果、失败、响应过大、超时、取消及异常。仅使用本机自建的获授权夹具或模拟传输。
- 启停、更新失败回滚、依赖消失与重新注入、并发执行时卸载、不响应取消的保护。
- 管理、运维、只读和 Token 的权限边界。扩展导航受角色过滤，数据接口也必须独立检查。
- `corepack pnpm verify`、`corepack pnpm lint`、`corepack pnpm test:browser` 与实际容器构建。
