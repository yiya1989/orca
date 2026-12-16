import * as z from 'zod'
import { lazyZodSchema } from './schema/lazy-zod-schema'
import { LARK_SETUP_TENANT_SCOPES, larkPermissionScopes } from './lark-permission-report'

export const LARK_REGIONS = ['feishu', 'lark'] as const
export type LarkRegion = (typeof LARK_REGIONS)[number]

export const LarkRegionSchema = lazyZodSchema(() => z.enum(LARK_REGIONS))

export const LARK_GROUP_MSG_STATUSES = ['active', 'pending_admin', 'missing', 'unknown'] as const
export type LarkGroupMsgStatus = (typeof LARK_GROUP_MSG_STATUSES)[number]

export const LarkGroupMsgStatusSchema = lazyZodSchema(() => z.enum(LARK_GROUP_MSG_STATUSES))

export const BOT_LARK_OFF = 'lark_off'

/** The SDK's own App ID check: its WebSocket client silently never starts for any other shape. */
export const LARK_APP_ID_PATTERN = /^cli_[0-9a-fA-F]{16}$/

export type LarkEndpoints = {
  region: LarkRegion
  openApiBaseUrl: string
  accountsBaseUrl: string
  appLinkBaseUrl: string
  consoleUrl: string
  adminConsoleUrl: string
  messengerUrl: string
}

const REGION_ENDPOINTS: Record<LarkRegion, LarkEndpoints> = {
  feishu: {
    region: 'feishu',
    openApiBaseUrl: 'https://open.feishu.cn',
    accountsBaseUrl: 'https://accounts.feishu.cn',
    appLinkBaseUrl: 'https://applink.feishu.cn',
    consoleUrl: 'https://open.feishu.cn/app',
    adminConsoleUrl: 'https://feishu.cn/admin',
    messengerUrl: 'https://www.feishu.cn/messenger/'
  },
  lark: {
    region: 'lark',
    openApiBaseUrl: 'https://open.larksuite.com',
    accountsBaseUrl: 'https://accounts.larksuite.com',
    appLinkBaseUrl: 'https://applink.larksuite.com',
    consoleUrl: 'https://open.larksuite.com/app',
    adminConsoleUrl: 'https://www.larksuite.com/admin',
    messengerUrl: 'https://www.larksuite.com/messenger/'
  }
}

export function larkEndpoints(region: LarkRegion): LarkEndpoints {
  return REGION_ENDPOINTS[region]
}

export const LARK_GROUP_MSG_SCOPE = larkPermissionScopes.groupHistory[0]
export { LARK_SETUP_TENANT_SCOPES } from './lark-permission-report'

export const LARK_TENANT_EVENTS = [
  'im.message.receive_v1',
  'im.chat.member.bot.added_v1',
  'im.chat.member.bot.deleted_v1'
] as const

export const LARK_CALLBACKS = ['card.action.trigger'] as const

/** JSON payload for batch-importing permissions during manual Developer Console setup. */
export function larkPermissionsImportJson(
  scopes: readonly string[] = LARK_SETUP_TENANT_SCOPES
): string {
  return JSON.stringify(
    {
      scopes: {
        tenant: [...new Set(scopes)],
        user: []
      }
    },
    null,
    4
  )
}

export type ConnectorLarkResult<T> = { ok: true; value: T } | { ok: false; error: string }

export type LarkWsFailureReason = 'auth_error' | 'other'

export type ConnectorLarkAppStatus = {
  appId: string
  region: LarkRegion
  botId: string
  botName?: string
  botOpenId?: string
  tenantName?: string
  ownerOpenId?: string
  ownerConfirmed?: boolean
  ownerName?: string
  groupMsgStatus?: LarkGroupMsgStatus
  appEnabled?: boolean
  wsState: 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed'
  wsFailureReason?: LarkWsFailureReason
  pairingCode?: string
  lastInboundMessageAt?: number
}

export type ConnectorLarkState = {
  apps: ConnectorLarkAppStatus[]
}

export type ConnectorLarkQrStartResult = {
  sessionId: string
  verificationUriComplete: string
  intervalSec: number
  expiresAt: number
  expiresInSec?: number
  region: LarkRegion
}

export type ConnectorLarkQrPollResult =
  | { status: 'pending'; region: LarkRegion; nextIntervalSec: number }
  | { status: 'domain_switched'; region: LarkRegion; nextIntervalSec: number }
  | { status: 'connected' | 'pending_admin' | 'pending_enable'; app: ConnectorLarkAppStatus }
  | { status: 'pairing_needed'; app: ConnectorLarkAppStatus; pairingCode?: string }
  | { status: 'expired' }
  | { status: 'denied'; message?: string }
  | { status: 'error'; error: string; message?: string }

export type ConnectorLarkManualConnectResult =
  | { status: 'connected' | 'pending_admin' | 'pending_enable'; app: ConnectorLarkAppStatus }
  | { status: 'pairing_needed'; app: ConnectorLarkAppStatus; pairingCode?: string }
  | { status: 'auth_error'; error: string }

export type ConnectorLarkCheckApprovalResult = {
  status: 'connected' | 'pending_admin' | 'pending_enable' | 'auth_error'
  groupMsgStatus: LarkGroupMsgStatus
  appEnabled?: boolean
}

export type ConnectorLarkPerson = { openId: string; name: string }
export type ConnectorLarkPeopleResult = { people: ConnectorLarkPerson[] }
export type ConnectorLarkDiagnosticsResult = { json: string }
