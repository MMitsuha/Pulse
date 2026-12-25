import {
  useId,
  useState,
  type ReactNode,
  type ComponentProps,
  type ReactElement,
  cloneElement,
} from 'react'
import { LoaderCircle, AlertCircle, Inbox, Check, Copy } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { ApiError } from '../lib/api'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { cn } from '../lib/utils'

const errors: Record<string, [string, string]> = {
  telegram_settings: [
    '请先填写 HTTPS 来源、校验密钥并绑定用户',
    'Set HTTPS origin, webhook secret and bindings first',
  ],
  telegram_rejected: ['Telegram 拒绝了设置，请检查机器人与地址', 'Telegram rejected this webhook'],
  agent_missing: ['找不到服务器，请核对 ID', 'Unknown agent ID'],
  invalid_manifest: ['YAML 格式或资源定义不正确', 'Invalid YAML or resource definition'],
  preview_stale: ['监控配置已变化，请重新预览', 'Settings changed. Preview again.'],
  manifest_conflict: ['资源标识重复或冲突', 'Resource key is already bound'],
  template_name_taken: ['此模板名称已被使用', 'This template name is already in use'],
  probe_region_taken: ['该监控已有同名地域', 'This region already exists for the monitor'],
  probe_limit: ['每个监控最多添加 32 个地域', 'Up to 32 regions per monitor'],
  probe_unsupported: ['该监控类型不支持地域探针', 'Regional probes do not support this monitor type'],
  dependency_missing: ['上游监控不存在，请重新选择', 'An upstream monitor no longer exists'],
  dependency_self: ['不能依赖自身', 'A monitor cannot depend on itself'],
  dependency_duplicate: ['请勿重复选择同一上游监控', 'Remove duplicate upstream monitors'],
  dependency_cycle: [
    '此设置会形成循环依赖，请检查上下游关系',
    'These dependencies would create a cycle',
  ],
  monitor_in_dependency: [
    '其他监控依赖此服务，请先移除依赖关系',
    'Remove downstream references before deleting this monitor',
  ],
  private_access_admin: [
    '仅管理员可调整地址权限或修改受限目标',
    'Only admins can change address permissions or restricted targets',
  ],
  invalid_escalation: [
    '每个升级步骤都要选择渠道，持续秒数需递增',
    'Choose channels for every step and use increasing delays',
  ],
  invalid_fallback: ['备用渠道不能与主渠道或升级渠道重复', 'Choose a different fallback channel'],
  invalid_policy: ['通知策略不存在', 'Notification policy not found'],
  invalid_template: ['通知模板不存在', 'Notification template not found'],
  empty_notification: ['标题和正文不能同时为空', 'The title and body cannot both be empty'],
  invalid_expression: ['模板只支持使用双花括号引用变量', 'Use only variables in double braces'],
  unknown_variable: ['模板包含未定义变量', 'Unknown template variable'],
  in_use: ['此项目仍在使用，请先解除关联', 'Remove references before deleting this item'],
  invalid_channel_proxy: [
    '代理地址无效。仅支持 HTTP 或 HTTPS 来源，带凭据时须使用 HTTPS。',
    'Use an HTTP or HTTPS proxy origin. Credentials require HTTPS.',
  ],
  invalid_channel_ca: [
    '请为 HTTPS 或 SMTP 目标提供有效的 PEM 证书。',
    'Provide a valid PEM certificate for an HTTPS or SMTP destination.',
  ],
  channel_target_missing: ['该插件未声明网络目标。', 'The provider has no declared network target.'],
  channel_unavailable: ['渠道已禁用或插件不可用', 'Channel disabled or plugin unavailable'],
  incident_not_active: ['故障状态已更改，请刷新', 'Incident state has changed. Refresh to continue.'],
  monitor_in_rule: [
    '此监控被告警规则引用，请先修改关联规则',
    'Update the alert rules referencing this monitor before deleting it',
  ],
  scheduler_unavailable: ['调度器已停用，请先在插件页启用', 'Enable the scheduler plugin first'],
  provider_unavailable: ['检测插件不可用，请先在插件页启用', 'Enable the provider plugin first'],
  invalid_json: ['JSON 格式不正确', 'Invalid JSON'],
  invalid_field: ['请检查字段值', 'Check this field'],
  required: ['缺少必填字段', 'A required field is missing'],
  maintenance_conflict: [
    '其他人已修改维护时段，请重新打开监控核对计划。',
    'The maintenance schedule has changed. Reopen the monitor to review it.',
  ],
  maintenance_limit: [
    '有监控已达到 50 个维护时段上限，请先清理过期时段。',
    'A monitor has 50 maintenance windows. Remove expired windows first.',
  ],
  window_expired: ['维护时段已结束，请修改时间。', 'This maintenance window has already ended.'],
  invalid_window: ['结束时间必须晚于开始时间', 'End must be after start'],
  invalid_monitor_config: ['监控配置不正确', 'Invalid monitor settings'],
  destination_changed: [
    '目标已更改，请重新填写或清除关联的凭据和请求内容',
    'Destination changed. Re-enter or clear linked credentials and request data',
  ],
  monitor_suspended: ['已暂停或正在维护的服务无法检测', 'Checks are suspended for this monitor'],
  login_failed: ['用户名或密码不正确', 'Incorrect username or password'],
  already_initialized: ['此实例已初始化，请刷新后登录', 'Already set up. Refresh to sign in.'],
  invalid_setup_code: ['初始化代码不正确', 'Incorrect setup code'],
  rate_limited: ['尝试次数过多，请稍后再试', 'Too many attempts. Try again later.'],
  forbidden: ['当前账户没有此操作的权限', 'Your account does not have permission'],
  unauthorized: ['请重新登录', 'Please sign in again'],
  invalid_input: ['请检查填写的内容', 'Check your input'],
  conflict: ['数据已更改，请刷新后重试', 'Data has changed. Refresh to continue.'],
  protected_plugin: ['此插件是运行所必需的', 'This plugin is required at runtime'],
  plugin_change_failed: ['插件变更失败，已尝试恢复原配置', 'Plugin change failed. Rollback attempted.'],
  not_found: ['未找到该记录', 'Record not found'],
  username_taken: ['用户名已存在', 'Username already taken'],
  internal_error: ['服务内部错误，请查看日志', 'Server error. Check the logs.'],
  origin_denied: ['请求来源与服务配置不符', 'Request origin does not match the server'],
}
export function Failure({ error }: { error: unknown }) {
  const { t } = useI18n()
  if (!error) return null
  const msg =
    error instanceof ApiError
      ? errors[error.message]
        ? t(...errors[error.message])
        : error.message.replaceAll('_', ' ')
      : t('连接失败，请稍后重试', 'Connection failed. Try again later.')
  return (
    <div
      role="alert"
      className="row rounded-md bg-[var(--danger-bg)] px-3 py-2 text-[13px] text-destructive"
    >
      <AlertCircle size={16} />
      <span className="break-words">
        {msg}
        {error instanceof ApiError && error.field ? ' · ' + error.field : ''}
      </span>
    </div>
  )
}
export function Loading() {
  const { t } = useI18n()
  return (
    <div role="status" className="row justify-center p-10 text-muted-foreground">
      <LoaderCircle size={18} className="animate-spin" />
      {t('加载中', 'Loading')}
    </div>
  )
}
export function Empty({
  icon,
  title,
  description,
  children,
}: {
  icon?: ReactNode
  title: string
  description?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
      <div className="mb-1 grid size-10 place-items-center rounded-xl border bg-sidebar text-muted-foreground [&_svg]:size-5">
        {icon ?? <Inbox />}
      </div>
      <h3 className="font-medium">{title}</h3>
      {description && <p className="subtle max-w-sm">{description}</p>}
      {children && <div className="mt-2">{children}</div>}
    </div>
  )
}
export function Heading({
  title,
  description,
  children,
}: {
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="spread gap-4">
      <div className="min-w-0">
        <h1 className="break-words text-[26px] font-semibold tracking-tight">{title}</h1>
        {description && <div className="subtle mt-1">{description}</div>}
      </div>
      <div className="row flex-wrap">{children}</div>
    </header>
  )
}
export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode
  hint?: ReactNode
  children: ReactElement<{ id?: string }>
  className?: string
}) {
  const id = useId()
  return (
    <div className={cn('grid min-w-0 gap-1.5', className)}>
      <label htmlFor={children.props.id ?? id} className="text-[13px] font-medium">
        {label}
      </label>
      {cloneElement(children, { id: children.props.id ?? id })}
      {hint && <span className="text-xs leading-5 text-muted-foreground">{hint}</span>}
    </div>
  )
}
export function CheckBox({
  checked,
  onChange,
  children,
  disabled,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <label className="row cursor-pointer text-[13px] leading-5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
      />
      {children}
    </label>
  )
}
export function Modal({
  title,
  description,
  onClose,
  children,
  wide = false,
  fixedActions = false,
}: {
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  fixedActions?: boolean
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className={cn(
          'max-h-[90dvh] overflow-y-auto p-5 sm:p-6',
          wide && 'sm:max-w-2xl',
          fixedActions && 'flex flex-col gap-0 overflow-hidden p-0 sm:p-0',
        )}
      >
        <DialogHeader
          className={cn('pr-6 text-left', fixedActions && 'shrink-0 border-b py-4 pr-12 pl-4 sm:pl-5')}
        >
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={!description ? 'sr-only' : ''}>
            {description ?? title}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}
export function FormActions({
  onClose,
  pending,
  disabled,
  label,
  danger = false,
  className,
}: {
  onClose: () => void
  pending?: boolean
  disabled?: boolean
  label?: string
  danger?: boolean
  className?: string
}) {
  const { t } = useI18n()
  return (
    <div className={cn('row mt-1 justify-end border-t pt-4', className)}>
      <Button type="button" variant="outline" onClick={onClose}>
        {t('取消', 'Cancel')}
      </Button>
      <Button variant={danger ? 'destructive' : 'default'} disabled={pending || disabled} type="submit">
        {pending && <LoaderCircle className="animate-spin" />}
        {label ?? t('保存', 'Save')}
      </Button>
    </div>
  )
}
export function CopyValue({ value }: { value: string }) {
  const [ok, setOk] = useState(false)
  const { t } = useI18n()
  return (
    <div className="row rounded-md border bg-muted px-3 py-2">
      <input
        className="min-w-0 flex-1 font-mono text-xs"
        value={value}
        readOnly
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t('复制', 'Copy')}
        onClick={async (e) => {
          const input = e.currentTarget.parentElement?.querySelector('input')
          try {
            await navigator.clipboard.writeText(value)
            setOk(true)
          } catch {
            input?.select()
            setOk(document.execCommand('copy'))
          }
        }}
      >
        {ok ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}
export function PageTabs({
  value,
  items,
  onChange,
}: {
  value: string
  items: [string, string, string?][]
  onChange: (v: string) => void
}) {
  return (
    <div className="page-tabs flex overflow-x-auto border-b">
      {items.map(([id, label, compact]) => (
        <button
          type="button"
          key={id}
          aria-pressed={value === id}
          aria-label={compact ? label : undefined}
          onClick={() => onChange(id)}
          className={cn(
            'shrink-0 border-b-2 pb-3 font-medium text-muted-foreground hover:text-foreground',
            value === id ? 'border-primary text-foreground' : 'border-transparent',
          )}
        >
          {compact ? (
            <>
              <span className="sm:hidden">{compact}</span>
              <span className="hidden sm:inline">{label}</span>
            </>
          ) : (
            label
          )}
        </button>
      ))}
    </div>
  )
}
export function IconButton({
  label,
  children,
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" title={label} aria-label={label} {...props}>
      {children}
    </Button>
  )
}
