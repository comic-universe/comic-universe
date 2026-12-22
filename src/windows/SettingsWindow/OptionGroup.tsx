import { cn } from 'utils'

export interface Option<T extends string | number> {
  value: T
  label: string
}

/** A row of buttons where one is chosen: works the same with a mouse and on touch screens. */
export function OptionGroup<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled
}: {
  /** For screen readers: what is being chosen. */
  label: string
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 rounded-lg bg-foreground/5 p-1">
      {options.map((option) => {
        const chosen = option.value === value
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={chosen}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm transition-colors disabled:opacity-50 pointer-coarse:py-2.5',
              chosen
                ? 'bg-yellow-400 font-medium text-black'
                : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
