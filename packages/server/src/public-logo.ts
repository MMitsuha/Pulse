import { crc32 } from 'node:zlib'
import { Problem } from '@pulse/sdk'
import { statusLogoBytes, statusLogoMaxSide, statusLogoPrefix } from '@pulse/types'

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const keep = new Set(['IHDR', 'PLTE', 'tRNS', 'sRGB', 'cHRM', 'gAMA', 'IDAT', 'IEND'])

// Keep only static PNG image data, palette and colour information. Discard text,
// EXIF and other metadata instead of publishing arbitrary contents of the upload.
export function publicLogo(logo: string): string {
  if (!logo) return ''
  const invalid = new Problem(400, 'invalid_logo', 'logo')
  const bytes = Buffer.from(logo.slice(statusLogoPrefix.length), 'base64')
  if (
    bytes.length > statusLogoBytes ||
    statusLogoPrefix + bytes.toString('base64') !== logo ||
    !bytes.subarray(0, 8).equals(signature)
  )
    throw invalid
  const chunks = [signature]
  let pixels = false
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset)
    const end = offset + 12 + length
    const kind = bytes.toString('latin1', offset + 4, offset + 8)
    if (end > bytes.length || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4))
      throw invalid
    if (offset === 8) {
      if (kind !== 'IHDR' || length !== 13) throw invalid
      const w = bytes.readUInt32BE(16),
        h = bytes.readUInt32BE(20)
      if (!w || !h || w > statusLogoMaxSide || h > statusLogoMaxSide) throw invalid
    } else if (kind === 'IHDR') throw invalid
    if (kind === 'IDAT' && length > 0) pixels = true
    if (keep.has(kind)) chunks.push(bytes.subarray(offset, end))
    if (kind === 'IEND') {
      if (length || !pixels || end !== bytes.length) throw invalid
      return statusLogoPrefix + Buffer.concat(chunks).toString('base64')
    }
    offset = end
  }
  throw invalid
}
