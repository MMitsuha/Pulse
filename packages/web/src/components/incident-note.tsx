import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { MessageSquarePlus } from 'lucide-react'
import { invalidate, request } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Button } from './ui/button'
import { Failure, Field } from './common'

export function IncidentNote({ id }: { id: string }) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<string>()
  const save = useMutation({
    mutationFn: (text: string) => request('/incidents/' + id + '/notes', 'POST', { text }),
    async onSuccess() {
      await invalidate('/incidents/' + id, '/audit')
      setDraft(undefined)
    },
  })
  if (draft === undefined)
    return (
      <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setDraft('')}>
        <MessageSquarePlus />
        {t('添加备注', 'Add note')}
      </Button>
    )
  return (
    <form
      className="stack gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (draft.trim() && !save.isPending) save.mutate(draft.trim())
      }}
    >
      <Field
        label={t('内部备注', 'Internal note')}
        hint={t(
          '有读取权限的用户可见，复盘报告会包含备注。不会发送通知。',
          'Visible to readers and included in incident reports. No notification will be sent.',
        )}
      >
        <textarea
          required
          autoFocus
          className="control min-h-24"
          maxLength={2000}
          value={draft}
          disabled={save.isPending}
          onChange={(e) => setDraft(e.target.value)}
        />
      </Field>
      <Failure error={save.error} />
      <div className="row justify-end">
        <span className="mr-auto text-xs text-muted-foreground">{draft.length} / 2000</span>
        <Button
          variant="outline"
          type="button"
          size="sm"
          disabled={save.isPending}
          onClick={() => {
            save.reset()
            setDraft(undefined)
          }}
        >
          {t('取消', 'Cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={!draft.trim() || save.isPending}>
          {t('保存备注', 'Save note')}
        </Button>
      </div>
    </form>
  )
}
