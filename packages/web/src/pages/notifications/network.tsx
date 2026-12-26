import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { ChannelNetwork, ChannelNetworkView } from '@pulse/types'
import { ReservedAddresses, hasAddressAccess } from '../../components/reserved-addresses'
import { Field } from '../../components/common'
import { Input } from '../../components/ui/input'
import { useI18n } from '../../lib/i18n'

export function networkDraft(current?: ChannelNetworkView) {
  return {
    allowAll: hasAddressAccess(current),
    proxy: !!current?.hasProxy,
    customCa: !!current?.hasCa,
    storedProxy: !!current?.hasProxy,
    storedCa: !!current?.hasCa,
    proxyUrl: '',
    caPem: '',
  }
}
type Draft = ReturnType<typeof networkDraft>
export function validNetwork(d: Draft) {
  return (
    (!d.proxy || d.storedProxy || !!d.proxyUrl.trim()) && (!d.customCa || d.storedCa || !!d.caPem.trim())
  )
}
export function networkValues(d: Draft): ChannelNetwork {
  return {
    allowPrivate: d.allowAll,
    allowFakeIp: d.allowAll,
    allowReserved: d.allowAll,
    proxyUrl: d.proxy ? d.proxyUrl.trim() || undefined : null,
    caPem: d.customCa ? d.caPem.trim() || undefined : null,
  }
}
export function NetworkSettings({ draft, set }: { draft: Draft; set: (d: Draft) => void }) {
  const { t } = useI18n()
  const [open, expand] = useState(false)
  const id = useId()
  const patch = (v: Partial<Draft>) => set({ ...draft, ...v })
  const keep = t('留空保留原值', 'Leave blank to keep')
  const active = Number(draft.allowAll) + Number(draft.proxy) + Number(draft.customCa)
  const summary = active ? t('已启用 ' + active + ' 项', active + ' enabled') : t('默认', 'Default')
  return (
    <section className="min-w-0 border-t pt-3">
      <button
        className="row w-full justify-between rounded-sm py-1 text-[13px] font-medium"
        aria-controls={id}
        aria-expanded={open}
        type="button"
        onClick={() => expand(!open)}
      >
        {t('高级设置', 'Advanced settings')}
        <span className="row text-xs font-normal text-muted-foreground" aria-live="polite">
          {validNetwork(draft) ? summary : t('请补全设置', 'Incomplete settings')}
          <ChevronDown size={16} className={open ? 'rotate-180' : ''} />
        </span>
      </button>
      <div id={id} hidden={!open}>
        <ReservedAddresses checked={draft.allowAll} onChange={(allowAll) => patch({ allowAll })} />
        <div className="stack border-t pt-4">
          <div className="grid-fields">
            <Field label={t('代理服务器', 'Proxy server')}>
              <select
                className="control"
                value={draft.proxy ? 'custom' : 'direct'}
                onChange={(e) => patch({ proxy: e.target.value === 'custom' })}
              >
                <option value="direct">{t('直连（默认）', 'Direct (default)')}</option>
                <option value="custom">{t('自定义代理', 'Custom proxy')}</option>
              </select>
            </Field>
            <Field label={t('TLS 证书验证', 'TLS verification')}>
              <select
                className="control"
                value={draft.customCa ? 'custom' : 'system'}
                onChange={(e) => patch({ customCa: e.target.value === 'custom' })}
              >
                <option value="system">{t('系统信任库', 'System trust store')}</option>
                <option value="custom">{t('自定义 CA', 'Custom CA')}</option>
              </select>
            </Field>
          </div>
          {draft.proxy && (
            <Field
              label={t('代理地址', 'Proxy URL')}
              hint={t(
                '代理需支持 CONNECT。包含账号密码时必须使用 HTTPS。',
                'Requires CONNECT. Use HTTPS for proxies with credentials.',
              )}
            >
              <Input
                type="password"
                autoComplete="new-password"
                required={!draft.storedProxy}
                value={draft.proxyUrl}
                maxLength={4096}
                placeholder={draft.storedProxy ? keep : 'https://proxy.example.org:3128'}
                onChange={(e) => patch({ proxyUrl: e.target.value })}
              />
            </Field>
          )}
          {draft.customCa && (
            <Field
              label={t('CA 证书（PEM）', 'CA certificate (PEM)')}
              hint={t(
                '仅用于此渠道的目标证书验证，仍校验主机名。',
                'Trust only this CA for the destination. Hostname verification stays on.',
              )}
            >
              <textarea
                className="control min-h-28 font-mono text-xs"
                spellCheck={false}
                required={!draft.storedCa}
                maxLength={32768}
                placeholder={draft.storedCa ? keep : '-----BEGIN CERTIFICATE-----'}
                value={draft.caPem}
                onChange={(e) => patch({ caPem: e.target.value })}
              />
            </Field>
          )}
        </div>
      </div>
    </section>
  )
}
