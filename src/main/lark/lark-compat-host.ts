import { createHash } from 'node:crypto'
import { feishuEventConnection, type ConnectionHealth } from './lark-sdk-client'
import {
  decodeCardActionEvent,
  type LarkCardActionEvent,
  type LarkCardActionResponse
} from './lark-ws-events'
import type { Bot } from '../../shared/bot-types'
import { feishuDisplayNames } from './lark-display-names'
import { feishuConnectionNames } from './lark-connection-names'
import { refreshFeishuGroupTitle } from './lark-group-title-sync'
import { feishuAdmitOrReopen } from './lark-admission'
import { feishuAuthorization } from './lark-authorization'
import { routeAuthorizedFeishuMessage } from './lark-event-routing'
import type { FeishuAuthorizationStore } from './lark-authorization-store'
import { feishuMirror } from './lark-mirror'
import { feishuMessagePost } from './lark-message-post'
import { feishuReplyScheduler } from './lark-reply-scheduler'
import { outcomeSentence } from '../connector-cloud/connector-reply-outcome-sentence'
import { watchChatNews } from '../external-conversations/external-conversation-chat'
import { runtimeConversationHost } from '../external-conversations/external-conversation-runtime-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  canAskFeishu,
  nativeFeishuMemberAllowed,
  feishuConversationId,
  type FeishuBinding,
  feishuLocation,
  feishuMessageId
} from './lark-routing'

const PAGE = 64
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const silent = () => {}

export type FeishuHost = Omit<ReturnType<typeof feishuConnectionNames>, 'stopNames'> & {
  repliesFilled: () => void
  stop: () => void
  health: ConnectionHealth
  refreshIdentity: () => Promise<void>
  receiveMessage: (event: unknown) => Promise<boolean>
  receiveCardAction: (event: LarkCardActionEvent) => Promise<LarkCardActionResponse>
}

export function startFeishuHost(
  runtime: OrcaRuntimeService,
  getBots: () => readonly Bot[],
  binding: FeishuBinding,
  isFenced: () => boolean,
  authorizationStore: FeishuAuthorizationStore,
  onInitialConnection?: (ready: boolean) => void,
  nativeTransport = false
): FeishuHost | undefined {
  const botScope = digest(binding.botId)
  const account = `${binding.domain ?? 'feishu'}:${binding.appId}:${botScope}`
  const host = runtimeConversationHost(runtime)
  const seam = runtime.getExternalConversationSeam()
  if (!seam || !host.chat || !host.bots) {
    return
  }
  let stopped = false
  const active = () => !stopped && !isFenced()
  const connection = feishuEventConnection(binding, onInitialConnection, active)
  const { api, health, ws, refreshIdentity } = connection
  const { stopNames, ...names } = feishuConnectionNames(api)
  const stopCleanup = authorizationStore.startCleanup()
  const authorization = feishuAuthorization(
    api,
    binding,
    authorizationStore,
    () => repliesFilled(),
    () => bot()?.name ?? 'Orca 机器人'
  )
  const bot = () =>
    active() && !host.bots?.refusal(binding.botId)
      ? getBots().find(({ id }) => id === binding.botId)
      : undefined
  if (nativeTransport) {
    binding.nativeMemberAllowed = nativeFeishuMemberAllowed(bot, binding)
  }
  const destination = (externalId: string) => {
    const route = feishuLocation(externalId, binding.domain ?? 'feishu')
    return route?.[0] === binding.appId &&
      (route[2] ? authorizationStore.groupAllowed(route[1]) : canAskFeishu(binding, route[3]))
      ? route
      : null
  }

  const post = feishuMessagePost(api, account, health, destination, () => Boolean(bot()))

  async function drain() {
    if (bot()) {
      await authorization.replay(receiveMessage)
    }
    const journal = getStructuredAgentSessionHost()?.deps.store.connectorReplies()
    if (!journal) {
      return true
    }
    let retryNeeded = authorizationStore.pendingReplays().length > 0
    let after: string | null = null
    while (active()) {
      const page = await journal.readOwed(account, after, PAGE)
      for (const row of page) {
        const fill = row.fill
        if (!fill || row.conversation.source !== 'feishu') {
          continue
        }
        const { externalId } = row.conversation
        const original = feishuMessageId(fill.answerDeliveryId)
        if (!original || !destination(externalId)) {
          continue
        }
        const silentReply = ['quiet', 'unattributed', 'stop_covered'].includes(fill.outcome)
        try {
          if (
            silentReply ||
            (await post(
              externalId,
              original,
              fill.prose || outcomeSentence(fill.outcome, 'Orca', fill.toolsRan),
              original
            ))
          ) {
            await journal.sent([{ account, deliveryId: row.deliveryId }])
          } else {
            retryNeeded = true
          }
        } catch {
          retryNeeded = true
          console.warn('[feishu] reply still queued; will retry')
        }
      }
      if (page.length < PAGE) {
        break
      }
      after = page.at(-1)?.deliveryId ?? null
    }
    return retryNeeded
  }
  const scheduler = feishuReplyScheduler(drain, active)
  const repliesFilled = scheduler.wake

  const receiveMessage = async (event: unknown): Promise<boolean> => {
    const target = bot()
    if (!target) {
      return false
    }
    const routed = await routeAuthorizedFeishuMessage(
      binding,
      event,
      authorizationStore,
      (externalId) => {
        const baseKey = { source: 'feishu' as const, externalId }
        const scopedKey = {
          ...baseKey,
          externalId: feishuConversationId(externalId, botScope, true)
        }
        return (
          !!target &&
          !!(seam.linkedChat(baseKey, target.id) || seam.linkedChat(scopedKey, target.id))
        )
      }
    )
    if (!routed) {
      await authorization
        .request(event)
        .catch((error: Error) =>
          console.warn('[feishu] authorization request failed:', error.message)
        )
      return false
    }
    const { externalId, deliveryId, senderId, text, group } = routed
    const baseKey = { source: 'feishu' as const, externalId }
    const scopedKey = {
      ...baseKey,
      externalId: feishuConversationId(externalId, botScope, true)
    }
    const linkedToAnotherBot = !!seam.linkedChat(baseKey) && !seam.linkedChat(baseKey, target.id)
    const key = linkedToAnotherBot || seam.linkedChat(scopedKey, target.id) ? scopedKey : baseKey
    if (seam.receipts.known(key, deliveryId)) {
      return true
    }
    const linked = seam.linkedChat(key)
    if (linked && !seam.linkedChat(key, target.id)) {
      return false
    }
    const asker = {
      userId: senderId,
      name: 'Feishu user',
      role: 'member' as const,
      place: {
        kind: group ? ('group_message' as const) : ('direct_message' as const),
        id: routed.chatId
      },
      text,
      context: []
    }
    const reply = { account }
    const note =
      'For this direct or mentioned Feishu message, send a brief visible text reply, even if it only needs an acknowledgment.'
    try {
      const sent = linked
        ? await seam.send(host, key, deliveryId, { text, asker, note, reply })
        : null
      const result = await feishuAdmitOrReopen(sent, async () => {
        const { name, conversationName } = await feishuDisplayNames(api, binding, routed)
        return (
          await seam.start(host, key, deliveryId, {
            agent: target.agent,
            target: { kind: 'bot', botId: target.id },
            prompt: text,
            asker: { ...asker, name: name || asker.name },
            note,
            conversationName,
            reply
          })
        ).initial
      })
      if (result.outcome !== 'accepted') {
        console.warn('[feishu] message not admitted:', result.reason)
        return false
      }
      if (group) {
        void authorizationStore
          .recordGroupActivity(routed.chatId)
          .catch((error) => console.warn('[feishu] group activity could not be saved:', error))
      }
      refreshFeishuGroupTitle(
        api,
        binding,
        routed,
        linked ? seam.linkForSession(linked.sessionId) : null,
        getStructuredAgentSessionHost()
      )
      void api.im.v1.messageReaction
        .create({
          path: { message_id: deliveryId },
          data: { reaction_type: { emoji_type: 'OnIt' } }
        })
        .then((response) => {
          if (response.code !== 0) {
            console.warn('[feishu] received acknowledgment API code:', response.code)
          }
        })
        .catch(() => console.warn('[feishu] received acknowledgment failed'))
      return true
    } catch {
      console.warn('[feishu] message admission failed')
      throw new Error('Feishu message admission failed')
    }
  }
  const onMessage = (event: unknown) => {
    health.lastReceivedAt = Date.now()
    return receiveMessage(event)
  }
  const onCardAction = async (event: LarkCardActionEvent): Promise<LarkCardActionResponse> =>
    bot()
      ? authorization.callback(event)
      : { toast: { type: 'error', content: '机器人当前不可用' } }

  const mirror = feishuMirror(seam, binding.botId, () => !!bot(), destination, post)

  const unwatch = seam.watch(host, silent)
  const unwatchLocal = watchChatNews(
    host.chat,
    (news) => {
      void mirror(news).catch(() =>
        console.warn('[feishu] explicit Orca post failed; it was not queued')
      )
    },
    'feishu-explicit-orca-post'
  )
  repliesFilled()
  if (!nativeTransport) {
    ws.start({
      'im.message.receive_v1': async (event) => {
        await onMessage(event)
      },
      'card.action.trigger': (event) => {
        const action = decodeCardActionEvent(binding.appId, event)
        return action ? onCardAction(action) : undefined
      }
    })
  } else {
    health.status = 'connected'
    void refreshIdentity().catch(() => console.warn('[feishu] native identity refresh failed'))
    onInitialConnection?.(true)
  }
  return {
    health,
    refreshIdentity,
    ...names,
    repliesFilled,
    receiveMessage: onMessage,
    receiveCardAction: onCardAction,
    stop: () => {
      stopped = true
      stopCleanup()
      stopNames()
      scheduler.stop()
      unwatchLocal()
      unwatch()
      connection.stop()
    }
  }
}
