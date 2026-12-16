// Shared credential-free status projection for setup and local/remote runtime reads.
import type { ConnectorLarkAppStatus } from '../../shared/connector-bot-lark-contract'
import type { LarkAppRuntimeState } from './lark-host-service-types'

export function toLarkAppStatus(state: LarkAppRuntimeState): ConnectorLarkAppStatus {
  return {
    appId: state.appId,
    region: state.region,
    botId: state.botId,
    ...(state.botName ? { botName: state.botName } : {}),
    ...(state.botOpenId ? { botOpenId: state.botOpenId } : {}),
    ...(state.tenantName ? { tenantName: state.tenantName } : {}),
    ...(state.ownerOpenId ? { ownerOpenId: state.ownerOpenId } : {}),
    ownerConfirmed: state.ownerConfirmed !== false && Boolean(state.ownerOpenId),
    ...(state.ownerName ? { ownerName: state.ownerName } : {}),
    ...(state.groupMsgStatus ? { groupMsgStatus: state.groupMsgStatus } : {}),
    ...(state.appEnabled !== undefined ? { appEnabled: state.appEnabled } : {}),
    wsState: state.wsState,
    ...(state.wsFailureReason ? { wsFailureReason: state.wsFailureReason } : {}),
    ...(state.pairingCode ? { pairingCode: state.pairingCode } : {}),
    ...(state.lastInboundMessageAt !== undefined
      ? { lastInboundMessageAt: state.lastInboundMessageAt }
      : {})
  }
}
