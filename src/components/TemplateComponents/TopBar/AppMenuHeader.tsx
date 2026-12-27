import { FC } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from 'components/ui/avatar'

interface AppMenuHeaderProps {
  profileName: string
  profileEmail: string
  avatarFallback: string
}

export const AppMenuHeader: FC<AppMenuHeaderProps> = ({
  profileName,
  profileEmail,
  avatarFallback
}) => {
  return (
    <div className="relative shrink-0 h-[calc(4rem+var(--cu-safe-top,0px))] border-b border-border/50">
      <div className="absolute inset-x-0 bottom-0 flex h-16 items-center gap-3 px-3.5">
        <Avatar className="size-9 border border-border/50 bg-accent">
          <AvatarImage src={undefined} alt={profileName} />
          <AvatarFallback className="bg-accent text-xs font-semibold text-accent-foreground">
            {avatarFallback}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0">
          <p className="truncate text-sm font-light leading-tight text-popover-foreground">{profileName}</p>
          <p className="truncate text-xs font-light leading-tight text-popover-foreground/75">{profileEmail}</p>
        </div>
      </div>
    </div>
  )
}
