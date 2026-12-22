import { FC, ReactNode } from 'react'

/** A tab's content: its title, a line about it and its settings. */
export const SettingsSection: FC<{ title: string; lead?: string; children: ReactNode }> = ({
  title,
  lead,
  children
}) => (
  <section className="px-4 py-4 sm:px-6">
    <h3 className="text-base font-medium">{title}</h3>
    {lead ? <p className="mt-1 text-xs text-muted-foreground">{lead}</p> : null}
    <div className="mt-2">{children}</div>
  </section>
)
