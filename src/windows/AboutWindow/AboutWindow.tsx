import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { Bug, CodeXml, Copy, Globe, Heart, MessagesSquare, ScrollText } from 'lucide-react'
import { toast } from 'sonner'
import { logoIcon } from 'assets'
import { Button } from 'components/ui/button'
import { openAppLink, useAppInfoQuery, useAppVersionQuery, type AppLink } from 'services'
import { LinkButton } from './LinkButton'
import { UpdateStatus } from './UpdateStatus'

const OS_NAMES: Record<string, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  android: 'Android'
}

const LINKS: { link: AppLink; name: string; icon: typeof Globe }[] = [
  { link: 'website', name: 'website', icon: Globe },
  { link: 'source', name: 'source', icon: CodeXml },
  { link: 'releases', name: 'releases', icon: ScrollText },
  { link: 'issues', name: 'issues', icon: Bug },
  { link: 'discord', name: 'discord', icon: MessagesSquare },
  { link: 'sponsor', name: 'sponsor', icon: Heart }
]

const LEGAL: AppLink[] = ['contributors', 'license', 'thirdParty', 'contentPolicy', 'privacy']

/** The About tab of Settings: the app, its updates, the project's pages and what it runs on. */
export const AboutWindow: FC = () => {
  const { t } = useTranslation()
  const version = useAppVersionQuery().data ?? '…'
  const info = useAppInfoQuery().data
  const facts = [
    [t('about.version'), version],
    [t('about.author'), 'Pablo Souza'],
    [t('about.license'), 'GPL-3.0-or-later'],
    ...(info
      ? [
          [t('about.system'), `${OS_NAMES[info.os] ?? info.os} (${info.arch})`],
          ['Tauri', info.tauri],
          ...(info.webview ? [['WebView', info.webview]] : [])
        ]
      : [])
  ]

  const copy = async () => {
    if (!info) return
    const text = [
      `Comic Universe ${info.version}`,
      `${OS_NAMES[info.os] ?? info.os} (${info.arch})`,
      `Tauri ${info.tauri}`,
      ...(info.webview ? [`WebView ${info.webview}`] : [])
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('about.copied'))
    } catch {
      toast.error(t('about.copyFailed'))
    }
  }

  return (
    <section className="flex flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <img src={logoIcon} alt="Comic Universe" className="h-20 w-auto" />
        <p className="max-w-md text-sm text-muted-foreground">{t('about.description')}</p>
      </div>

      <UpdateStatus />

      <div className="grid gap-3 lg:grid-cols-2">
        {LINKS.map(({ link, name, icon: Icon }) => (
          <LinkButton
            key={link}
            link={link}
            icon={<Icon className="size-4" />}
            label={t(`about.links.${name}`)}
            hint={t(`about.links.${name}Hint`)}
          />
        ))}
      </div>

      <div className="rounded-lg border border-border/60 p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium">{t('about.details')}</h3>
          {info && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="pointer-coarse:h-10"
              onClick={() => void copy()}
            >
              <Copy />
              {t('about.copy')}
            </Button>
          )}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs">
        {LEGAL.map((link) => (
          <button
            key={link}
            type="button"
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline pointer-coarse:py-2"
            onClick={() => void openAppLink(link).catch((error) => console.warn('[about]', error))}
          >
            {t(`about.legal.${link}`)}
          </button>
        ))}
      </div>
    </section>
  )
}
