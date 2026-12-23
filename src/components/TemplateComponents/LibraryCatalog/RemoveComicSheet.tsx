import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from 'components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from 'components/ui/sheet'

interface RemoveComicSheetProps {
  /** The comic about to be removed; null keeps the sheet closed. */
  title: string | null
  removing: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Asks before a comic leaves the library on every device (`useRemoveComic`). */
export const RemoveComicSheet: FC<RemoveComicSheetProps> = ({ title, removing, onCancel, onConfirm }) => {
  const { t } = useTranslation()
  return (
    <Sheet
      open={title !== null}
      onOpenChange={(open) => {
        if (!open && !removing) onCancel()
      }}
    >
      <SheetContent side="bottom" showCloseButton={false} className="gap-0">
        <SheetHeader>
          <SheetTitle>{t('library.remove.confirmTitle')}</SheetTitle>
          <SheetDescription>
            {removing ? t('library.remove.removing') : t('library.remove.confirmDescription', { title })}
          </SheetDescription>
        </SheetHeader>
        <SheetFooter className="sm:flex-row">
          <Button type="button" variant="outline" onClick={onCancel} disabled={removing}>
            {t('library.remove.cancel')}
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={removing}>
            {removing ? t('library.remove.removing') : t('library.remove.confirmAction')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
