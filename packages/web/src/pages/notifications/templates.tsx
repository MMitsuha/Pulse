import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Eye, FileText, Plus, Pencil, Trash2 } from 'lucide-react'
import {
  notificationScenarios,
  templateVariables,
  type NotificationTemplate as Template,
  type Monitor,
} from '@pulse/types'
import { canKeepData, useData, request, useUser, invalidate } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import {
  CheckBox,
  Field,
  Modal,
  Failure,
  Empty,
  FormActions,
  IconButton,
  Loading,
} from '../../components/common'
import { DeleteItem } from '../../components/confirm'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'

type Preview = Pick<Template, 'title' | 'body'>

const formats: Record<Template['format'], [string, string]> = {
  text: ['纯文本', 'Plain text'],
  markdown: ['Markdown', 'Markdown'],
}

function ScenarioOptions() {
  const { t } = useI18n()
  const labels = {
    down: t('故障首报', 'Service down'),
    degraded: t('服务降级', 'Service degraded'),
    reminder: t('持续提醒', 'Reminder'),
    escalation: t('升级告警', 'Escalation'),
    recovery: t('自动恢复', 'Recovery'),
    resolved: t('手动解决', 'Manual resolution'),
  }
  return notificationScenarios.map((key) => (
    <option key={key} value={key}>
      {labels[key]}
    </option>
  ))
}

function MessagePreview({ title, body, lang }: Preview & { lang?: string }) {
  return (
    <section
      lang={lang}
      aria-live="polite"
      className="min-w-0 rounded-md border bg-muted p-4 text-[13px] leading-6 break-words"
    >
      <strong className="text-sm">{title}</strong>
      <p className="mt-2 whitespace-pre-wrap">{body}</p>
    </section>
  )
}

function BuiltInPreview({ close }: { close: () => void }) {
  const { t } = useI18n()
  const [scenario, setScenario] = useState('down')
  const [language, setLanguage] = useState('en')
  const [telegram, setTelegram] = useState(false)
  const { data, error } = useQuery({
    queryKey: ['/templates/preview', scenario, language, telegram],
    queryFn: () =>
      request<Preview>('/templates/preview', 'POST', {
        template: null,
        scenario,
        language,
        provider: telegram ? 'telegram' : undefined,
      }),
  })
  return (
    <Modal wide title={t('预览内置模板', 'Preview built-in template')} onClose={close}>
      <div className="grid-fields">
        <Field label={t('通知场景', 'Scenario')}>
          <select className="control" value={scenario} onChange={(e) => setScenario(e.target.value)}>
            <ScenarioOptions />
          </select>
        </Field>
        <Field label={t('通知语言', 'Notification language')}>
          <select className="control" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="en" lang="en">
              English
            </option>
            <option value="zh" lang="zh">
              中文
            </option>
          </select>
        </Field>
      </div>
      <CheckBox checked={telegram} onChange={setTelegram}>
        {t('预览 Telegram 格式', 'Preview Telegram format')}
      </CheckBox>
      {error ? (
        <Failure error={error} />
      ) : data ? (
        <MessagePreview {...data} lang={language} />
      ) : (
        <Loading />
      )}
      <p className="subtle">
        {t(
          '预览使用示例数据，不会发送消息。实际通知语言可在通知策略中设置。',
          'This preview uses sample data and sends no messages. Set the delivery language in the notification policy.',
        )}
      </p>
    </Modal>
  )
}

function TemplateEditor({ item, close }: { item?: Template; close: () => void }) {
  const { t, lang } = useI18n()
  const [telegram, setTelegram] = useState(false)
  const { data: monitors, error: monitorError } = useData<Monitor[]>('/monitors')
  const [monitor, setMonitor] = useState('')
  const [name, setName] = useState(item?.name ?? '')
  const [title, setTitle] = useState(item?.title ?? '[{{severity}}] {{monitor.name}} · {{status}}')
  const [body, setBody] = useState(item?.body ?? '{{message}}\n{{incident.duration}} · {{incident.id}}')
  const [format, setFormat] = useState(item?.format ?? 'text')
  const text = useRef<HTMLTextAreaElement>(null)
  const template = { name, title, body, format }
  const scenario = notificationScenarios.find((key) => key === monitor)
  const selected = monitor && !scenario ? monitors?.find((m) => m.id === monitor) : undefined
  const missing = !!monitor && !scenario && !selected
  const save = useMutation({
    mutationFn: () =>
      request(item ? '/templates/' + item.id : '/templates', item ? 'PUT' : 'POST', template),
    onSuccess: async () => {
      await invalidate('/templates')
      close()
    },
  })
  const preview = useMutation({
    mutationFn: () => {
      const variables = selected
        ? {
            'monitor.name': selected.name,
            'monitor.group': selected.group,
            status: selected.status,
            failures: String(selected.failures),
            severity: selected.severity,
            message: selected.message ?? '—',
          }
        : {}
      return request<Preview>('/templates/preview', 'POST', {
        template: { ...template, name: name || 'Preview' },
        provider: telegram ? 'telegram' : undefined,
        language: lang,
        scenario,
        variables,
      })
    },
  })
  function dismiss() {
    if (!save.isPending) close()
  }
  function resetPreview() {
    preview.reset()
    if (save.error) save.reset()
  }
  function append(key: string) {
    const el = text.current!
    const next = '{{' + key + '}}'
    const pos = el.selectionStart ?? body.length
    setBody(body.slice(0, pos) + next + body.slice(el.selectionEnd ?? pos))
    resetPreview()
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(pos + next.length, pos + next.length)
    })
  }
  return (
    <Modal
      wide
      title={item ? t('编辑模板', 'Edit template') : t('新建模板', 'New template')}
      onClose={dismiss}
    >
      <form
        className="min-w-0"
        aria-busy={save.isPending}
        onChange={resetPreview}
        onSubmit={(e) => {
          e.preventDefault()
          if (!save.isPending) save.mutate()
        }}
      >
        <fieldset className="stack" disabled={save.isPending}>
          <div className="grid-fields">
            <Field label={t('模板名称', 'Template name')}>
              <Input value={name} required maxLength={120} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t('格式', 'Format')}>
              <select
                value={format}
                className="control"
                onChange={(e) => setFormat(e.target.value as Template['format'])}
              >
                {Object.entries(formats).map(([key, label]) => (
                  <option key={key} value={key}>
                    {t(...label)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label={t('标题', 'Title')}>
            <Input required value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t('消息正文', 'Message body')}>
            <textarea
              ref={text}
              required
              className="control min-h-24 font-mono text-[13px]"
              maxLength={8000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </Field>
          <div>
            <span className="subtle">{t('点击变量插入正文', 'Insert a variable into the body')}</span>
            <div className="row mt-2 flex-wrap">
              {templateVariables.map((v) => (
                <button
                  key={v}
                  type="button"
                  className="chip font-mono hover:bg-accent"
                  onClick={() => append(v)}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
          <CheckBox checked={telegram} onChange={setTelegram}>
            {t('预览 Telegram 格式', 'Preview Telegram format')}
          </CheckBox>
          <div className="row">
            <select
              aria-label={t('预览监控', 'Preview monitor')}
              className="control flex-1"
              value={monitor}
              onChange={(e) => setMonitor(e.target.value)}
            >
              <option value="">{t('预览变量占位符', 'Preview with placeholders')}</option>
              <optgroup label={t('通知场景示例', 'Sample notifications')}>
                <ScenarioOptions />
              </optgroup>
              {missing && (
                <option value={monitor} disabled>
                  {t('监控不可用', 'Monitor unavailable')}
                </option>
              )}
              {monitors?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              type="button"
              disabled={missing || preview.isPending}
              onClick={() => preview.mutate()}
            >
              <Eye />
              {t('预览', 'Preview')}
            </Button>
          </div>
          {!missing && preview.data && <MessagePreview {...preview.data} />}
          <Failure error={save.error ?? preview.error ?? monitorError} />
          <FormActions onClose={dismiss} pending={save.isPending} />
        </fieldset>
      </form>
    </Modal>
  )
}
export function Templates() {
  const { t } = useI18n(),
    admin = useUser().role === 'admin'
  const { data, error } = useData<Template[]>('/templates')
  const [preview, setPreview] = useState(false)
  const [editing, setEditing] = useState<Template | null>(),
    [remove, setRemove] = useState<Template>()
  if (!data || !canKeepData(error)) return error ? <Failure error={error} /> : <Loading />
  return (
    <div className="stack">
      <div className="spread">
        <p className="subtle">
          {t(
            '未指定模板时，Pulse 将使用内置消息格式。',
            'Pulse uses its built-in message when no template is selected.',
          )}
        </p>
        {admin && (
          <div className="row flex-wrap">
            <Button variant="outline" onClick={() => setPreview(true)}>
              <Eye />
              {t('预览内置模板', 'Preview built-in template')}
            </Button>
            <Button onClick={() => setEditing(null)}>
              <Plus />
              {t('新建模板', 'New template')}
            </Button>
          </div>
        )}
      </div>
      <Failure error={error} />
      {!data.length ? (
        <Empty icon={<FileText />} title={t('尚无自定义模板', 'No custom templates')} />
      ) : (
        <div className="panel divide-y">
          {data.map((item) => (
            <div className="spread p-4" key={item.id}>
              <div className="min-w-0">
                <div className="row">
                  <h3 className="truncate font-semibold" title={item.name}>
                    {item.name}
                  </h3>
                  <span className="chip shrink-0">{t(...formats[item.format])}</span>
                </div>
                <p className="subtle mt-1 truncate" title={item.title}>
                  {item.title}
                </p>
              </div>
              {admin && (
                <div className="row">
                  <IconButton
                    label={t('编辑模板', 'Edit template') + ' · ' + item.name}
                    onClick={() => setEditing(item)}
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label={t('删除模板', 'Delete template') + ' · ' + item.name}
                    onClick={() => setRemove(item)}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {preview && <BuiltInPreview close={() => setPreview(false)} />}
      {editing !== undefined && (
        <TemplateEditor item={editing ?? undefined} close={() => setEditing(undefined)} />
      )}
      {remove && (
        <DeleteItem
          path={'/templates/' + remove.id}
          name={remove.name}
          onClose={() => setRemove(undefined)}
        />
      )}
    </div>
  )
}
