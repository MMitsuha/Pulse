import { downloadFile } from '../../lib/download'
import { useState } from 'react'
import { Download, FileLock2, HardDriveUpload, LoaderCircle, Upload } from 'lucide-react'
import { CheckBox, Failure, Field, FormActions, Modal } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { ApiError, invalidate, request } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { Success, useSubmission } from './common'

interface Restored {
  agents?: number
  monitors: number
  heartbeats: number
  channels: number
  templates: number
  rules: number
  policies: number
  pages: number
  plugins: number
  restartRequired: boolean
}

function BackupError({ error }: { error: unknown }) {
  const { t } = useI18n()
  if (!(error instanceof ApiError)) return <Failure error={error} />
  const errors: Record<string, string> = {
    backup_restore_failed: t(
      '写入失败。请检查目标实例的数据库状态，再确认数据后重试。',
      'The restore failed. Check the destination database and its contents before trying again.',
    ),
    invalid_backup: t(
      '口令不正确，或文件已损坏、与此版本不兼容。',
      'The passphrase is incorrect or the file is damaged or incompatible.',
    ),
    backup_busy: t(
      '另一项备份或恢复正在进行，请稍后重试。',
      'A backup or restore is already running. Try again shortly.',
    ),
    backup_source_invalid: t(
      '无法读取源配置，请检查实例主密钥和数据。',
      'Source configuration could not be read. Check the instance master key and data.',
    ),
    backup_plugin_unavailable: t(
      '有插件或提供方不可用。请核对目标实例的可信插件列表。',
      'A plugin or provider is unavailable. Check the installed trusted plugins on the destination.',
    ),
    backup_reference_invalid: t(
      '配置中有失效的关联。请在源实例检查规则、策略和状态页。',
      'Some references are missing. Check rules, policies and status pages on the source instance.',
    ),
    backup_target_not_empty: t(
      '此实例已有业务数据或自定义插件设置。请使用刚初始化的空实例。',
      'This instance contains data or saved plugin settings. Restore to a freshly initialized instance.',
    ),
    backup_too_large: t(
      '备份超出大小限制。请使用数据库和实例主密钥进行整机迁移。',
      'The backup exceeds the size limit. Use the database and instance master key for a full migration.',
    ),
  }
  const code =
    error.status === 413
      ? 'backup_too_large'
      : error.message === 'invalid_input'
        ? 'invalid_backup'
        : error.message
  return <Failure error={errors[code] ? new ApiError(error.status, errors[code]) : error} />
}

function download(backup: unknown) {
  downloadFile(
    new Blob([JSON.stringify(backup)], { type: 'application/json' }),
    'pulse-config-' + new Date().toISOString().replaceAll(':', '-') + '.json',
  )
}

function BackupDialog({
  restoring,
  onClose,
  done,
}: {
  restoring: boolean
  onClose: () => void
  done: (status: Restored | 'exported') => void
}) {
  const { t } = useI18n()
  const action = useSubmission()
  const [authorized, setAuthorized] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const close = () => {
    if (!action.pending) onClose()
  }
  const title = restoring
    ? t('恢复备份', 'Restore backup')
    : t('导出加密备份', 'Export encrypted backup')
  return (
    <Modal
      onClose={close}
      title={title}
      description={
        restoring
          ? t(
              '仅可恢复到已初始化的空实例。已发布的状态页会立即公开。',
              'Only an initialized, empty instance can accept a restore. Published status pages will become public immediately.',
            )
          : t(
              '设置独立的备份口令，和文件分开保管。口令丢失后无法找回。',
              'Choose a separate backup passphrase and store it separately from the file. Lost passphrases cannot be recovered.',
            )
      }
    >
      <form
        className="stack"
        onSubmit={action.submit(async (fields, form) => {
          const passphrase = String(fields.get('passphrase'))
          if (passphrase.trim().length < 12)
            throw new ApiError(
              400,
              t(
                '去除首尾空格后，口令至少需要 12 个字符。',
                'Use at least 12 characters excluding leading and trailing spaces.',
              ),
            )
          if (!restoring) {
            if (passphrase !== fields.get('repeat'))
              throw new ApiError(400, t('两次输入的口令不一致', 'Passphrases do not match'))
            const backup = await request('/backup/export', 'POST', { passphrase })
            form.reset()
            download(backup)
            done('exported')
            void invalidate('/audit')
            return
          }
          const file = fields.get('file')
          if (!(file instanceof File) || !file.size || !confirm || !authorized)
            throw new ApiError(400, 'invalid_backup')
          if (file.size > 2_001_024) throw new ApiError(413, 'backup_too_large')
          let backup: unknown
          try {
            backup = JSON.parse(await file.text())
          } catch {
            throw new ApiError(400, 'invalid_backup')
          }
          if (
            !backup ||
            typeof backup !== 'object' ||
            !('format' in backup) ||
            backup.format !== 'pulse-config'
          )
            throw new ApiError(400, 'invalid_backup')
          const status = await request<Restored>('/backup/restore', 'POST', {
            backup,
            passphrase,
            confirm,
            authorized,
          })
          form.reset()
          done(status)
          void invalidate(
            '/monitors',
            '/overview',
            '/history',
            '/rules',
            '/policies',
            '/channels',
            '/templates',
            '/status-pages',
            '/public/status/',
            '/plugins',
            '/audit',
          )
        })}
      >
        <fieldset className="stack" disabled={action.pending}>
          {restoring && (
            <Field label={t('加密备份文件', 'Encrypted backup file')}>
              <Input
                type="file"
                name="file"
                required
                accept=".json,application/json"
                className="h-auto py-2 file:mr-3 file:rounded file:bg-muted file:px-2"
                onChange={() => {
                  setConfirm(false)
                  setAuthorized(false)
                }}
              />
            </Field>
          )}
          <Field
            label={t('备份口令', 'Backup passphrase')}
            hint={!restoring ? t('请使用 12 至 256 个字符。', 'Use 12 to 256 characters.') : undefined}
          >
            <Input
              name="passphrase"
              type="password"
              required
              minLength={12}
              maxLength={256}
              autoComplete="off"
            />
          </Field>
          {!restoring && (
            <Field label={t('确认备份口令', 'Confirm passphrase')}>
              <Input
                name="repeat"
                type="password"
                required
                minLength={12}
                maxLength={256}
                autoComplete="off"
              />
            </Field>
          )}
          {restoring && (
            <>
              <CheckBox checked={authorized} onChange={setAuthorized}>
                {t(
                  '我已获准监控备份中的全部目标。',
                  'I have permission to monitor every target in this backup.',
                )}
              </CheckBox>
              <CheckBox checked={confirm} onChange={setConfirm}>
                {t(
                  '我信任此文件的来源，确认将配置和凭据恢复到当前实例。',
                  'I trust the source of this file and confirm restoring its configuration and credentials to this instance.',
                )}
              </CheckBox>
            </>
          )}
        </fieldset>
        <BackupError error={action.error} />
        {restoring ? (
          <div className="row justify-end border-t pt-4">
            <Button type="button" variant="outline" onClick={close} disabled={action.pending}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="submit" disabled={!authorized || !confirm || action.pending}>
              {action.pending && <LoaderCircle className="animate-spin" />}
              {t('确认恢复', 'Confirm restore')}
            </Button>
          </div>
        ) : (
          <FormActions
            onClose={close}
            pending={action.pending}
            label={t('加密并下载', 'Encrypt and download')}
          />
        )}
      </form>
    </Modal>
  )
}

function RestoreSummary({ data }: { data: Restored }) {
  const { t } = useI18n()
  const counts = [
    ...(data.agents ? [[t('服务器', 'Servers'), data.agents]] : []),
    [t('监控', 'Monitors'), data.monitors],
    [t('通知渠道', 'Channels'), data.channels],
    [t('模板', 'Templates'), data.templates],
    [t('告警规则', 'Rules'), data.rules],
    [t('通知策略', 'Policies'), data.policies],
    [t('状态页', 'Status pages'), data.pages],
    [t('插件设置', 'Plugin settings'), data.plugins],
  ]
  return (
    <Success>
      <p className="font-semibold">{t('配置已恢复', 'Configuration restored')}</p>
      <p className="my-1">{counts.map(([name, n]) => name + ' ' + n).join(' · ')}</p>
      <p>
        {data.restartRequired
          ? t('请先重启 Pulse，使插件设置生效。', 'Restart Pulse first to apply plugin settings.')
          : t('无需重启 Pulse。', 'No restart is required.')}
      </p>
      {data.heartbeats > 0 && (
        <p>
          {t(
            '请在每个心跳监控的「配置」中轮换上报密钥，并更新上报端。',
            'Rotate each heartbeat key in the monitor configuration and update the sending client.',
          )}
        </p>
      )}
      {!!data.agents && (
        <p>
          {t(
            '请在「服务器」中为每台已恢复的服务器轮换令牌，并更新 Pulse Agent 配置。',
            'Rotate each restored server token under Servers and update the Pulse Agent configuration.',
          )}
        </p>
      )}
      {data.monitors > 0 && (
        <p>
          {t(
            '所有监控已暂停。请核对目标和通知渠道，再手动恢复监控。',
            'All monitors are paused. Verify targets and notification channels before resuming them manually.',
          )}
        </p>
      )}
    </Success>
  )
}

export function Backups() {
  const { t } = useI18n()
  const [mode, setMode] = useState<'export' | 'restore'>()
  const [status, setStatus] = useState<Restored | 'exported'>()
  return (
    <section className="stack gap-5">
      {status === 'exported' ? (
        <Success>
          {t(
            '已发起加密文件下载，请妥善保管口令。',
            'Encrypted download started. Keep the passphrase safe.',
          )}
        </Success>
      ) : (
        status && <RestoreSummary data={status} />
      )}
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <article className="panel inset stack items-start">
          <FileLock2 size={23} className="text-[var(--chart)]" />
          <div>
            <h2 className="title">{t('加密备份', 'Encrypted backup')}</h2>
            <p className="subtle mt-2">
              {t(
                '使用独立口令加密配置和服务凭据。可以在使用不同主密钥的 Pulse 实例上恢复。',
                'Protect configuration and service credentials with a separate passphrase. Restore to another Pulse instance with a different master key.',
              )}
            </p>
          </div>
          <Button className="mt-auto" onClick={() => setMode('export')}>
            <Download />
            {t('导出加密备份', 'Export encrypted backup')}
          </Button>
        </article>
        <article className="panel inset stack items-start">
          <HardDriveUpload size={23} className="text-[var(--chart)]" />
          <div>
            <h2 className="title">{t('恢复到空实例', 'Restore to an empty instance')}</h2>
            <p className="subtle mt-2">
              {t(
                '仅接受可信来源的文件。恢复后所有监控将暂停，心跳密钥需重新生成。已有业务数据时无法恢复。',
                'Only use trusted files. Restored monitors start paused and heartbeat keys must be rotated. Existing data blocks a restore.',
              )}
            </p>
          </div>
          <Button variant="outline" className="mt-auto" onClick={() => setMode('restore')}>
            <Upload />
            {t('恢复备份', 'Restore backup')}
          </Button>
        </article>
      </div>
      <dl className="panel divide-y px-5">
        <div className="grid gap-1.5 py-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <dt className="font-medium">{t('备份范围', 'Included')}</dt>
          <dd className="subtle">
            {t(
              '监控与维护窗口、告警规则与通知策略、模板、渠道及凭据、插件设置、状态页。',
              'Monitors, maintenance windows, alert rules, notification policies, templates, channels, credentials, plugin settings and status pages.',
            )}
          </dd>
        </div>
        <div className="grid gap-1.5 py-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <dt className="font-medium">{t('排除项', 'Excluded')}</dt>
          <dd className="subtle">
            {t(
              '用户、会话、API 令牌、心跳密钥、历史记录、插件代码和实例主密钥。',
              'Users, sessions, API tokens, heartbeat keys, history, plugin code and the instance master key.',
            )}
          </dd>
        </div>
      </dl>
      {mode && (
        <BackupDialog
          restoring={mode === 'restore'}
          onClose={() => setMode(undefined)}
          done={(value) => {
            setStatus(value)
            setMode(undefined)
          }}
        />
      )}
    </section>
  )
}
