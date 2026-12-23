# 故障复盘报告

在「故障事件」中打开一条记录，点击「下载复盘报告」。也可从监控详情打开同一条故障。文件名为 `pulse-incident-<故障 ID>.md`，使用 UTF-8 编码，可用支持 Markdown 表格的阅读器打开。切换控制台语言后再次下载即可获得另一种语言的报告。监控名、检测消息和备注保留原语言。

**报告包含内部备注和操作人姓名，分享前请检查。** 导出沿用故障详情的 `read` 权限。只读用户也能下载。导出不会改变故障状态、触发通知或发布到公开状态页。

## 如何解读

每次下载读取同一份数据库快照，报告时间均为 UTC。未确认的时间和人员显示为 `—`。

- **处理中或已确认**的故障显示「尚未结束」。持续时间从故障开始算到报告生成时刻，确认不停止计时。
- **已解决**的故障以结束时间计算时长。手动解决显示操作人，自动恢复显示 `system`。解决后追加的备注和后续送达的恢复通知仍会出现在新下载的报告里，不延长故障时间。
- **连续异常次数**来自故障记录。它可能包含达到判定阈值前的失败，也可能随异常状态变化而重置。采样表仅列出故障开始后仍保留的失败和性能下降记录，包含开始时刻，排除结束时刻。未结束时包含生成时刻。性能下降代表检测成功但触发性能或证书预警，和检测失败分开标注。原始采样过期清理后，表中可能没有记录，详见[采样与状态](alerts.md#采样与状态)。

各节分别保留最近的记录，选取后按时间、ID 从早到晚排列。超出上限时，控制台提示有记录被截断，文件在对应小节说明上限。刚好达到上限时不会标记。

| 小节               | 最多条数 | 记录范围                                                                           |
| ------------------ | -------: | ---------------------------------------------------------------------------------- |
| 失败与性能下降采样 |      200 | 同一监控在故障期间的异常结果、服务状态、耗时、尝试次数、状态码、证书剩余天数、消息 |
| 通知投递记录       |      200 | 与本次故障关联的投递，含创建和送达时间、渠道名、类型、状态、尝试次数和上限         |
| 内部备注           |      100 | 本次故障的备注时间、作者和内容                                                     |

需要查阅更早记录时，可用[历史查询接口](api.md#历史筛选与翻页)按监控和时间查询采样，或用 `incidentId` 筛选投递。故障详情的时间线可查看更早的备注。

## 接口

`GET /api/incidents/:id/report?lang=zh` 返回 JSON。`lang` 可选 `zh`（默认）或 `en`。其他语言值返回 400，未登录返回 401，令牌缺少 `read` 返回 403，故障不存在返回 404。

| 字段          | 含义                                                                                  |
| ------------- | ------------------------------------------------------------------------------------- |
| `markdown`    | 完整 Markdown 字符串，可直接保存为 UTF-8 文本                                         |
| `generatedAt` | 报告生成时间，Unix 毫秒                                                               |
| `durationMs`  | 故障持续毫秒数，最小值为 0                                                            |
| `truncated`   | `samples`、`deliveries`、`notes` 三个布尔值，分别表示该节是否因条数上限省略了较早记录 |

程序化下载时，通过环境变量提供包含 `read` 范围的令牌、服务地址和故障 ID。以下示例用 `jq` 提取英文报告。

```bash
curl --fail --silent --show-error \
  -H "Authorization: Bearer $PULSE_TOKEN" \
  "$PULSE_ORIGIN/api/incidents/$INCIDENT_ID/report?lang=en" \
  | jq -erj '.markdown' > "pulse-incident-$INCIDENT_ID.md"
```

## 数据边界

报告不包含监控配置、渠道配置、通知标题、正文、投递错误原文或同一聚合消息中的其他故障详情。管理员下载时也遵循这一规则。名称和自由文本按 Markdown 表格转义，换行保留为表格内换行。常见网址、心跳上报路径、Pulse 令牌及部分凭据写法会替换为 `…`。自动遮盖无法识别所有敏感信息。请勿在名称或备注中写入密钥，外发前请人工检查文件。

## English quick guide

Open **Incidents**, select an incident, then choose **Download report**. The report follows the console language. For English through the API, use `GET /api/incidents/:id/report?lang=en` and save the `markdown` field as UTF-8. Both options require `read` access.

Times are in UTC. Open and acknowledged incidents run through the export time. Resolved incidents use the recorded end time, including when notes or recovery notifications arrive later. The report shows up to 200 retained failed or degraded checks, 200 linked deliveries and 100 internal notes. Each section flags omitted records. Review names and internal notes before sharing. The report excludes notification content and configuration, and automatic masking can miss sensitive text.
