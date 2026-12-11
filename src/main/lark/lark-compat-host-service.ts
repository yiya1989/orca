// Shared enhanced access API and native transport adapter surface.
import type {
  BotFeishuInput,
  BotFeishuResult
} from '../../shared/connector-bot-lark-management-contract'
import type { LarkAppCredential } from './lark-credential-store'
import type {
  LarkInboundMessageEvent,
  LarkCardActionEvent,
  LarkCardActionResponse
} from './lark-ws-events'

export type FeishuHostService = {
  prepareNativeApp(app: LarkAppCredential): Promise<void>
  repliesFilled(): void
  configure(input: BotFeishuInput): Promise<BotFeishuResult>
  receiveNativeMessage(app: LarkAppCredential, event: LarkInboundMessageEvent): Promise<void>
  receiveNativeCard(
    app: LarkAppCredential,
    event: LarkCardActionEvent
  ): Promise<LarkCardActionResponse>
}
