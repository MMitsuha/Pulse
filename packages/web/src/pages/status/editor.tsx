import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ImagePlus, Trash2 } from 'lucide-react'
import {
  statusLogoBytes,
  statusLogoMaxSide,
  statusLogoPrefix,
  type StatusPage,
  type StatusPageInput,
} from '@pulse/types'
import { CheckBox, Field, FormActions, IconButton, Modal } from '../../components/common'
import { ApiError, invalidate, request } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { PageMark, StatusError } from './common'
import { AddressFields } from './address-fields'
import { statusSlug } from './slug'
import { invalidWindow, NoticeFields, ServiceFields } from './fields'

const initial: StatusPageInput = {
  title: '',
  slug: '',
  description: '',
  themeColor: '#0d9488',
  logo: '',
  published: false,
  services: [],
  notices: [],
}

async function loadLogo(file: File) {
  const invalid = new ApiError(400, 'invalid_logo')
  if (file.type !== 'image/png' || file.size > statusLogoBytes || file.size < 24) throw invalid
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  if (
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(16) > statusLogoMaxSide ||
    header.getUint32(20) > statusLogoMaxSide
  )
    throw invalid
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(invalid)
    reader.readAsDataURL(file)
  })
  if (!url.startsWith(statusLogoPrefix)) throw invalid
  const image = new Image()
  image.src = url
  await image.decode().catch(() => {
    throw invalid
  })
  return url
}

export function PageEditor({ page, onClose }: { page?: StatusPage; onClose: () => void }) {
  const { t } = useI18n()
  const [form, setForm] = useState<StatusPageInput>(page ?? initial)
  const patch = (changes: Partial<StatusPageInput>) => setForm((prev) => ({ ...prev, ...changes }))
  const upload = useMutation({ mutationFn: loadLogo, onSuccess: (logo) => patch({ logo }) })
  const save = useMutation({
    mutationFn: async () => {
      if (form.notices.some(invalidWindow)) throw new ApiError(400, 'invalid_window')
      return request<StatusPage>(
        page ? '/status-pages/' + page.id : '/status-pages',
        page ? 'PUT' : 'POST',
        { ...form, slug: statusSlug(form.slug), updatedAt: page?.updatedAt },
      )
    },
    onSuccess: async () => {
      await invalidate('/status-pages', '/public/status/')
      onClose()
    },
  })
  const errorCode = save.error instanceof ApiError ? save.error.message : undefined
  const taken = errorCode === 'slug_taken'
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!save.isPending && !upload.isPending) save.mutate()
  }
  const close = () => {
    if (!save.isPending) onClose()
  }
  return (
    <Modal
      wide
      fixedActions
      title={page ? t('编辑状态页', 'Edit status page') : t('新建状态页', 'New status page')}
      onClose={close}
    >
      <form className="flex min-h-0 flex-col" onSubmit={submit}>
        <div className="stack min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-5">
          <AddressFields
            title={form.title}
            slug={form.slug}
            page={page}
            taken={taken}
            onChange={(changes) => {
              if (
                taken &&
                changes.slug !== undefined &&
                statusSlug(changes.slug) !== statusSlug(form.slug)
              )
                save.reset()
              patch(changes)
            }}
          />
          <Field label={t('页面简介', 'Description')}>
            <textarea
              rows={2}
              maxLength={500}
              className="control"
              value={form.description}
              onChange={(e) => patch({ description: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto]">
            <div className="stack gap-1.5">
              <p className="text-[13px] font-medium">{t('品牌标志', 'Brand logo')}</p>
              <div className="row flex-wrap">
                <PageMark page={form} />
                <label className="row relative h-9 cursor-pointer rounded-md border px-3 text-[13px] font-medium hover:bg-accent focus-within:ring-2 focus-within:ring-ring">
                  <ImagePlus size={15} />
                  {form.logo ? t('更换图片', 'Replace image') : t('上传图片', 'Upload image')}
                  <input
                    type="file"
                    accept="image/png"
                    className="sr-only"
                    disabled={upload.isPending}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) upload.mutate(file)
                    }}
                  />
                </label>
                {form.logo && (
                  <IconButton
                    disabled={upload.isPending}
                    label={t('移除标志', 'Remove logo')}
                    onClick={() => {
                      patch({ logo: '' })
                      upload.reset()
                    }}
                  >
                    <Trash2 />
                  </IconButton>
                )}
              </div>
              <span className="text-xs text-muted-foreground">PNG · ≤ 128 KiB · ≤ 1024 × 1024 px</span>
              <StatusError error={upload.error} />
            </div>
            <Field label={t('主题色', 'Theme color')} className="content-start">
              <input
                type="color"
                className="h-10 w-28 cursor-pointer rounded-lg border bg-background p-1"
                value={form.themeColor}
                onChange={(e) => patch({ themeColor: e.target.value })}
              />
            </Field>
          </div>
          <ServiceFields services={form.services} onChange={(services) => patch({ services })} />
          <NoticeFields
            notices={form.notices}
            onChange={(notices) => {
              if (errorCode === 'invalid_window') save.reset()
              patch({ notices })
            }}
          />
          <div className="stack gap-1 rounded-lg border bg-sidebar p-3">
            <CheckBox checked={form.published} onChange={(published) => patch({ published })}>
              {t('公开发布', 'Publish publicly')}
            </CheckBox>
            <p className="subtle pl-6">
              {t(
                '发布后，任何人都可查看上述内容，以及服务历史、故障和维护时段。',
                'Once published, anyone can view this content, service history, incident times and maintenance windows.',
              )}
            </p>
          </div>
        </div>
        {save.error && !taken && (
          <div className="px-5 pb-3">
            <StatusError error={save.error} />
          </div>
        )}
        <FormActions
          className="mt-0 shrink-0 px-4 py-3 sm:px-5"
          onClose={close}
          pending={save.isPending || upload.isPending}
          label={
            form.published
              ? page?.published
                ? t('保存更改', 'Save changes')
                : t('保存并发布', 'Save and publish')
              : page?.published
                ? t('保存并下线', 'Save and unpublish')
                : t('保存草稿', 'Save draft')
          }
        />
      </form>
    </Modal>
  )
}
