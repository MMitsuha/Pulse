import { useMutation } from '@tanstack/react-query'
import { request, invalidate } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Modal, Failure, FormActions } from './common'
export function DeleteItem({
  path,
  name,
  onClose,
}: {
  path: string
  name: string
  onClose: () => void
}) {
  const { t } = useI18n()
  const remove = useMutation({
    mutationFn: () => request(path, 'DELETE'),
    onSuccess: async () => {
      await invalidate('/' + path.split('/')[1])
      onClose()
    },
  })
  return (
    <Modal title={t('确认删除', 'Confirm deletion')} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          remove.mutate()
        }}
      >
        <p className="break-words">
          {t('确定删除「' + name + '」？删除后无法恢复。', 'Permanently delete “' + name + '”?')}
        </p>
        <Failure error={remove.error} />
        <FormActions onClose={onClose} danger pending={remove.isPending} label={t('删除', 'Delete')} />
      </form>
    </Modal>
  )
}
