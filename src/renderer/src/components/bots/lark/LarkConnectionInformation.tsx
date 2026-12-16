import { Fragment } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { BotFeishuView } from '@/lib/bot-lark-management-response'
import { BotConnectorSection } from '../bot-connector-people'
import { larkAppSettingsUrl } from './lark-setup-step'
import { LarkChatLink } from './LarkChatLink'

export function LarkConnectionInformation({
  link,
  busy,
  refresh
}: {
  link: BotFeishuView
  busy: boolean
  refresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const received = link.lastReceivedAt ? new Date(link.lastReceivedAt) : null
  const lastReceived = received
    ? `${received.getFullYear()}/${received.getMonth() + 1}/${received.getDate()} ${String(received.getHours()).padStart(2, '0')}:${String(received.getMinutes()).padStart(2, '0')}`
    : '—'
  const appUrl = larkAppSettingsUrl(link.domain, link.appId)
  const rows = [
    {
      label: t('bots.feishu.appId', 'App ID'),
      value: (
        <a
          href={appUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="box-decoration-clone rounded bg-muted px-1 py-0.5 text-theme-accent no-underline hover:bg-theme-accent/16 focus-visible:bg-theme-accent/16"
          onClick={(event) => {
            event.preventDefault()
            openAppHttpLink(appUrl)
          }}
        >
          {link.appId}
        </a>
      )
    },
    {
      label: t('bots.feishu.appName', 'App name'),
      value: link.name ? (
        <LarkChatLink domain={link.domain} target="appId" id={link.appId} name={link.name} />
      ) : (
        '—'
      )
    },
    {
      label: t('bots.feishu.ownerRole', 'Owner'),
      value: link.ownerOpenId ? (
        <LarkChatLink
          domain={link.domain}
          target="openId"
          id={link.ownerOpenId}
          name={link.allowedUserNames?.[link.ownerOpenId] || undefined}
        />
      ) : (
        '—'
      )
    },
    { label: t('bots.feishu.lastReceived', 'Last received'), value: lastReceived }
  ]
  return (
    <BotConnectorSection
      title={t('bots.feishu.appInfo', 'App information')}
      action={
        <Button size="xs" variant="ghost" disabled={busy} onClick={refresh}>
          {busy ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
          {t('bots.feishu.refreshPeople', 'Refresh')}
        </Button>
      }
    >
      <dl className="grid grid-cols-[minmax(0,min(6.25rem,40%))_minmax(0,1fr)] items-start gap-x-3.5 gap-y-2.5 text-xs leading-5">
        {rows.map(({ label, value }) => (
          <Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </Fragment>
        ))}
      </dl>
    </BotConnectorSection>
  )
}
