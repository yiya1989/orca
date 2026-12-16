import React, { Suspense, useState } from 'react'
import { Copy, Download, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { LarkIcon } from '@/components/icons/LarkIcon'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { describeClipboardWriteFailure } from '@/lib/clipboard/clipboard-write-failure'
import { refreshBotHost } from '@/lib/bot-catalog'
import { botLarkCalls } from '@/lib/bot-lark-calls'
import { useBotFeishu } from '@/lib/bot-lark-management'
import { LarkConnectionDetails, type LarkConnectionDetailsParts } from './LarkConnectionDetails'
import { refreshBotLark, useBotLark } from '@/lib/bot-lark-state'
import type { Bot, BotLarkApp } from '../../../../../shared/bot-types'
import { AttentionDot } from '../AttentionDot'
import { copyConnectorDiagnostics } from '../bot-connector-diagnostics-copy'
import type { BotConnectorTitle } from '../bot-connector-titles'
import { BotConnectorRow } from '../BotConnectorRow'
import { BotHowToAsk, HOW_TO_ASK_ESCAPED } from '../BotHowToAsk'
import { botErrorMessage } from '../bot-presentation'
import { LarkCardHelp } from './LarkCardHelp'
import { useLarkWhoCanAsk } from './use-lark-who-can-ask'
import { useBotComputerLabel } from '../use-bot-host-label'
import { CopyFieldRow } from './BotLarkSetupSteps'
import { larkCardFace } from './bot-lark-card-face'
import {
  formatLarkPairingCommand,
  larkAdminApprovalUrl,
  larkAppDisplayName
} from './lark-setup-step'

const BotLarkSetupDialog = lazyWithRetry(() =>
  import('./BotLarkSetupDialog').then((module) => ({ default: module.BotLarkSetupDialog }))
)

const LARK = { id: 'lark', Icon: LarkIcon } as const

function LarkCardCallout(p: {
  title: string
  detail: React.ReactNode
  action?: React.ReactNode
  spaced?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={`mb-3 ${p.spaced ? 'space-y-2' : 'space-y-1.5'} rounded-lg border border-border bg-card p-3`}
    >
      <div className="flex items-center gap-2">
        <AttentionDot />
        <p className="min-w-0 flex-1 text-xs font-medium text-foreground">{p.title}</p>
        {p.action}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{p.detail}</p>
      {p.children}
    </div>
  )
}

export function BotLarkCard(p: {
  bot: Bot
  app: BotLarkApp
  title?: BotConnectorTitle
  defaultOpen?: boolean
}): React.JSX.Element {
  const { bot, app, title, defaultOpen } = p
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const view = useBotLark(bot.hostId)
  const face = larkCardFace(app, view)
  const enhanced = useBotFeishu(bot)
  const extension = enhanced?.ok
    ? enhanced.connections.find((entry) => entry.appId === app.appId)
    : undefined
  const [checkingApproval, setCheckingApproval] = useState(false)
  const [updatingCredentials, setUpdatingCredentials] = useState(false)
  const hostLabel = useBotComputerLabel(bot.hostId) ?? t('bots.host.thisComputer', 'this computer')
  const service =
    app.region === 'feishu'
      ? t('bots.lark.service.feishu', 'Feishu')
      : t('bots.lark.service.lark', 'Lark')
  const place = face.live?.tenantName || app.tenantName || service

  const people = useLarkWhoCanAsk(bot, app)

  const copyAdminApprovalLink = async (): Promise<void> => {
    try {
      await window.api.ui.writeClipboardText(larkAdminApprovalUrl(app.region, app.appId))
      toast.success(
        t('bots.lark.connection.adminLinkCopied', 'Admin approval link copied to clipboard')
      )
    } catch (error: unknown) {
      toast.error(
        t('bots.lark.connection.adminLinkCopyFailed', 'Could not copy admin approval link'),
        { description: describeClipboardWriteFailure(error) }
      )
    }
  }

  const checkApproval = async (): Promise<void> => {
    setCheckingApproval(true)
    try {
      const res = await botLarkCalls(bot.hostId).checkApproval({ appId: app.appId })
      if (res.ok) {
        void refreshBotLark(bot.hostId)
      } else {
        toast.error(
          t('bots.lark.connection.checkFailed', 'Could not check {{service}} approval status.', {
            service
          })
        )
      }
    } catch (error: unknown) {
      toast.error(botErrorMessage(error))
    }
    setCheckingApproval(false)
  }

  const exportDiagnostics = (): Promise<boolean> =>
    copyConnectorDiagnostics(
      () => botLarkCalls(bot.hostId).exportDiagnostics({ appId: app.appId }),
      {
        exportFailed: t(
          'bots.lark.connection.diagnosticsFailed',
          'Could not export {{service}} diagnostics.',
          { service }
        ),
        copied: t('bots.lark.connection.diagnosticsCopied', 'Diagnostics copied to clipboard'),
        copyFailed: t(
          'bots.lark.connection.diagnosticsCopyFailed',
          'Could not copy diagnostics to clipboard'
        )
      }
    )

  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: t('bots.lark.connection.removeTitle', 'Remove {{name}} from {{place}}?', {
        name: bot.name,
        place
      }),
      description: t(
        'bots.lark.connection.removeNote',
        'Removing stops new work from {{service}} and clears its credentials from {{host}}. It does not delete the app in {{service}}.',
        { service, host: hostLabel }
      ),
      confirmLabel: t('bots.lark.connection.removeConfirm', 'Remove'),
      confirmVariant: 'destructive'
    })
    if (!ok) {
      return
    }
    try {
      const res = await botLarkCalls(bot.hostId).disconnect({ botId: bot.id, appId: app.appId })
      if (res.ok) {
        void refreshBotHost(bot.hostId)
        void refreshBotLark(bot.hostId)
      } else {
        toast.error(
          t('bots.lark.connection.removeFailed', 'Could not remove {{service}}. Try again.', {
            service
          })
        )
      }
    } catch (error: unknown) {
      toast.error(botErrorMessage(error))
    }
  }

  const appName = larkAppDisplayName(app.botName, bot.name, face.live?.botName)
  const isPendingAdmin = face.kind === 'pending-admin'
  const howToAsk = isPendingAdmin
    ? t(
        'bots.lark.connection.howToAskMentionOnly',
        'Send a direct message to <code>{{name}}</code>, or mention <code>@{{name}}</code> in a group (mention again for each follow-up).',
        { name: appName, ...HOW_TO_ASK_ESCAPED }
      )
    : t(
        'bots.lark.connection.howToAsk',
        'Send a direct message to <code>{{name}}</code>, or mention <code>@{{name}}</code> in a group to start a thread. Reply inside the thread to continue.',
        { name: appName, ...HOW_TO_ASK_ESCAPED }
      )

  const adminCopyLabel = t('bots.lark.setup.copyAdminLink', 'Copy admin approval link')
  const checkAgainLabel = t('bots.lark.setup.checkAgain', 'Check again')
  const updateCredsBtn = (
    <Button size="xs" variant="outline" onClick={() => setUpdatingCredentials(true)}>
      {t('bots.lark.connection.updateCredentials', 'Update credentials')}
    </Button>
  )
  const pairingCode = face.kind === 'pairing-needed' ? face.live?.pairingCode : undefined
  const lead =
    face.kind === 'credentials-unreadable' ? (
      <LarkCardCallout
        title={t('bots.connector.credentialsUnreadable', 'Couldn’t read credentials')}
        detail={t(
          'bots.lark.connection.credentialsUnreadableDetail',
          'Couldn’t read the saved {{service}} credentials on {{host}}. They may have been saved by another copy of Orca. Setting it up again replaces saved {{service}} apps for all agents here.',
          { service, host: hostLabel }
        )}
        action={updateCredsBtn}
      />
    ) : face.kind === 'host-start-failed' ? (
      <LarkCardCallout
        title={t('bots.connector.failedToStart', 'Failed to start')}
        detail={t(
          'bots.lark.connection.hostStartFailedDetail',
          'Couldn’t start {{service}} on {{host}}. Check file permissions or restart Orca.',
          { service, host: hostLabel }
        )}
      />
    ) : face.kind === 'auth-error' ? (
      <LarkCardCallout
        title={t('bots.lark.connection.disconnected', 'Disconnected')}
        detail={t(
          'bots.lark.connection.failedDetail',
          '{{service}} rejected the saved credentials. The app may have been deleted or its App Secret changed.',
          { service }
        )}
        action={updateCredsBtn}
      />
    ) : face.kind === 'pending-enable' ? (
      <LarkCardCallout
        title={t('bots.lark.connection.appNotEnabled', 'App not enabled')}
        spaced
        detail={
          <BotHowToAsk
            text={t(
              'bots.lark.connection.appNotEnabledDetail',
              'An org admin in {{org}} must enable {{name}} before direct messages or <code>@{{name}}</code> mentions work.',
              { org: place, name: appName, ...HOW_TO_ASK_ESCAPED }
            )}
          />
        }
        action={
          <Button
            size="xs"
            variant="outline"
            disabled={checkingApproval}
            onClick={() => void checkApproval()}
          >
            {checkAgainLabel}
          </Button>
        }
      >
        <CopyFieldRow text={larkAdminApprovalUrl(app.region, app.appId)} label={adminCopyLabel} />
      </LarkCardCallout>
    ) : face.kind === 'pairing-needed' ? (
      <LarkCardCallout
        title={t('bots.lark.connection.pairingNeeded', 'Pairing needed')}
        spaced
        detail={t(
          'bots.lark.manual.pairingPrompt',
          'Send this message in a direct message to {{name}} in {{service}} so Orca knows you own the app.',
          { name: appName, service }
        )}
        action={
          <Button size="xs" variant="outline" onClick={() => void refreshBotLark(bot.hostId)}>
            {checkAgainLabel}
          </Button>
        }
      >
        {pairingCode ? (
          <CopyFieldRow
            text={formatLarkPairingCommand(pairingCode)}
            label={t('bots.lark.manual.copyPairingCode', 'Copy pairing message')}
          />
        ) : null}
        {face.live?.wsState === 'failed' ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'bots.lark.connection.pairingConnectionUnavailable',
              'Pairing cannot complete while the connection is down. Check that this app was created in {{service}} and that long connections are enabled.',
              { service }
            )}
          </p>
        ) : null}
      </LarkCardCallout>
    ) : null

  const render = (parts?: LarkConnectionDetailsParts): React.JSX.Element => (
    <BotConnectorRow
      connector={LARK}
      name={title ?? service}
      description={face.description}
      status={face.status}
      checking={view.status === 'loading'}
      bot={bot}
      howToAsk={howToAsk}
      people={people}
      defaultOpen={defaultOpen}
      lead={lead}
      extra={[
        ...(isPendingAdmin
          ? [
              {
                label: adminCopyLabel,
                icon: <Copy />,
                onSelect: () => void copyAdminApprovalLink()
              },
              {
                label: checkAgainLabel,
                icon: <RefreshCw />,
                disabled: checkingApproval,
                onSelect: () => void checkApproval()
              }
            ]
          : []),
        ...(parts?.actions ?? []),
        {
          label: t('bots.lark.connection.exportDiagnostics', 'Export diagnostics'),
          icon: <Download />,
          onSelect: () => void exportDiagnostics()
        }
      ]}
      remove={{
        label: t('bots.feishu.removeConnection', 'Remove {{service}}...', { service }),
        icon: <X />,
        onSelect: () => void remove()
      }}
      body={
        <>
          {parts ? (
            <>
              {parts.information}
              {parts.controls}
            </>
          ) : null}
          <LarkCardHelp bot={bot} text={howToAsk} host={hostLabel} />
          {parts?.after}
        </>
      }
    >
      {updatingCredentials ? (
        <Suspense fallback={null}>
          <BotLarkSetupDialog
            bot={bot}
            replaceApp={{ appId: app.appId, region: app.region }}
            open
            onOpenChange={setUpdatingCredentials}
          />
        </Suspense>
      ) : null}
    </BotConnectorRow>
  )
  return (
    <LarkConnectionDetails
      bot={bot}
      link={
        extension
          ? { ...extension, name: extension.name || appName }
          : {
              appId: app.appId,
              domain: app.region,
              name: appName,
              status:
                face.live?.wsState === 'connected'
                  ? 'connected'
                  : face.live?.wsState === 'failed'
                    ? 'failed'
                    : 'connecting',
              reason: null,
              lastReceivedAt: null,
              lastSentAt: null,
              ownerOpenId: face.live?.ownerOpenId || app.ownerOpenId,
              allowedUsers: [],
              allowedUserNames:
                app.ownerOpenId && app.ownerName ? { [app.ownerOpenId]: app.ownerName } : undefined,
              enabledGroups: [],
              permanentGroups: [],
              grants: [],
              requests: []
            }
      }
      render={render}
    />
  )
}
