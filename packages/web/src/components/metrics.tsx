import type { LucideIcon } from 'lucide-react'
export type Summary = [string, string | number, LucideIcon, string?]
export function Metrics({ items }: { items: Summary[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      {items.map(([label, value, Icon, color]) => (
        <article key={label} className="panel flex flex-col justify-between gap-3 p-4 sm:p-5">
          <div className="spread gap-1">
            <h2 className="text-[13px] font-medium text-muted-foreground">{label}</h2>
            <Icon size={17} style={{ color: color ?? 'var(--muted-foreground)' }} />
          </div>
          <p className="text-[25px] leading-none font-semibold tracking-tight sm:text-[30px]">{value}</p>
        </article>
      ))}
    </div>
  )
}
