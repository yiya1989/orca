// Host-side setup & approval helpers for Feishu/Lark RPC methods (local and paired servers).
import { randomUUID } from 'node:crypto'
import {
  larkEndpoints,
  type ConnectorLarkAppStatus,
  type ConnectorLarkQrPollResult,
  type ConnectorLarkQrStartResult,
  type ConnectorLarkResult,
  type LarkRegion
} from '../../shared/connector-bot-lark-contract'
import type { Bot } from '../../shared/bot-types'
import type { LarkAppCredentialInput } from './lark-credential-store'
import type { LarkHostService } from './lark-host-service'
import {
  beginLarkRegistration,
  pollLarkRegistration,
  type LarkRegistrationSession
} from './lark-register-client'
import { LarkRestClient } from './lark-rest-client'
import { toLarkAppStatus } from './lark-app-status'
import { pullLarkWsEndpoint } from './lark-ws-endpoint'
export { toLarkAppStatus } from './lark-app-status'

type UpdateBotRecord = (
  botId: string,
  updater: (saved: Bot) => { larkApps: NonNullable<Bot['larkApps']> }
) => Promise<unknown>
type QrPollResult = ConnectorLarkResult<ConnectorLarkQrPollResult>

type PendingQrEntry = {
  botId: string
  session: LarkRegistrationSession
  controller: AbortController
  inFlight?: Promise<QrPollResult>
  completed?: {
    clientId: string
    clientSecret: string
    region: LarkRegion
    ownerOpenId?: string
    ownerName?: string
    tenantName?: string
  }
}

const qrSessions = new Map<string, PendingQrEntry>()

function sweepExpiredQrSessions(now: number = Date.now()): void {
  for (const [id, entry] of qrSessions) {
    if (!entry.completed && now >= entry.session.expiresAt) {
      cancelLarkQrSession(id)
    }
  }
}

export async function startLarkQrSession(
  botId: string,
  botName: string,
  region: LarkRegion
): Promise<ConnectorLarkResult<ConnectorLarkQrStartResult>> {
  sweepExpiredQrSessions()
  try {
    const session = await beginLarkRegistration({ region, botName })
    const sessionId = randomUUID()
    qrSessions.set(sessionId, { botId, session, controller: new AbortController() })
    const expiresInSec = Math.max(1, Math.round((session.expiresAt - Date.now()) / 1_000))
    return {
      ok: true,
      value: {
        sessionId,
        verificationUriComplete: session.verificationUriComplete,
        intervalSec: session.intervalSec,
        expiresAt: session.expiresAt,
        expiresInSec,
        region: session.region
      }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'registration_failed' }
  }
}

export type LarkCredentialRecovery = {
  domainOverride?: string
  overwriteAndStart: (cred: LarkAppCredentialInput) => Promise<LarkHostService>
}

export async function pollLarkQrSession(
  host: LarkHostService | null,
  updateBotRecord: UpdateBotRecord,
  sessionId: string,
  recovery?: LarkCredentialRecovery
): Promise<QrPollResult> {
  const pending = qrSessions.get(sessionId)
  if (!pending) {
    return { ok: true, value: { status: 'expired' } }
  }
  // A retried RPC can overlap the original poll, including while it saves credentials.
  pending.inFlight ??= pollQrOnce(host, updateBotRecord, sessionId, pending, recovery).finally(
    () => {
      delete pending.inFlight
    }
  )
  return pending.inFlight
}

async function pollQrOnce(
  host: LarkHostService | null,
  updateBotRecord: UpdateBotRecord,
  sessionId: string,
  pending: PendingQrEntry,
  recovery?: LarkCredentialRecovery
): Promise<QrPollResult> {
  const { signal } = pending.controller
  let completed = pending.completed
  if (!completed) {
    const polled = await pollLarkRegistration(pending.session)
    if (signal.aborted) {
      return { ok: true, value: { status: 'expired' } }
    }
    if (polled.status === 'domain_switched') {
      pending.session = { ...pending.session, region: polled.region }
      return { ok: true, value: polled }
    }
    if (polled.status === 'pending') {
      return { ok: true, value: polled }
    }
    if (polled.status !== 'completed') {
      qrSessions.delete(sessionId)
      return { ok: true, value: polled }
    }
    const { clientId, clientSecret, region, ownerOpenId, ownerName, tenantName } = polled
    completed = { clientId, clientSecret, region, ownerOpenId, ownerName, tenantName }
    pending.completed = completed
  }
  try {
    const { clientId: appId, clientSecret: appSecret, ...meta } = completed
    const res = await saveAndConnectLarkApp(
      host,
      updateBotRecord,
      { botId: pending.botId, appId, appSecret, ...meta },
      recovery,
      signal
    )
    if (res.status !== 'auth_error') {
      qrSessions.delete(sessionId)
    }
    return res.status === 'auth_error'
      ? { ok: true, value: { status: 'error', error: res.error } }
      : {
          ok: true,
          value: {
            status: res.status,
            ...(res.status === 'pairing_needed' ? { pairingCode: res.pairingCode } : {}),
            app: res.app
          }
        }
  } catch (error) {
    if (signal.aborted && error === signal.reason) {
      return { ok: true, value: { status: 'expired' } }
    }
    return { ok: false, error: error instanceof Error ? error.message : 'connect_failed' }
  }
}

export function cancelLarkQrSession(sessionId: string): void {
  qrSessions.get(sessionId)?.controller.abort()
  qrSessions.delete(sessionId)
}

export async function saveAndConnectLarkApp(
  initialHost: LarkHostService | null,
  updateBotRecord: UpdateBotRecord,
  input: {
    botId: string
    appId: string
    appSecret: string
    region: LarkRegion
    ownerOpenId?: string
    ownerName?: string
    tenantName?: string
    replaceAppId?: string
    verifyManualEndpoint?: boolean
  },
  recovery?: LarkCredentialRecovery,
  signal?: AbortSignal
): Promise<
  | { status: 'auth_error'; error: string }
  | {
      status: 'connected' | 'pending_admin' | 'pending_enable' | 'pairing_needed'
      app: ConnectorLarkAppStatus
      pairingCode?: string
    }
> {
  // Secret rotation updates the existing app in place; changing the App ID requires Remove + Add.
  if (input.replaceAppId && input.replaceAppId !== input.appId) {
    throw new Error('app_id_mismatch')
  }
  const baseUrl = initialHost?.domainOverride ?? recovery?.domainOverride
  const client = new LarkRestClient({
    appId: input.appId,
    appSecret: input.appSecret,
    region: input.region,
    ...(baseUrl ? { baseUrl } : {})
  })
  const probe = await client.probeAccess()
  if (probe.status === 'auth_error') {
    return { status: 'auth_error', error: 'invalid_credentials' }
  }
  const existing = initialHost ? await initialHost.credentialStore.getApp(input.appId) : null
  const sameInstallation = existing?.botId === input.botId && existing.region === input.region
  if (existing && !sameInstallation) {
    throw new Error('app_already_bound')
  }
  if (input.verifyManualEndpoint && !existing && !input.replaceAppId && probe.appEnabled === true) {
    // REST acceptance alone does not prove that this region will receive pairing events.
    const endpoint = await pullLarkWsEndpoint({
      domain: baseUrl ?? larkEndpoints(input.region).openApiBaseUrl,
      appId: input.appId,
      appSecret: input.appSecret
    })
    if (!endpoint.ok) {
      return {
        status: 'auth_error',
        error:
          !endpoint.retryable && endpoint.authRejected
            ? 'invalid_credentials'
            : 'endpoint_unverified'
      }
    }
  }
  if (existing?.ownerOpenId && input.ownerOpenId && existing.ownerOpenId !== input.ownerOpenId) {
    throw new Error('owner_mismatch')
  }
  const ownerOpenId =
    input.ownerOpenId ??
    (sameInstallation ? existing.ownerOpenId : undefined) ??
    (await client.getApplicationCreator(input.appId))?.creatorId
  const tenantName = input.tenantName ?? (sameInstallation ? existing.tenantName : undefined)
  const ownerName =
    input.ownerName ??
    (sameInstallation && ownerOpenId && existing.ownerOpenId === ownerOpenId
      ? existing.ownerName
      : undefined)
  const credInput: LarkAppCredentialInput = {
    appId: input.appId,
    appSecret: input.appSecret,
    region: input.region,
    botId: input.botId,
    ownerOpenId,
    ownerConfirmed: Boolean(
      sameInstallation && existing.ownerOpenId && existing.ownerConfirmed !== false
    ),
    ownerName,
    tenantName,
    botOpenId: probe.botOpenId,
    botName: probe.botName,
    groupMsgStatus: probe.groupMsgStatus,
    ...(probe.appEnabled !== undefined && { appEnabled: probe.appEnabled })
  }
  if (!initialHost && !recovery) {
    throw new Error('lark_off')
  }
  // Cancellation is checked before each credential write; once this call's
  // credentials are stored, finish linking so they cannot be left orphaned.
  signal?.throwIfAborted()
  const host = initialHost ?? (await recovery!.overwriteAndStart(credInput))
  const stored = initialHost ? null : await host.credentialStore.getApp(input.appId)
  const storedMatches =
    stored &&
    stored.appSecret === credInput.appSecret &&
    stored.region === credInput.region &&
    stored.botId === credInput.botId &&
    stored.ownerOpenId === credInput.ownerOpenId &&
    stored.ownerConfirmed === credInput.ownerConfirmed &&
    stored.ownerName === credInput.ownerName &&
    stored.tenantName === credInput.tenantName &&
    stored.botOpenId === credInput.botOpenId &&
    stored.botName === credInput.botName &&
    stored.groupMsgStatus === credInput.groupMsgStatus &&
    stored.appEnabled === credInput.appEnabled
  if (!storedMatches) {
    // A concurrent recovery can return its ready host without writing these credentials.
    signal?.throwIfAborted()
  }
  const saved = storedMatches ? stored : await host.credentialStore.saveApp(credInput)
  await updateBotRecord(input.botId, (existing) => ({
    larkApps: [
      ...(existing.larkApps ?? []).filter((entry) => entry.appId !== saved.appId),
      {
        appId: saved.appId,
        region: saved.region,
        ...(saved.botName ? { botName: saved.botName } : {}),
        ...(saved.tenantName ? { tenantName: saved.tenantName } : {}),
        ...(saved.ownerOpenId ? { ownerOpenId: saved.ownerOpenId } : {}),
        ...(saved.ownerName ? { ownerName: saved.ownerName } : {})
      }
    ]
  }))
  await host.connectAppWithRetry(saved)
  const needsPairing = saved.ownerConfirmed === false || !ownerOpenId
  const pairingCode = needsPairing ? host.router.ensurePairingCode(saved.appId) : undefined
  const states = await host.listAppStates(input.botId)
  const app = toLarkAppStatus(
    states.find((s) => s.appId === saved.appId) ?? {
      ...saved,
      wsState: host.wsManager.getConnectionState(saved.appId),
      wsHistory: [],
      apiErrors: [],
      ...(pairingCode ? { pairingCode } : {})
    }
  )
  return needsPairing
    ? { status: 'pairing_needed', app, pairingCode }
    : { status: probe.status, app }
}
