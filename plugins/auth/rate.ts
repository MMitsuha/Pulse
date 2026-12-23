import { Problem } from '@pulse/sdk'
export class LoginLimiter {
  private entries = new Map<string, { count: number; until: number }>()
  constructor(
    private limit = 8,
    private windowMs = 60_000,
  ) {}
  attempt(ip: string, now = Date.now()) {
    let item = this.entries.get(ip)
    if (!item || item.until <= now) {
      if (this.entries.size >= 10000) {
        for (const [id, bucket] of this.entries) if (bucket.until <= now) this.entries.delete(id)
        if (this.entries.size >= 10000) throw new Problem(429, 'rate_limited')
      }
      item = { count: 0, until: now + this.windowMs }
      this.entries.set(ip, item)
    }
    if (++item.count > this.limit) throw new Problem(429, 'rate_limited')
  }
  reset(ip: string) {
    this.entries.delete(ip)
  }
}
