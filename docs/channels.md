# 通知渠道

每个渠道类型都是独立的 Cordis 插件。插件 ID 为 `notifier-<类型>`，创建渠道时使用下表中的类型 ID。同一类型可以配置多个投递目标。规则、模板、重试和重发由告警服务负责。

## 内置通知与预览

在「告警 → 通知策略」选用内置模板，可按策略设置通知语言。可选字段 `language` 取 `en` 或 `zh`，省略时使用英文。控制台语言不影响投递。

内置模板在标题开头用 emoji 区分通知场景，包括 🔴 故障首报、⚠️ 降级首报、🔔 持续提醒、🚨 升级告警、✅ 自动恢复和 📝 手动解决。英文故障首报的标题示例为 `🔴 [Critical] Checkout API · DOWN`。下面是一条中文恢复通知。

```text
✅ [严重] Checkout API · 已恢复
服务已恢复
此前异常 · HTTP 状态码不符合预期 (503)
持续 12 分 0 秒 · 连续失败 12 次
开始时间 · 2026-04-16 08:00:00 UTC
恢复时间 · 2026-04-16 08:12:00 UTC
故障 ID · example-001
```

首报、提醒和升级在正文首行标明阶段。降级会单独统计连续降级次数。可用时，消息会附上异常 HTTP 状态码、响应耗时与阈值或证书剩余天数。自动恢复保留最近一次异常摘要，手动解决只表示故障单已关闭。时长计算到消息生成或故障结束，不含后续排队和重试时间。

Telegram 会在每项服务的标题下方自动显示监控分组，例如 `分组 · 生产环境` 或 `Group · Production`。未设置分组时显示「未分组」或 `Ungrouped`。聚合时每项服务分别显示入队时的分组。自定义模板可以在标题或正文中使用 `{{monitor.group}}` 指定位置，Telegram 不会重复添加。原本符合长度限制的消息如果因自动添加分组而超过 4,096 个字符，会保留标题和分组，缩短正文并在末尾显示省略号。没有关联监控的渠道测试不会显示分组。

管理员可在「通知 → 消息模板 → 预览内置模板」切换语言和六种示例场景。勾选「预览 Telegram 格式」查看分组效果。预览使用固定示例，不触发投递。调用 `POST /api/templates/preview` 时传入 `{"template":null,"scenario":"degraded","language":"zh","provider":"telegram"}`，省略 `provider` 时预览通用格式。可选场景为 `down`（默认）、`degraded`、`reminder`、`escalation`、`recovery`、`resolved`。

内置通知使用纯文本，将异常摘要合为单行，超过 256 个字符时用省略号标记截断。无法翻译的探测摘要保留原文。消息不附加目标地址、凭据、内部备注或处理人。请避免在监控名称和自定义探测摘要中写入敏感信息。

[自定义模板](alerts.md#消息模板)的正文、格式和变量值不随通知语言改变。编辑时可用示例场景、已有监控或占位符预览。自定义模板展开出错时，系统按策略语言回退到内置通知。各渠道仍执行下述大小和格式限制，聚合发送时按整条消息计算。

## 配置速查

带 `*` 的字段是敏感字段，星号不属于字段名。管理端应隐藏原值，服务端按 SDK 的敏感字段规则保存和合并。下表中的可选字段未填写时可以省略。数字和布尔值使用 JSON 原生类型。多余字段会被拒绝。

| 类型 ID    | 必填字段             | 可选字段及默认值                                                            | 可用格式              |
| ---------- | -------------------- | --------------------------------------------------------------------------- | --------------------- |
| `telegram` | `token*`、`chatId`   | 无                                                                          | 纯文本                |
| `discord`  | `url*`               | 无                                                                          | 纯文本、Markdown      |
| `email`    | `host`、`from`、`to` | `port` 默认 587，`secure` 默认关闭，`user*` 和 `password*` 成对提供         | 纯文本邮件            |
| `webhook`  | `url*`               | `token*` 为 Bearer 令牌                                                     | 纯文本、Markdown 标记 |
| `bark`     | `deviceKey*`         | `server` 默认 `https://api.day.app`                                         | 纯文本                |
| `ntfy`     | `topic*`             | `server` 默认 `https://ntfy.sh`，`token*`，`priority` 为 1–5 的整数，默认 3 | 纯文本、Markdown      |
| `gotify`   | `server`、`token*`   | `priority` 为 0–10 的整数，默认 5                                           | 纯文本、Markdown      |
| `feishu`   | `url*`               | `secret*` 为签名密钥                                                        | 纯文本                |
| `wecom`    | `url*`               | 无                                                                          | 纯文本、Markdown      |
| `dingtalk` | `url*`               | `secret*` 为加签密钥                                                        | 纯文本、Markdown      |

为仅支持纯文本的渠道选择纯文本模板。Markdown 由接收端按各自的语法解析。当前接口没有独立的富文本、按钮或编辑已发消息操作。带链接和图片的 Markdown 可能让客户端访问外部资源，模板中只应包含可信内容。

## 目标和凭据

- **Telegram** 使用 Bot API 的 `sendMessage`。将令牌原样填入 `token`，不含 `bot` 前缀。`chatId` 是字符串，可以是带负号的群组 ID、用户 ID 或 `@channel`。机器人需要发言权限。标题和正文以换行拼接，合计最多 4096 个字符，禁用链接预览。Telegram 目标固定为 `https://api.telegram.org`。代理网关返回 Fake-IP 时，在该渠道的「高级设置」中开启「允许所有保留地址」。
- **Discord** 使用 Discord 官方 Webhook 地址，可带 `thread_id`。插件会附加 `wait=true`，等待返回消息 ID，并禁用自动提及。标题和正文合计最多 2000 个字符。Discord 客户端仍可能解析文本中的 Markdown。
- **SMTP** 的 `host` 只填主机名或 IP。每个渠道使用一个发件地址和一个收件地址，不含显示名。使用隐式 TLS 时通常设置 `port=465`、`secure=true`。使用 STARTTLS 时通常设置 `port=587`、`secure=false`。两种方式都要求 TLS 1.2 或更高版本、受信任证书和匹配的主机名。使用内网证书时，请让 Node.js 信任签发 CA。仅在服务器允许免认证投递时省略用户名和密码。
- **Bark** 使用 v2 的 `POST /push`。将设备密钥与服务地址分开填写。设备密钥放在 JSON 正文中。投递结果还受 APNs 载荷大小和设备通知权限限制。
- **ntfy** 通过服务根地址发布 JSON。主题名使用 1–64 位英文字母、数字、下划线或短横线，避开服务端保留名。公共服务上的主题可能允许匿名读取，请配置访问控制或使用难以猜测的名称。正文限制为 4096 个 UTF-8 字节。支持访问令牌认证。
- **Gotify** 使用应用令牌，通过 `X-Gotify-Key` 请求头发送给 `POST /message`。请确认目标用户拥有该应用。
- **飞书** 支持 `open.feishu.cn` 和 `open.larksuite.com` 的 `/open-apis/bot/v2/hook/…` 自定义机器人。签名使用秒级时间戳，完整 JSON 请求体不超过 20 KiB。
- **企业微信** 使用 `qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…`。纯文本与 Markdown 的标题、换行和正文合计上限分别为 2048 和 4096 个 UTF-8 字节。
- **钉钉** 使用 `oapi.dingtalk.com/robot/send?access_token=…`。启用加签时，插件按每次发送的毫秒时间戳生成签名。URL 中请勿预填 `sign` 和 `timestamp`。

机器人地址均使用 HTTPS。启用飞书或钉钉签名时，发送主机的时钟应保持同步。机器人设置了关键词或来源 IP 白名单时，模板与部署环境也需要满足对应条件。

## 通用 Webhook

插件向 `url` 发送 UTF-8 JSON POST。URL 可以包含查询参数。可选的 `token` 会作为 `Authorization: Bearer …` 发送。接收端通过 `format` 选择正文渲染方式。以下为请求体示例。

```json
{
  "title": "入口服务不可用",
  "body": "连续 3 次检查失败",
  "severity": "Critical",
  "format": "text",
  "idempotencyKey": "delivery:example-001"
}
```

`severity` 的值为 `Info`、`Warning` 或 `Critical`，`format` 的值为 `text` 或 `markdown`。接收端应在持久接收后返回 2xx，可以使用空的 204 响应。若返回 JSON 对象，其中 `ok: false` 或 `success: false` 会被识别为失败。

## 高级设置

管理员在「通知 → 通知渠道 → 添加渠道 / 编辑渠道」底部展开「高级设置」。每个渠道独立保存，即使使用同一个机器人或供应商也不会互相授权。修改会在下一次投递和重试时读取，不需要重启。更换渠道类型时，草稿会重置网络选项。更换服务器时请重新核对授权。

| 设置             | 行为                                                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 允许所有保留地址 | 同时允许该渠道的目标使用私网、回环、Fake-IP 和其他可授权保留地址。显式指定的代理也可使用私网和回环。仍然拦截元数据地址、链路本地和多播。 |
| 代理服务器       | 默认直连。自定义 HTTP 或 HTTPS 代理必须支持 CONNECT 到已批准的目标 IP。仅 HTTPS 代理允许在地址中附带认证信息。                           |
| TLS 证书验证     | 默认使用系统信任库。自定义 CA 模式仅使用填写的 PEM 证书验证目标，仍校验主机名。代理自身的 TLS 连接始终使用系统信任库。                   |

升级旧实例后，已有渠道保留凭据，原有的进程级 Telegram 例外不会自动授予任何渠道。已有任一渠道地址许可时，控制台显示为开启。管理员保存时统一写入全部许可，关闭并保存则一并撤销。

代理地址和 CA 与渠道配置一同加密备份，读取渠道时不返回其原值。编辑时留空保留原值，切回直连或系统信任库并保存会清除相应值。只有管理员会话能写入。明文 HTTP 目标的内容对代理可见，建议优先使用 HTTPS。

## 网络与投递语义

- 通用 Webhook 和自托管服务地址支持 HTTP 与 HTTPS。HTTP 会明文传输消息和凭据，请优先使用 HTTPS。所有地址均禁止内嵌用户名、密码和片段。`server` 可含反向代理路径前缀，不含查询参数、推送接口路径或凭据。
- 每次发送都通过平台网络策略核准目标。内网服务需要由管理员显式允许。HTTP 不跟随重定向，回执限制为 64 KiB。SMTP 连接固定在通过校验的 IP 上，仍按原主机名校验证书。单次投递最多 15 秒，上层取消或更短的截止时间优先。
- 除通用 Webhook 外，HTTP 渠道要求供应商的成功回执。即使返回 2xx，业务错误码、异常格式或缺失确认信息仍会判为失败。通用 Webhook 按上节约定处理。错误信息保留状态码或数字业务码，隐藏响应正文、原始异常和凭据。超过插件检查上限的消息会在发送前失败，请缩短模板后重试。
- 每个 HTTP 请求都携带 `Idempotency-Key`。键由队列生成，使用 1–255 个可见 ASCII 字符，不含空格或密钥。重试同一投递时复用原键。通用 Webhook 接收端应按此键去重。SMTP 用键的 SHA-256 摘要和发件域名构造稳定的 `Message-ID`。ntfy 将摘要作为 `sequence_id`，支持该功能的客户端可合并同一投递的重复通知。
- 服务端确认只代表请求已被接收。远端已接收、本地尚未记录成功时发生中断，重试可能产生重复消息。并非所有平台都按幂等键去重。请勿把超时直接视为对方未收到。

## 本地验证

在 Node.js 24、项目依赖和 OpenSSL 可用的环境中运行 `corepack pnpm exec vitest run tests/notifiers`。测试仅使用模拟供应商和绑定到 `127.0.0.1` 的临时 HTTP、SMTP 服务器。无需真实令牌或外部收件账号。

## 供应商参考

- [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage)、[Discord Webhook](https://docs.discord.com/developers/resources/webhook#execute-webhook)、[Nodemailer SMTP](https://nodemailer.com/smtp)
- [Bark 推送接口](https://github.com/Finb/bark-server/blob/1fd10e823df77c776cdd8a848bd08bd7ed8beb01/route_push.go)、[ntfy JSON 发布](https://docs.ntfy.sh/publish/#publish-as-json)、[Gotify 应用推送](https://gotify.net/docs/pushmsg)
- [飞书自定义机器人](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot)、[企业微信消息推送](https://developer.work.weixin.qq.com/document/path/91770)、[钉钉机器人安全设置](https://open.dingtalk.com/document/dingstart/customize-robot-security-settings)
