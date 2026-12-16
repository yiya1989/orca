import type { Bot } from '../../shared/bot-types'
import type { LarkAppCredential } from './lark-credential-store'
import type { LarkRouterDeps } from './lark-router-types'
import type { LarkInboundMessageEvent } from './lark-ws-events'

const NOTICE_COOLDOWN_MS = 60 * 60 * 1_000

export class LarkUnauthorizedNotices {
  private readonly sentAt = new Map<string, number>()

  constructor(
    private readonly now: () => number,
    private readonly sendNotice: LarkRouterDeps['sendNotice']
  ) {}

  clearApp(appId: string): void {
    for (const key of this.sentAt.keys()) {
      if (key.startsWith(`${appId}:`)) {
        this.sentAt.delete(key)
      }
    }
  }

  async send(app: LarkAppCredential, bot: Bot, event: LarkInboundMessageEvent): Promise<void> {
    const key = `${app.appId}:${event.chatId}:${event.senderOpenId}:unauthorized`
    const now = this.now()
    for (const [k, sentAt] of this.sentAt) {
      if (now - sentAt >= NOTICE_COOLDOWN_MS) {
        this.sentAt.delete(k)
      }
    }
    if (this.sentAt.has(key)) {
      return
    }
    this.sentAt.set(key, now)
    await this.sendNotice(app, event, `Only the owner or invited people can ask ${bot.name}.`)
  }
}
