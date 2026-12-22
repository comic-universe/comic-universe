import { FC, ReactNode } from 'react'

/** One setting: its name and what it does on the left, the control on the right, or below when it doesn't fit. */
export const SettingRow: FC<{ label: string; description?: ReactNode; children: ReactNode }> = ({
  label,
  description,
  children
}) => (
  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-border/40 py-4 last:border-b-0">
    <div className="min-w-0 flex-[1_1_16rem]">
      <p className="text-sm font-medium">{label}</p>
      {description ? <div className="mt-1 text-xs text-muted-foreground">{description}</div> : null}
    </div>
    <div className="max-w-full">{children}</div>
  </div>
)
