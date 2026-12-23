# SSL/TLS 证书到期

在控制台打开「证书到期」或访问 `/certificates`，可查看所有已有的 TLS / SSL 监控。每个监控占一行，同一主机的多个监控也会分别列出。点击名称可查看监控详情和检测记录。这里只使用 `tls` 探针保存的数据，HTTPS 和 WSS 监控不会自动加入列表。

## 安排续期

1. 点击期限卡片查看对应的监控，再次点击可取消选择。默认最早到期的排在前面，切换为最晚到期优先时，期限未知的仍排在最后。
2. 用监控名或分组搜索，也可以筛选「最近检测失败」「数据陈旧」「已暂停」「维护中」。卡片数量会随搜索词和检测状态更新，包含陈旧数据。点击「清空筛选」恢复全部监控。
3. 续期后核对「最近获取证书信息」的时间和天数。页面会随监控变更更新，打开时每 30 秒重新读取一次。「刷新」只重新读取已有记录。要立即发起检测，可由有权限的用户在监控详情操作。

| 卡片       | 接口中的 `band` | 归类依据                               |
| ---------- | --------------- | -------------------------------------- |
| 已过期     | `expired`       | 检测明确报告过期，或按旧记录估算已过期 |
| 7 天内     | `7d`            | 预计剩余 0 至 7 个完整天               |
| 8–14 天    | `14d`           | 预计剩余 8 至 14 个完整天              |
| 15–30 天   | `30d`           | 预计剩余 15 至 30 个完整天             |
| 超过 30 天 | `later`         | 预计剩余至少 31 个完整天               |
| 期限未知   | `unknown`       | 当前探针没有保留下来的有效期限信息     |

以上各档互不重叠。卡片用于集中排查，既有监控的降级与告警仍沿用各自的 [`warningDays` 和检测规则](monitors.md#证书与心跳)。例如，预警设为 0 的监控仍会出现在「7 天内」。分级本身不会触发通知或改变监控状态。

## 如何解读时间和失败

TLS 探针保存检测时剩余的完整天数，舍去不足一天的部分。证书中心从这次记录开始，每经过完整的 24 小时扣减一天。估算可能与实际到期时间相差近一天，无法据此还原证书的精确到期时刻。请预留续期时间。

例如，周一 10 点检测到剩余 8 个完整天，周二 11 点检测超时。这时显示预计剩余 7 天、最近检测失败且数据陈旧。扣减从周一的记录开始计算。若后续持续无法获取证书，估算值为 0 时显示「不足 1 天」，降至负数时显示「估计已过期」。如果探针直接报告证书过期，即使没有剩余天数也会显示「已过期」。

- **最近检测**反映最新一次采样。超时、主机名不符、信任链错误都可能导致本次检测失败。失败次数未达到阈值时，监控仍可能是「正常」。尚未检测或采样已清理时显示「暂无记录」。
- **最近获取证书信息**使用最近一次带有剩余天数或明确过期结论的采样。一次新的普通握手失败会保留先前的期限并标记陈旧。明确报告过期的结果会替代先前的有效期。旧记录清理后，找不到可用采样时显示「未知」。
- **数据陈旧**表示还有历史证书信息，但有更新的检测未能提供证书信息、TLS 插件已停用、监控暂停、进入维护、结束维护或恢复后仍在等待检测，或距采样已超过 3 个检测间隔与 5 分钟中的较长者。暂停优先于维护。暂停和维护期间，期限估算继续随时间变化。
- 更改探针目标、探针参数或地址访问许可后，只采用新配置生效后的记录。若切换时同一毫秒内有无法区分来源的样本，将忽略这些样本。仅修改显示名称或分组会保留期限。

## 读取接口

`GET /api/certificates` 需要登录会话或带有 `read` 权限的令牌。只读用户可访问。未登录返回 401，令牌缺少 `read` 返回 403。响应只包含展示所需字段，管理员也不会从此接口获得主机、端口、探针配置、维护标题、原始检测消息或证书内容。监控名称和分组对有读取权限的用户可见，请勿在这些字段填写机密。

返回 JSON 对象，`asOf` 为服务器计算时间，`certificates` 为已按最早到期优先排序的完整数组。没有 TLS 监控时返回空数组。筛选、反向排序和每页 40 条的分页在浏览器内完成。所有时间戳均为 Unix 毫秒，控制台按浏览器本地时间显示。

| 每条记录的字段                     | 含义                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `id`、`name`、`group`              | 监控 ID、显示名称、分组                                                                |
| `status`                           | 考虑暂停和当前维护计划后的监控状态                                                     |
| `checkedAt`、`checkOk`             | 最近保留的一次检测时间和成功标志。没有记录时均为 `null`                                |
| `observedAt`                       | 最近一次取得证书信息的时间，缺失时为 `null`                                            |
| `certificateDays`、`remainingDays` | 采样时的原始完整天数、截至 `asOf` 的估算天数。没有天数时均为 `null`                    |
| `band`、`confirmedExpired`         | 期限分级，以及最近的证书信息是否明确确认过期。仅依时间推算的过期记录为 `false`         |
| `stale`                            | 是否仍在使用陈旧的证书信息。完全没有证书信息时为 `false`，此时查看 `band` 和 `checkOk` |

## English quick guide

Open **Certificates** at `/certificates` to review all TLS / SSL monitors. Select an expiry band, search by monitor name or group, and filter by failed checks, stale data, pause or maintenance. Unknown expiry always sorts last. Select a monitor name to inspect its checks. Refresh reads stored observations without contacting the monitored service.

The estimate subtracts one complete day per 24 hours since the last certificate observation. The original reading discards fractional days, so the estimate may differ by nearly a day. Zero means less than a day unless the probe explicitly reported expiry. **Likely expired** identifies an estimate. **Expired** indicates a recorded expiry diagnosis. The expired count includes both. These bands leave the monitor’s own warning and notification settings unchanged.

A newer check can fail without providing certificate data. Compare **Last check** with **Last observation** and look for **Stale data**, especially after renewal, maintenance or a pause. An observation also becomes stale after three check intervals or five minutes, whichever is longer. A change to probe configuration or access permissions invalidates results from the prior configuration.

`GET /api/certificates` requires `read` access and returns `asOf` and `certificates`. All timestamps are Unix milliseconds. Check `band`, `confirmedExpired`, `stale` and `checkOk` together. A rejected handshake can explicitly confirm expiry with no numeric day count. The response excludes target settings and raw messages.
