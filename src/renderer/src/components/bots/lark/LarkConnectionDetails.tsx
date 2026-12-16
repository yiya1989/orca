import { useState, type ReactNode } from 'react'
import { Download, KeyRound, RotateCcw, ShieldCheck, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LarkIcon } from '@/components/icons/LarkIcon'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { configureBotFeishu } from '@/lib/bot-lark-management'
import type { BotFeishuView } from '@/lib/bot-lark-management-response'
import type { Bot } from '../../../../../shared/bot-types'
import { BotConnectorRowFrame, type BotConnectorActions } from '../BotConnectorRow'
import { useBotComputerLabel } from '../use-bot-host-label'
import { BotAppBrandLogo } from '../apps/BotAppBrandLogo'
import { HOW_TO_ASK_ESCAPED } from '../BotHowToAsk'
import { LarkCardHelp } from './LarkCardHelp'
import { copyConnectorDiagnostics } from '../bot-connector-diagnostics-copy'
import { feishuError } from './lark-copy'
import { LarkConnectionInformation } from './LarkConnectionInformation'
import { LarkConnectionBoundary } from './LarkConnectionBoundary'
import { LarkPermissions } from './LarkPermissions'
import { LarkConnectionSecret } from './LarkConnectionSecret'
import type { FeishuPermissionReport } from '../../../../../shared/lark-permission-report'

export type LarkConnectionDetailsParts = {
  information: ReactNode
  controls: ReactNode
  after: ReactNode
  actions: NonNullable<BotConnectorActions['extra']>
}
type Props = {
  bot: Bot
  link: BotFeishuView
  extension?: boolean
  render?: (parts: LarkConnectionDetailsParts) => ReactNode
}

export function LarkConnectionDetails({ bot, link, extension, render }: Props) {
  return (
    <LarkConnectionBoundary appId={link.appId} area="card">
      <LarkConnectionDetailsContent bot={bot} link={link} extension={extension} render={render} />
    </LarkConnectionBoundary>
  )
}

function LarkConnectionDetailsContent({ bot, link, render }: Props) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const host = useBotComputerLabel(bot.hostId) ?? t('bots.host.thisComputer', 'this computer')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState<'verified' | 'synced' | null>(null)
  const [editingSecret, setEditingSecret] = useState(false)
  const [secretDraft, setSecretDraft] = useState('')
  const [permissions, setPermissions] = useState<{
    report: FeishuPermissionReport
    revision: number
  }>()
  const service =
    link.domain === 'lark' ? t('bots.feishu.lark', 'Lark') : t('bots.feishu.feishuChina', 'Feishu')
  async function run(action: 'reconnect' | 'disconnect' | 'refreshCollaborators') {
    setBusy(true)
    setError('')
    setFeedback(null)
    const result = await configureBotFeishu(bot, { action, botId: bot.id, appId: link.appId })
    if (!result.ok) {
      setError(result.error)
    } else if (action === 'refreshCollaborators') {
      setFeedback('synced')
    }
    setBusy(false)
  }
  async function checkPermissions() {
    setBusy(true)
    setError('')
    setFeedback(null)
    const result = await configureBotFeishu(bot, {
      action: 'checkPermissions',
      botId: bot.id,
      appId: link.appId
    })
    if (result.ok && result.permissions) {
      const report = result.permissions
      setPermissions((previous) => ({ report, revision: (previous?.revision ?? 0) + 1 }))
    } else {
      setPermissions(undefined)
      setError(
        result.ok || result.error === 'configuration_failed'
          ? 'permission_check_unavailable'
          : result.error
      )
    }
    setBusy(false)
  }
  async function unbind() {
    const accepted = await confirm({
      title: t('bots.feishu.removeConnection', 'Remove {{service}}...', { service }),
      description: t(
        'bots.feishu.unbindHint',
        'Stop receiving new messages. The Feishu/Lark app, Orca chats and authorization history are kept. Add the connector again to resume.'
      ),
      confirmLabel: t('bots.feishu.removeConnection', 'Remove {{service}}...', { service }),
      confirmVariant: 'destructive'
    })
    if (accepted) {
      await run('disconnect')
    }
  }
  const information = (
    <LarkConnectionInformation
      link={link}
      busy={busy}
      refresh={() => void run('refreshCollaborators')}
    />
  )
  const controls = (
    <>
      {error || link.reason ? (
        <p role="alert" className="text-sm text-destructive">
          {feishuError(error || link.reason || '', t)}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="text-xs text-muted-foreground">
          {feedback === 'synced'
            ? t('bots.feishu.configSynced', 'Bot name, owner and app administrators refreshed.')
            : t('bots.feishu.verified', 'The service confirmed the bot credentials.')}
        </p>
      ) : null}
      {link.status === 'failed' ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('reconnect')}>
          {t('bots.feishu.reconnect', 'Reconnect')}
        </Button>
      ) : null}
    </>
  )
  const after = (
    <>
      {permissions ? (
        <LarkPermissions
          key={permissions.revision}
          report={permissions.report}
          domain={link.domain}
          appId={link.appId}
          busy={busy}
          onClose={() => setPermissions(undefined)}
          apply={async (reviewedScopes) => {
            setBusy(true)
            const result = await configureBotFeishu(bot, {
              action: 'applyPermissions',
              botId: bot.id,
              appId: link.appId,
              reviewedScopes
            })
            setBusy(false)
            return result.ok ? null : result.error
          }}
        />
      ) : null}
      {editingSecret ? (
        <LarkConnectionSecret
          value={secretDraft}
          busy={busy}
          onChange={setSecretDraft}
          onCollapse={() => setEditingSecret(false)}
          onCancel={() => {
            setSecretDraft('')
            setEditingSecret(false)
          }}
          onSubmit={async (appSecret) => {
            setBusy(true)
            setError('')
            setFeedback(null)
            const result = await configureBotFeishu(bot, {
              action: 'rotateSecret',
              botId: bot.id,
              appId: link.appId,
              appSecret
            })
            if (result.ok) {
              setSecretDraft('')
              setEditingSecret(false)
              setFeedback('verified')
            } else {
              setError(result.error)
            }
            setBusy(false)
          }}
        />
      ) : null}
    </>
  )
  const actions: LarkConnectionDetailsParts['actions'] = [
    {
      label: t('bots.feishu.perm.check', 'Check permissions'),
      icon: <ShieldCheck />,
      disabled: busy,
      onSelect: () => void checkPermissions()
    },
    {
      label: t('bots.feishu.rotateSecret', 'Update app secret'),
      icon: <KeyRound />,
      disabled: busy,
      onSelect: () => setEditingSecret((open) => !open)
    },
    {
      label: t('bots.feishu.reconnect', 'Reconnect'),
      icon: <RotateCcw />,
      disabled: busy,
      onSelect: () => void run('reconnect')
    }
  ]
  if (render) {
    return render({ information, controls, after, actions })
  }
  return (
    <BotConnectorRowFrame
      name={service}
      icon={null}
      logo={<BotAppBrandLogo app={{ id: 'lark', Icon: LarkIcon }} />}
      description={link.name || link.appId}
      status={null}
      narrowSpans
      actions={{
        extra: [
          ...actions,
          {
            label: t('bots.lark.connection.exportDiagnostics', 'Export diagnostics'),
            icon: <Download />,
            onSelect: () =>
              void copyConnectorDiagnostics(
                async () => ({
                  ok: true,
                  value: {
                    json: JSON.stringify(
                      { connection: link, permissions: permissions?.report },
                      null,
                      4
                    )
                  }
                }),
                {
                  exportFailed: t(
                    'bots.lark.connection.diagnosticsFailed',
                    'Could not export {{service}} diagnostics.',
                    { service }
                  ),
                  copied: t(
                    'bots.lark.connection.diagnosticsCopied',
                    'Diagnostics copied to clipboard'
                  ),
                  copyFailed: t(
                    'bots.lark.connection.diagnosticsCopyFailed',
                    'Could not copy diagnostics to clipboard'
                  )
                }
              )
          }
        ],
        remove: {
          label: t('bots.feishu.removeConnection', 'Remove {{service}}...', { service }),
          icon: <X />,
          disabled: busy,
          onSelect: () => void unbind()
        }
      }}
    >
      {information}
      {controls}
      <LarkCardHelp
        bot={bot}
        host={host}
        text={t(
          'bots.lark.connection.howToAsk',
          'Send a direct message to <code>{{name}}</code>, or mention <code>@{{name}}</code> in a group to start a thread. Reply inside the thread to continue.',
          { name: link.name || link.appId, ...HOW_TO_ASK_ESCAPED }
        )}
      />
      {after}
    </BotConnectorRowFrame>
  )
}
