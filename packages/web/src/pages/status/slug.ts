import { pinyin } from 'pinyin-pro'
import { statusSlugMaxLength } from '@pulse/types'

/** While editing, retain the separator the user has just typed before the next word. */
export function statusSlug(value: string, editing = false) {
  const normalized = value.normalize('NFKD').replace(/\p{M}+/gu, '')
  const latin = /\p{Script=Han}/u.test(normalized)
    ? pinyin(normalized, { toneType: 'none', nonZh: 'consecutive', separator: '-', v: true })
    : normalized
  const slug = latin
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, statusSlugMaxLength)
  return editing ? slug : slug.replace(/-$/, '')
}
