import * as Lark from '@larksuiteoapi/node-sdk'
import type { FeishuConnection } from '../../shared/connector-bot-lark-management-contract'
import { larkEndpoints } from '../../shared/connector-bot-lark-contract'
import type { FeishuBinding } from './lark-routing'
import { LarkWsClient } from './lark-ws-client'
import { LARK_BOT_INFO_PATH, parseLarkBotInfo, type LarkRawRecord } from './lark-http-response'

const silent = () => {}
const logger = { error: silent, warn: silent, info: silent, debug: silent, trace: silent }

export function feishuClientOptions(
  binding: Pick<FeishuBinding, 'appId' | 'appSecret' | 'domain'>
) {
  return {
    appId: binding.appId,
    appSecret: binding.appSecret,
    domain: larkEndpoints(binding.domain ?? 'feishu').openApiBaseUrl,
    logger
  }
}

export async function readFeishuBotIdentity(api: Lark.Client, expectedOpenId?: string) {
  const result = await api
    .request<LarkRawRecord>({ method: 'GET', url: LARK_BOT_INFO_PATH, timeout: 10_000 })
    .catch(() => {
      throw new Error('bot_identity_unavailable')
    })
  const { openId, appName } = parseLarkBotInfo(result)
  if (result.code !== 0 || !/^ou_[a-zA-Z0-9_]+$/.test(openId)) {
    throw new Error('bot_identity_unavailable')
  }
  if (expectedOpenId && openId !== expectedOpenId) {
    throw new Error('bot_identity_mismatch')
  }
  return { name: appName.trim() || null, openId }
}

export type ConnectionHealth = Pick<
  FeishuConnection,
  'name' | 'status' | 'reason' | 'lastReceivedAt' | 'lastSentAt'
>

export function feishuEventConnection(
  binding: FeishuBinding,
  onInitialConnection?: (ready: boolean) => void,
  isActive: () => boolean = () => true
) {
  const credentials = feishuClientOptions(binding)
  const api = new Lark.Client(credentials)
  const health: ConnectionHealth = {
    status: 'connecting',
    name: null,
    reason: null,
    lastReceivedAt: null,
    lastSentAt: null
  }
  let stopped = false
  let inFlight: Promise<void> | undefined
  const active = () => !stopped && isActive()
  function refreshIdentity() {
    if (!active()) {
      return Promise.reject(new Error('host_unavailable'))
    }
    // A manual refresh and a connection event can share the same identity request.
    inFlight ??= readFeishuBotIdentity(api, binding.botOpenId)
      .then(({ name }) => {
        if (active() && name) {
          health.name = name
        }
      })
      .finally(() => {
        inFlight = undefined
      })
    return inFlight
  }
  const onReady = () => {
    health.status = 'connected'
    health.reason = null
    onInitialConnection?.(true)
    if (active()) {
      void refreshIdentity().catch(silent)
    }
  }
  const onError = () => {
    health.status = 'failed'
    health.reason = 'event_connection_failed'
    onInitialConnection?.(false)
    console.warn('[feishu] event connection failed; check app credentials and event setup')
  }
  const ws = new LarkWsClient({
    ...credentials,
    handshakeTimeoutMs: 15_000,
    onReady: () => {
      onReady()
      console.info('[feishu] event connection ready')
    },
    onReconnecting: () => {
      health.status = 'connecting'
      health.reason = null
    },
    onReconnected: () => {
      onReady()
      console.info('[feishu] event connection restored')
    },
    onError
  })
  const stop = () => {
    stopped = true
    ws.close()
  }
  return { api, health, ws, refreshIdentity, stop }
}
