import { FC, ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { openAppLink, type AppLink } from 'services'

/** Opens one of the project's pages in the browser. */
export const LinkButton: FC<{ link: AppLink; icon: ReactNode; label: string; hint: string }> = ({
  link,
  icon,
  label,
  hint
}) => (
  <button
    type="button"
    onClick={() => void openAppLink(link).catch((error) => console.warn('[about]', error))}
    className="flex items-start gap-3 rounded-lg border border-border/60 p-3 text-left transition-colors hover:border-yellow-400/60 hover:bg-foreground/5"
  >
    <span className="mt-0.5 text-yellow-400">{icon}</span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium">{label}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
    </span>
    <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
  </button>
)
