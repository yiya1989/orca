import { connectorReplyWords } from '../../shared/agent-session/journal/journal-connector-reply-turn'
import type { ChatNews } from '../external-conversations/external-conversation-chat'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const SYNC_PREFIX = '飞书发送：'

export function feishuMirror(
  seam: NonNullable<ReturnType<OrcaRuntimeService['getExternalConversationSeam']>>,
  botId: string,
  available: () => boolean,
  destination: (externalId: string) => unknown,
  post: (externalId: string, key: string, text: string) => Promise<boolean>
) {
  return async (news: ChatNews) => {
    if (news.kind !== 'turn-ended' || news.outcome !== 'success' || !available()) {
      return
    }
    const link = seam.linkForSession(news.sessionId)
    if (link?.source !== 'feishu' || link.bot?.botId !== botId || !destination(link.externalId)) {
      return
    }
    const turn = await news.readTurn()
    const opener = turn.opener?.body
    if (
      !turn.turnItemId ||
      !turn.ownerTypedOpener ||
      turn.turnAnsweredOthers ||
      turn.turnHasLocalSteer ||
      turn.stamps?.length ||
      opener?.kind !== 'message'
    ) {
      return
    }
    const text = opener.blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim()
    const current = seam.linkForSession(news.sessionId)
    if (
      !text.startsWith(SYNC_PREFIX) ||
      current?.externalId !== link.externalId ||
      current.source !== 'feishu'
    ) {
      return
    }
    const question = text.slice(SYNC_PREFIX.length).trim()
    const answer = connectorReplyWords(turn.turnBotProse ?? '', { bot: true })?.trim()
    if (question && answer) {
      await post(
        link.externalId,
        `orca:${news.sessionId}:${turn.turnItemId}`,
        `Orca：${question}\n\n${answer}`
      )
    }
  }
}
