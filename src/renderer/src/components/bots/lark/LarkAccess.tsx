import { useId, useState } from 'react'
import { RefreshCw, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { configureBotFeishu } from '@/lib/bot-lark-management'
import type { BotFeishuView } from '@/lib/bot-lark-management-response'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotFeishuInput } from '../../../../../shared/connector-bot-lark-management-contract'
import { feishuError } from './lark-copy'
import { LarkChatLink } from './LarkChatLink'
import { LarkConnectionBoundary } from './LarkConnectionBoundary'

type Props = { bot: Bot; link: BotFeishuView }

export function LarkAccess({ bot, link }: Props) {
  return (
    <LarkConnectionBoundary appId={link.appId} area="access">
      <BotFeishuAccessContent bot={bot} link={link} />
    </LarkConnectionBoundary>
  )
}

function BotFeishuAccessContent({ bot, link }: Props) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const confirm = useConfirmationDialog()
  const permanentHelpId = useId()
  const [pending, setPending] = useState<BotFeishuInput | null>(null)
  const busy = pending !== null
  const [error, setError] = useState('')
  const [refreshed, setRefreshed] = useState(false)
  async function run(input: BotFeishuInput) {
    setPending(input)
    setError('')
    setRefreshed(false)
    const result = await configureBotFeishu(bot, input)
    if (!result.ok) {
      setError(result.error)
    } else if (input.action === 'refreshCollaborators') {
      setRefreshed(true)
    }
    setPending(null)
  }
  const scope = { botId: bot.id, appId: link.appId }
  const permanentGroups = new Set(link.permanentGroups)
  const groupName = (chatId: string) => link.groupNames?.[chatId] || undefined
  const groupChatLink = (chatId: string) => (
    <LarkChatLink domain={link.domain} target="openChatId" id={chatId} name={groupName(chatId)} />
  )
  const permanentLabel = t('bots.feishu.setPermanent', 'Long-term access')
  const personChatLink = (userId: string, name?: string) => (
    <LarkChatLink domain={link.domain} target="openId" id={userId} name={name || undefined} />
  )
  const accessRow = (
    key: string,
    { chatId, userId, expiresAt }: { chatId: string; userId: string; expiresAt: number },
    name: string | undefined,
    label: string,
    action: BotFeishuInput
  ) => {
    const expiry = new Date(expiresAt)
    return (
      <div className="flex items-center gap-2" key={key}>
        <span className="min-w-0 flex-1 wrap-anywhere">
          {groupChatLink(chatId)}•{personChatLink(userId, name ?? link.allowedUserNames?.[userId])}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <time
            className="whitespace-nowrap text-muted-foreground"
            dateTime={expiry.toISOString()}
            title={expiry.toLocaleString(locale)}
          >
            {`${expiry.getFullYear()}/${expiry.getMonth() + 1}/${expiry.getDate()} ${String(expiry.getHours()).padStart(2, '0')}:${String(expiry.getMinutes()).padStart(2, '0')}`}
          </time>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void run(action)}
          >
            {label}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <section className="grid gap-3 rounded-lg border border-border bg-card p-3">
      <h3 className="text-sm font-medium">
        {link.domain === 'lark'
          ? t('bots.feishu.lark', 'Lark')
          : t('bots.feishu.feishuChina', 'Feishu')}{' '}
        · {link.name ?? link.appId}
      </h3>
      <div className="grid gap-1 text-sm">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-medium">{t('bots.feishu.allowedPeople', 'People who can ask')}</h4>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => void run({ ...scope, action: 'refreshCollaborators' })}
          >
            {pending?.action === 'refreshCollaborators' ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-3" aria-hidden="true" />
            )}
            {t('bots.feishu.refreshPeople', 'Refresh')}
          </Button>
        </div>
        {refreshed ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t('bots.feishu.configSynced', 'Bot name, owner and app administrators refreshed.')}
          </p>
        ) : null}
        {!link.collaboratorAccess ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'bots.feishu.legacyPeople',
              'Refresh to replace the saved list with the app owner and administrators.'
            )}
          </p>
        ) : null}
        <ul className="grid gap-1">
          {link.allowedUsers.map((id) => (
            <li key={id} className="flex flex-wrap items-center gap-2 wrap-anywhere">
              {personChatLink(id, link.allowedUserNames?.[id])}
              {id === link.ownerOpenId ? (
                <span className="text-xs text-muted-foreground">
                  {t('bots.feishu.ownerRole', 'Owner')}
                </span>
              ) : link.collaboratorAccess ? (
                <span className="text-xs text-muted-foreground">
                  {t('bots.feishu.adminRole', 'Administrator')}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      {link.authorizationExpiryDays === undefined ? null : (
        <form
          className="grid gap-2"
          key={link.authorizationExpiryDays}
          onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            void run({
              ...scope,
              action: 'policy',
              authorizationExpiryDays: Number(data.get('days'))
            })
          }}
        >
          <label className="grid gap-1 text-sm">
            {t('bots.feishu.approvalDays', 'New group approvals (days)')}
            <Input
              name="days"
              type="number"
              min={5}
              max={3650}
              step={5}
              required
              defaultValue={link.authorizationExpiryDays}
            />
          </label>
          <Button type="submit" size="sm" disabled={busy} className="justify-self-start">
            {t('bots.feishu.saveAccess', 'Save access settings')}
          </Button>
        </form>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {feishuError(error, t)}
        </p>
      ) : null}
      <div className="grid gap-2 text-xs">
        <h4 className="text-sm font-medium">{t('bots.feishu.enabledGroups', 'Enabled groups')}</h4>
        {link.enabledGroups.length === 0 ? <span className="text-muted-foreground">—</span> : null}
        {link.enabledGroups.length > 0 ? (
          <p id={permanentHelpId} className="text-muted-foreground">
            {t(
              'bots.feishu.permanentHelp',
              'Groups with long-term access stay at the top. Turning it off restarts the 60-day inactivity period.'
            )}
          </p>
        ) : null}
        {link.enabledGroups.map((chatId) => {
          const permanent = permanentGroups.has(chatId)
          const saving = pending?.action === 'setGroupPermanent' && pending.chatId === chatId
          return (
            <div className="flex flex-wrap items-center justify-between gap-2" key={chatId}>
              <span className="min-w-0 flex-1 wrap-anywhere">{groupChatLink(chatId)}</span>
              <div className="ml-auto flex shrink-0 items-center gap-3">
                <label className="inline-flex min-h-7 cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed">
                  <span className={permanent ? 'text-foreground' : 'text-muted-foreground'}>
                    {permanentLabel}
                  </span>
                  <Switch
                    checked={permanent}
                    disabled={busy}
                    pending={saving ? 'saving' : undefined}
                    aria-label={`${permanentLabel}: ${groupName(chatId) ?? chatId}`}
                    aria-describedby={permanentHelpId}
                    onCheckedChange={(checked) =>
                      void run({
                        ...scope,
                        action: 'setGroupPermanent',
                        chatId,
                        permanent: checked
                      })
                    }
                  />
                </label>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    if (permanent) {
                      const confirmed = await confirm({
                        title: t('bots.feishu.disableGroup', 'Turn off group'),
                        description: t(
                          'bots.feishu.disablePermanentHint',
                          'This removes the group from Enabled groups and revokes its active approvals.'
                        ),
                        confirmLabel: t('bots.feishu.disableGroup', 'Turn off group')
                      })
                      if (!confirmed) {
                        return
                      }
                    }
                    await run({ ...scope, action: 'disableGroup', chatId })
                  }}
                >
                  {t('bots.feishu.disableGroup', 'Turn off group')}
                </Button>
              </div>
            </div>
          )
        })}
        <h4 className="text-sm font-medium">
          {t('bots.feishu.activeGrants', 'Active group approvals')}
        </h4>
        {link.grants.length === 0 ? <span className="text-muted-foreground">—</span> : null}
        {link.grants.map((grant) =>
          accessRow(
            `grant:${grant.chatId}:${grant.userId}`,
            grant,
            link.grantUserNames?.[grant.userId] ?? link.requestUserNames?.[grant.userId],
            t('bots.feishu.revoke', 'Revoke'),
            { ...scope, action: 'revoke', chatId: grant.chatId, userId: grant.userId }
          )
        )}
        <h4 className="text-sm font-medium">
          {t('bots.feishu.pendingRequests', 'Pending requests')}
        </h4>
        {link.requests.length === 0 ? <span className="text-muted-foreground">—</span> : null}
        {link.requests.map((request) =>
          accessRow(
            `request:${request.id}`,
            request,
            link.requestUserNames?.[request.userId] ?? link.grantUserNames?.[request.userId],
            t('bots.feishu.approve', 'Approve'),
            { ...scope, action: 'approve', requestId: request.id }
          )
        )}
      </div>
    </section>
  )
}
