import type { PulsePlugin } from '@pulse/sdk'
import { bark } from './notifier-bark'
import { dingtalk } from './notifier-dingtalk'
import { discord } from './notifier-discord'
import { email } from './notifier-email'
import { feishu } from './notifier-feishu'
import { gotify } from './notifier-gotify'
import { ntfy } from './notifier-ntfy'
import { telegram } from './notifier-telegram'
import { webhook } from './notifier-webhook'
import { wecom } from './notifier-wecom'

export const notifierPlugins: PulsePlugin[] = [
  telegram,
  discord,
  email,
  webhook,
  bark,
  ntfy,
  gotify,
  feishu,
  wecom,
  dingtalk,
]
