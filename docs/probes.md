# 多地域探针

在不同机房或网络各运行一个探针，对比同一服务在各地的可达性。主监控照常判定状态、记录可用率和触发通知。地域结果独立显示，单个节点失联或失败不会改变主监控，也不会写入公开状态页。多地同时异常是排障线索，不能单独判断根因。

## 注册

1. 使用管理员会话进入「监控 → 监控详情 → 多地域探针」，点击「添加探针」，填写地域名称。每个监控最多注册 32 个不同地域。
2. 保存一次性显示的令牌。每个令牌只对应这一项监控和这个地域。请通过节点上的密钥管理工具设置环境变量 `PULSE_PROBE_TOKEN`，不要写入代码仓库、工单或命令行参数。
3. 在该地域的机器上配置相同类型、相同目标和相同的断言。中心服务不会下发目标、配置、请求头或凭据，也无法核对各节点填写的目标是否一致。请仅检查已获授权的服务。

支持 HTTP / HTTPS、TCP、DNS、TLS、WebSocket 和 ICMP Ping。心跳任务没有远端探测目标。监控类型 ID 和参数见[监控文档](monitors.md)。

## 运行节点

使用与主服务相同版本的源代码和 Node.js 24，执行一次安装和构建。

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build:server
```

以下示例假设已经注入令牌。将两个示例地址替换为实际地址。服务端地址只允许 HTTPS 来源，单机联调另可用 `http://127.0.0.1:端口` 或 IPv6 回环。请勿把探针令牌放入目标配置。

```sh
export PULSE_SERVER='https://pulse.example.test'
export PULSE_PROBE_PROVIDER='http'
export PULSE_PROBE_CONFIG='{"url":"https://shop.example.test/health","statusCodes":"200"}'
node dist/probe.mjs --once
```

`--once` 只尝试领取一轮。输出 `Report accepted` 表示本次结果已上报，服务是否正常请查看监控详情。输出 `No check due` 表示暂未到期或检查暂停。去掉 `--once` 即可持续运行，建议由服务管理器托管。进程不监听端口。

也可在节点上使用本次构建的 Pulse 镜像。假设已有 `pulse:local` 镜像和仅允许节点运行账户读取的环境文件，其中包含上述三个变量和令牌。

```sh
docker run --rm --no-healthcheck --env-file ./probe.env pulse:local node dist/probe.mjs
```

探测目标默认执行与主服务相同的公网地址校验。内网服务需要在节点上设置 `PULSE_PROBE_ALLOWED_HOSTS`，用英文逗号分隔精确主机名或 IP。节点不继承主监控的特殊网络授权。部署 ICMP 前请检查操作系统的 Ping 权限。使用会改变数据的 HTTP 方法时，每个节点都会独立发起一次请求。

## 调度与结果

- 一轮执行一次探测，使用主监控的间隔、超时和性能阈值。节点不执行主监控的失败重试，也不套用主监控的连续失败阈值。每次结果只包含成功标记、降级标记、响应毫秒数和可选状态码。
- 采样时间由中心服务器记录。每个地域保留最近 36 条结果，详情页约每 15 秒刷新。已上报地域中同时有失败和成功时，页面提示地域检测结果不一致。最后一次上报距今超过「三个检测间隔加超时」与 60 秒中的较长值时标为上报超时。未首次上报的节点从注册时刻计时。
- 暂停、维护、停用对应监控插件时停止发放新任务。已进行的网络请求可能完成，服务端会丢弃失效的结果。近期维护即将开始时，租约在维护开始时截止。
- 改变目标配置或网络授权后，原有地域显示「配置已变更，需重新添加」。核对节点配置后，移除旧注册再添加。删除地域即撤销对应令牌并删除该地域的采样。令牌丢失时也应重新注册。删除监控会级联删除其地域探针。
- 配置备份排除探针注册、令牌和采样。迁移到新实例后请重新注册。反向代理应禁止记录上报请求正文。

## 接口

管理员通过 `POST /api/monitors/:id/probes` 提交 `{"region":"Shanghai"}`，获得 `id` 和一次性 `token`。通过 `DELETE /api/probes/:id` 删除注册。具备 `read` 权限的用户可以通过 `GET /api/monitors/:id/probes` 获取状态与采样。

节点向 `POST /api/probe/claim` 提交 JSON 字段 `token` 和 `provider`，响应包含等待毫秒数 `waitMs` 或一轮有效的 `lease`、`timeoutMs` 和 `intervalSec`。节点向 `POST /api/probe/report` 提交 `token`、`lease`、`ok`、`latencyMs` 及可选的 `degraded`、`code`。令牌无效返回 401，类型不匹配、过期或重复提交返回 409。节点不能用令牌读取其他资源。
