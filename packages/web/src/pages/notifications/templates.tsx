import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Eye, FileText, Plus, Pencil, Trash2 } from 'lucide-react'
import { templateVariables, type NotificationTemplate as Template, type Monitor } from '@pulse/types'
import { canKeepData, useData, request, useUser, invalidate } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { Field, Modal, Failure, Empty, FormActions, IconButton, Loading } from '../../components/common'
import { DeleteItem } from '../../components/confirm'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'

function TemplateEditor({ item, close }: { item?: Template; close: () => void }) {
  const { t } = useI18n()
  const { data: monitors } = useData<Monitor[]>('/monitors')
  const [monitor, setMonitor] = useState('')
  const [name, setName] = useState(item?.name ?? '')
  const [title, setTitle] = useState(item?.title ?? '[{{severity}}] {{monitor.name}} · {{status}}')
  const [body, setBody] = useState(item?.body ?? '{{message}}\n{{incident.duration}} · {{incident.id}}')
  const [format, setFormat] = useState(item?.format ?? 'text')
  const text = useRef<HTMLTextAreaElement>(null)
  const template = { name, title, body, format }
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
      const m = monitors?.find((m) => m.id === monitor)
      const variables = m
        ? {
            'monitor.name': m.name,
            status: m.status,
            failures: String(m.failures),
            severity: m.severity,
            message: m.message ?? '—',
          }
        : {}
      return request<{ title: string; body: string }>('/templates/preview', 'POST', {
        template: { ...template, name: name || 'Preview' },
        variables,
      })
    },
  })
  function append(key: string) {
    const el = text.current!
    const next = '{{' + key + '}}'
    const pos = el.selectionStart ?? body.length
    setBody(body.slice(0, pos) + next + body.slice(el.selectionEnd ?? pos))
    preview.reset()
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(pos + next.length, pos + next.length)
    })
  }
  return (
    <Modal
      wide
      title={item ? t('编辑模板', 'Edit template') : t('新建模板', 'New template')}
      onClose={close}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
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
              <option value="text">{t('纯文本', 'Plain text')}</option>
              <option value="markdown">Markdown</option>
            </select>
          </Field>
        </div>
        <Field label={t('标题', 'Title')}>
          <Input
            required
            value={title}
            maxLength={200}
            onChange={(e) => {
              setTitle(e.target.value)
              preview.reset()
            }}
          />
        </Field>
        <Field label={t('消息正文', 'Message body')}>
          <textarea
            ref={text}
            required
            className="control min-h-24 font-mono text-[13px]"
            maxLength={8000}
            value={body}
            onChange={(e) => {
              setBody(e.target.value)
              preview.reset()
            }}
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
        <div className="row">
          <select
            aria-label={t('预览监控', 'Preview monitor')}
            className="control flex-1"
            value={monitor}
            onChange={(e) => {
              setMonitor(e.target.value)
              preview.reset()
            }}
          >
            <option value="">{t('预览变量占位符', 'Preview with placeholders')}</option>
            {monitors?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            type="button"
            disabled={preview.isPending}
            onClick={() => preview.mutate()}
          >
            <Eye />
            {t('预览', 'Preview')}
          </Button>
        </div>
        {preview.data && (
          <section className="rounded-md border bg-muted p-3 text-[13px] break-words">
            <strong>{preview.data.title}</strong>
            <p className="mt-2 whitespace-pre-wrap">{preview.data.body}</p>
          </section>
        )}
        <Failure error={save.error ?? preview.error} />
        <FormActions onClose={close} pending={save.isPending} />
      </form>
    </Modal>
  )
}
export function Templates() {
  const { t } = useI18n(),
    admin = useUser().role === 'admin'
  const { data, error } = useData<Template[]>('/templates')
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
          <Button onClick={() => setEditing(null)}>
            <Plus />
            {t('新建模板', 'New template')}
          </Button>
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
                  <h3 className="truncate font-semibold">{item.name}</h3>
                  <span className="chip">{item.format}</span>
                </div>
                <p className="subtle mt-1 truncate">{item.title}</p>
              </div>
              {admin && (
                <div className="row">
                  <IconButton label={t('编辑模板', 'Edit template')} onClick={() => setEditing(item)}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={t('删除模板', 'Delete template')} onClick={() => setRemove(item)}>
                    <Trash2 />
                  </IconButton>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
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
