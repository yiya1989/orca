import { useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import {
  feishuPermissionGroups,
  isFeishuPermissionRequired,
  isLarkPermissionCapability,
  type FeishuPermissionReport,
  type LarkPermissionCapability,
  type LarkReportedPermission
} from '../../../../../shared/lark-permission-report'
import { feishuError } from './lark-copy'
import { BotConnectorSection } from '../bot-connector-people'
import { larkPermissionsImportJson } from '../../../../../shared/connector-bot-lark-contract'
import { larkAppSettingsUrl } from './lark-setup-step'

export function LarkPermissions({
  report,
  domain,
  appId,
  busy,
  apply,
  draft,
  onClose
}: {
  report: FeishuPermissionReport
  domain: 'feishu' | 'lark'
  appId: string
  busy: boolean
  apply: (scopes: string[]) => Promise<string | null>
  draft?: boolean
  onClose?: () => void
}) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [feedback, setFeedback] = useState<{ error: string | null } | null>(null)
  const [copyStatus, setCopyStatus] = useState<'copied' | 'failed' | null>(null)
  const consoleUrl = `${larkAppSettingsUrl(domain, appId)}/auth`
  const checks = report.checks.filter((row): row is LarkReportedPermission =>
    isLarkPermissionCapability(row.id)
  )
  const outstanding = checks.filter(({ status }) => status !== 'granted')
  const applyScopes = report.applyScopes.every((scope) =>
    outstanding.some((row) => row.scope === scope && row.status === 'pending')
  )
    ? report.applyScopes
    : []
  const labels = {
    send: t('bots.feishu.perm.send', 'Send messages as bot'),
    direct: t('bots.feishu.perm.direct', 'Receive direct messages'),
    groupMention: t('bots.feishu.perm.mention', 'Receive group mentions'),
    groupName: t('bots.feishu.perm.groupName', 'Read group names'),
    members: t('bots.feishu.perm.members', 'Read group members'),
    botAccess: t('bots.feishu.perm.botAccess', 'Access bots in groups'),
    collaborators: t('bots.feishu.perm.collaborators', 'Manage app’s own resources'),
    groupHistory: t('bots.feishu.perm.groupHistory', 'Read all group messages'),
    messageRead: t('bots.feishu.perm.messageRead', 'Read message details'),
    reactions: t('bots.feishu.perm.reactions', 'Acknowledge messages with a reaction'),
    update: t('bots.feishu.perm.update', 'Update messages'),
    resource: t('bots.feishu.perm.resource', 'Read message resources')
  }
  const statuses = {
    granted: t('bots.feishu.perm.granted', 'Granted'),
    pending: t('bots.feishu.perm.pending', 'Configured, not granted'),
    missing: t('bots.feishu.perm.missing', 'Missing'),
    unknown: t('bots.feishu.perm.unknown', 'Could not verify')
  }
  const probes = {
    groupName: labels.groupName,
    members: labels.members
  }
  const probeStatus = {
    ok: t('bots.feishu.perm.ok', 'Readable'),
    noName: t('bots.feishu.perm.noName', 'API returned no name'),
    noSample: t('bots.feishu.perm.noSample', 'No sample'),
    restricted: t('bots.feishu.perm.restricted', 'Outside visible range'),
    failed: t('bots.feishu.perm.failed', 'API rejected the check')
  }
  const groupRows = (ids: readonly LarkPermissionCapability[]) =>
    ids.flatMap((id) => {
      const check = checks.find((row) => row.id === id)
      if (!check) {
        return []
      }
      const { scope, status } = check
      return [
        <li key={id} className="flex flex-wrap justify-between gap-x-2">
          <span>
            {labels[id]}
            {id === 'members' && isFeishuPermissionRequired(id) ? (
              <span className="ml-1 text-muted-foreground">
                {t('bots.feishu.perm.required', 'Required')}
              </span>
            ) : null}
          </span>
          <span className="text-muted-foreground">{statuses[status]}</span>
          {status !== 'granted' ? (
            <code className="w-full select-all break-all">{scope}</code>
          ) : null}
        </li>
      ]
    })
  const missingScopes = [
    ...new Set(outstanding.filter(({ status }) => status === 'missing').map(({ scope }) => scope))
  ]
  if (onClose) {
    const granted = checks.filter(({ status }) => status === 'granted')
    const missing = checks.filter(({ status }) => status === 'missing')
    const other = checks.filter(({ status }) => status === 'pending' || status === 'unknown')
    const importJson = JSON.stringify(JSON.parse(larkPermissionsImportJson(missingScopes)))
    const groups = [
      { title: t('bots.feishu.perm.missing', 'Missing'), checks: missing },
      { title: t('bots.feishu.perm.unverified', 'Pending or unverified'), checks: other }
    ]
    return (
      <BotConnectorSection
        title={t('bots.feishu.perm.check', 'Check permissions')}
        action={
          <Button size="xs" variant="ghost" onClick={onClose}>
            <X className="size-3" />
            {t('bots.feishu.perm.collapse', 'Collapse')}
          </Button>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-muted-foreground">
            {t('bots.feishu.perm.summary', '{{granted}} granted · {{missing}} missing', {
              granted: granted.length,
              missing: missing.length
            })}
            {other.length
              ? ` · ${t('bots.feishu.perm.unverifiedCount', '{{count}} pending or unverified', {
                  count: other.length
                })}`
              : ''}
          </p>
          {groups.map(({ title, checks }) =>
            checks.length ? (
              <section key={title} className="space-y-1">
                <h4 className="font-semibold">{title}</h4>
                <ul>
                  {checks.map(({ id, scope, status }) => (
                    <li
                      key={id}
                      className="flex items-center justify-between gap-3 border-b border-border/50 py-1.5"
                    >
                      <span className="min-w-0 flex-1">
                        {labels[id]}
                        <code className="mt-0.5 block text-2xs wrap-anywhere text-muted-foreground">
                          {scope}
                        </code>
                      </span>
                      <span
                        className={`flex shrink-0 items-center gap-1 ${status === 'missing' ? 'text-status-warning' : 'text-muted-foreground'}`}
                      >
                        {status === 'granted' ? <Check className="size-3" /> : null}
                        {statuses[status]}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null
          )}
          {granted.length ? (
            <details className="group space-y-1">
              <summary className="cursor-pointer font-semibold">
                {t('bots.feishu.perm.grantedDetails', 'Granted permissions ({{count}})', {
                  count: granted.length
                })}
              </summary>
              <ul>
                {granted.map(({ id, scope }) => (
                  <li
                    key={id}
                    className="flex items-start justify-between gap-3 border-b border-border/50 py-1.5"
                  >
                    <span className="min-w-0">
                      {labels[id]}
                      <code className="block text-2xs wrap-anywhere text-muted-foreground">
                        {scope}
                      </code>
                    </span>
                    <Check className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {missingScopes.length ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-medium">
                  {t('bots.feishu.perm.missingJson', 'Missing permissions JSON')}
                </h4>
                <Button
                  size="xs"
                  variant="outline"
                  className="shrink-0"
                  onClick={async () => {
                    try {
                      await window.api.ui.writeClipboardText(importJson)
                      setCopyStatus('copied')
                    } catch {
                      setCopyStatus('failed')
                    }
                  }}
                >
                  <Copy className="size-3" />
                  {copyStatus === 'copied'
                    ? t('bots.feishu.perm.copyDone', 'Copied')
                    : t('bots.feishu.perm.copy', 'Copy')}
                </Button>
              </div>
              <pre className="min-w-0 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <code className="line-clamp-3 whitespace-pre-wrap break-all">{importJson}</code>
              </pre>
              <p className="text-muted-foreground">
                {t(
                  'bots.feishu.perm.importHint',
                  'Copy the JSON, then open App settings → Permission Management → Bulk Import to paste and import.'
                )}
              </p>
              {copyStatus === 'failed' ? (
                <p role="alert" className="text-destructive">
                  {t(
                    'bots.feishu.perm.copyFailed',
                    'Could not copy. Select the permission IDs above.'
                  )}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground">
              {t('bots.feishu.perm.noImportNeeded', 'No missing permissions to import.')}
            </p>
          )}
        </div>
      </BotConnectorSection>
    )
  }
  return (
    <section className="grid gap-2 rounded-md border p-3 text-xs">
      <h3 className="text-sm font-medium">{t('bots.feishu.perm.report', 'App permissions')}</h3>
      <section aria-label={t('bots.feishu.perm.core', 'Core permissions')} className="grid gap-1">
        <h4 className="font-medium">{t('bots.feishu.perm.core', 'Core permissions')}</h4>
        <ul className="grid gap-1">{groupRows(feishuPermissionGroups.core)}</ul>
      </section>
      <section
        aria-label={t('bots.feishu.perm.names', 'Recommended for displaying names')}
        className="grid gap-1"
      >
        <h4 className="font-medium">
          {t('bots.feishu.perm.names', 'Recommended for displaying names')}
        </h4>
        <ul className="grid gap-1">{groupRows(feishuPermissionGroups.names)}</ul>
        <p className="text-muted-foreground">
          {t(
            'bots.feishu.perm.directoryHint',
            'For directory lookup, include the people whose names you want to display in the app’s directory visibility.'
          )}
        </p>
      </section>
      <details>
        <summary className="cursor-pointer">
          {t('bots.feishu.perm.additional', 'Additional permissions')}
        </summary>
        <ul className="mt-1 grid gap-1">{groupRows(feishuPermissionGroups.additional)}</ul>
        <p className="mt-1 text-muted-foreground">
          {t(
            'bots.feishu.perm.groupHistoryHint',
            'Reading all group messages is required for follow-ups without an @mention in linked threads and for retrieving messages from group history.'
          )}
        </p>
      </details>
      {draft ? null : (
        <details>
          <summary className="cursor-pointer">
            {t('bots.feishu.perm.live', 'Connection checks')}
          </summary>
          <ul className="mt-1 grid gap-1 text-muted-foreground">
            {report.probes.map(({ id, status, code }) =>
              id === 'groupName' || id === 'members' ? (
                <li key={id}>
                  {probes[id]}: {probeStatus[status]}
                  {code ? ` (${code})` : ''}
                </li>
              ) : null
            )}
            <li>
              {t('bots.feishu.perm.socket', 'Long connection')}:{' '}
              {report.events.connected
                ? t('bots.feishu.connected', 'Connected')
                : t('bots.feishu.perm.notConnected', 'Not connected')}
            </li>
          </ul>
        </details>
      )}
      {outstanding.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <a
            className="underline underline-offset-2"
            href={consoleUrl}
            target="_blank"
            rel="noreferrer"
          >
            {t('bots.feishu.perm.console', 'Open developer console')}
          </a>
          {missingScopes.length ? (
            <Button
              size="sm"
              type="button"
              variant="outline"
              onClick={async () => {
                try {
                  await window.api.ui.writeClipboardText(larkPermissionsImportJson(missingScopes))
                  setCopyStatus('copied')
                } catch {
                  setCopyStatus('failed')
                }
              }}
            >
              {t('bots.feishu.perm.copyMissing', 'Copy missing permissions for import')}
            </Button>
          ) : null}
          {applyScopes.length && (!feedback || feedback.error) ? (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={async () => {
                const accepted = await confirm({
                  title: t('bots.feishu.perm.apply', 'Request permissions'),
                  description: `${t('bots.feishu.perm.applyHint', 'Send the app’s pending permissions to the tenant administrator for approval:')} ${applyScopes.join(', ')}`,
                  confirmLabel: t('bots.feishu.perm.apply', 'Request permissions'),
                  surface: 'security'
                })
                if (accepted) {
                  setFeedback({ error: await apply(applyScopes) })
                }
              }}
            >
              {t('bots.feishu.perm.apply', 'Request permissions')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {copyStatus ? (
        <p role="status" className="text-muted-foreground">
          {copyStatus === 'copied'
            ? t(
                'bots.feishu.perm.copied',
                'Paste the list into Permission Management → Bulk Import.'
              )
            : t('bots.feishu.perm.copyFailed', 'Could not copy. Select the permission IDs above.')}
        </p>
      ) : null}
      {feedback ? (
        <p
          role={feedback.error ? 'alert' : 'status'}
          className={feedback.error ? 'text-destructive' : 'text-muted-foreground'}
        >
          {feedback.error
            ? feishuError(feedback.error, t)
            : t(
                'bots.feishu.perm.applied',
                'Request submitted. Check permissions again after approval.'
              )}
        </p>
      ) : null}
    </section>
  )
}
