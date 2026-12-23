# SLA 与可用率月报

打开「SLA 月报」，选择 UTC 月份和 SLA 目标，点击「应用」。默认查看当月，目标为 99.9%。目标只用于这次查询，不改动服务配置、告警规则或其他用户的报表。点击「刷新」可重新获取数据。

「导出 CSV」下载当前已应用的报表，第一条数据是总体，后面包含所有服务，包括尚未点击「显示更多」的行。文件使用 UTF-8 编码，时间为 UTC，时长以毫秒表示。缺失指标留空，实际的零值保留为 0，负数表示预算超支。服务名中的引号、换行和可能触发表格公式的前缀会转义。

## 如何读月报

- **时间范围**从当月 1 日 00:00 UTC 开始，历史月份到次月 1 日 00:00 UTC 为止，不含次月第一刻。当月统计到查询时刻，包含恰好在那一刻完成的检测。月中创建的服务从创建时刻开始计时。仅显示当时已创建、目前仍存在的监控，使用当前名称。删除监控会一并删除其历史数据。
- **可用率**沿用概览的口径，等于成功检测次数除以总检测次数。总体先将各服务的次数相加再计算比例，检测更频繁的服务权重更高。成功但性能下降的检测仍算成功。暂停、维护等没有产生采样的时间不会补记成功或失败。达标判断使用未舍入的可用率，等于目标也算达标。
- **故障时长**按故障事件的开始和结束时间计算，包含性能下降。手动解决以实际解决时间为准，未结束的事件算到本期截止。跨月事件按每月实际重叠部分计算，同一服务的重叠时段只扣一次。各服务的时长相加，所以两个服务同时故障十分钟会计入二十分钟。事件在暂停或维护时仍可能保持打开，期间的时间随事件计入。
- **错误预算**为服务在本月已经历的日历时间乘以 `(100 − SLA 目标) / 100`，逐服务四舍五入到毫秒。剩余预算为总预算减去故障时长，允许为负。总体预算为各服务预算之和。
- **无数据**表示没有检测样本，可用率和达标结果均为空，不纳入达标服务数的分母。若有跨月故障但整月无采样，仍可核算故障时长及预算。两者都没有的服务不贡献时间预算。

例如，30 天的整月按 99.9% 目标可用 43 分 12 秒错误预算。某服务 1,000 次检查全部成功，但其中有 50 分钟持续性能下降并形成故障事件。该服务的采样可用率为 100%，时间预算超支 6 分 48 秒。反过来，未达到连续失败阈值的单次失败会降低可用率，也可能尚未产生故障事件。详见[采样与状态](alerts.md#采样与状态)。

月报读取日汇总。清理任务保留 730 天日汇总，早于保留边界的月份会显示数据可能不完整的提示。故障事件和汇总的保留范围可能不同。

## P95 与 P99 响应时间

在「概览」选择时间范围后点击「查看 P95 / P99」计算全体服务的分位数。全局查询会读取该时间范围的原始记录，服务越多、范围越长，查询越慢。概览自动刷新不会重复触发这次查询。进入监控详情后，会自动计算该服务在图表所选时间范围内的分位数。可用刷新按钮重新计算。

时间范围与图表一致。24 小时为滚动窗口，7、30、90 天按包含今天的 UTC 自然日统计。统计包括成功和失败检测，每次检测仅使用最终保存的毫秒值，包含零值。按从小到大排列后的第 `ceil(N × 0.95)` 和第 `ceil(N × 0.99)` 个值取 P95 和 P99，位次从 1 开始。重复值按实际次数计入，不插值。总体合并所有服务的样本后计算。

原始记录默认保留 30 天，管理员可在数据保留插件调整到 1 至 730 天。页面对照相同时段的汇总次数显示实际保留的样本数。若 90 天的 9,000 次检测仅剩 3,000 条原始记录，分位数只代表这 3,000 条。清理后无法从均值或最大值还原分位数。没有原始记录时显示 `—`。

## 接口

两项接口均需要 `read`，只读用户可访问。未登录返回 401，令牌缺少相应权限返回 403，参数格式或范围无效返回 400。每次请求在同一数据库快照上读取，JSON 时间戳为 Unix 毫秒。

| 请求                                                 | 参数                                                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /api/reports/monthly?month=2026-12&target=99.9` | `month` 为 `YYYY-MM`，从 1970-01 到当前 UTC 月，默认当月。`target` 大于 0 且不超过 100，最多四位小数，默认 99.9        |
| `GET /api/percentiles?range=24h`                     | `range` 支持 `24h`、`7d`、`30d`、`90d`，默认 `24h`。可加 `monitorId` 指定监控 UUID，省略时计算总体。监控不存在返回 404 |

月报返回 `month`、`target`、`from`、`to`、`inProgress`（当月）、`retentionLimited`（可能已清理部分日汇总）、`overall` 和 `services`。总体和服务行均有 `samples`、`successes`、`uptime`（百分比）、`metTarget`、`incidents`、`downtimeMs`、`budgetMs`、`remainingMs`。服务行另有 `monitorId` 和 `name`。

分位数接口返回 `from`、`asOf`、原始记录数 `samples`、同期汇总次数 `totalSamples`、最早和最晚原始记录时间 `firstAt`、`lastAt`，以及 `p95Ms` 和 `p99Ms`。没有原始记录时，后四项为 `null`。

## English quick guide

Open **SLA reports**, choose a UTC month and a target, then select **Apply**. **Export CSV** includes the overall row and every service. The target defaults to 99.9% and applies to this query only. Uptime is the percentage of successful checks, weighted by check count across services. Missing checks leave uptime and SLA status unknown. The time budget uses elapsed service time in the month multiplied by the allowed failure percentage. Incidents, including degraded performance, consume that budget. Concurrent incidents on different services count separately. A service can meet its check-based SLA while overspending its time budget.

Choose **Show P95 / P99** on **Overview** or open a monitor to see its percentiles. Each is the exact nearest rank among retained raw checks, including failures. A partial coverage notice compares the retained count with the chart total. Raw retention defaults to 30 days. Monthly uptime uses daily aggregates, which are kept for 730 days.
