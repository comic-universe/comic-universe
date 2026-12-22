import { FC } from 'react'
import { Check, X } from 'lucide-react'
import { cn } from 'utils'

/** One background to choose: its picture and name, and a way to remove the user's own. */
export const WallpaperTile: FC<{
  name: string
  preview: string
  chosen: boolean
  onChoose: () => void
  removeLabel?: string
  onRemove?: () => void
}> = ({ name, preview, chosen, onChoose, removeLabel, onRemove }) => (
  <div className="relative">
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      onClick={onChoose}
      className={cn(
        'relative block aspect-video w-full overflow-hidden rounded-lg ring-2 transition-shadow focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-yellow-400',
        chosen ? 'ring-yellow-400' : 'ring-border/60 hover:ring-foreground/40'
      )}
    >
      <img src={preview} alt="" className="size-full object-cover" />
      <span className="absolute inset-x-0 bottom-0 truncate bg-linear-to-t from-black/80 to-transparent px-2 pb-1.5 pt-5 text-left text-xs text-white">
        {name}
      </span>
      {chosen && (
        <span className="absolute left-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-yellow-400 text-black">
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      )}
    </button>
    {onRemove && (
      <button
        type="button"
        aria-label={removeLabel}
        title={removeLabel}
        onClick={onRemove}
        className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-black/60 text-white hover:bg-red-600 pointer-coarse:size-9"
      >
        <X className="size-3.5" />
      </button>
    )}
  </div>
)
