import { createHash } from 'node:crypto'
import * as Lark from '@larksuiteoapi/node-sdk'
import type { Bot } from '../../shared/bot-types'
import { feishuDisplayNames } from './feishu-display-names'
import { refreshFeishuGroupTitle } from './feishu-group-title-sync'
import { feishuAdmitOrReopen } from './feishu-admission'
import { feishuAuthorization } from './feishu-authorization'
import { routeAuthorizedFeishuMessage } from './feishu-event-routing'
import type { FeishuAuthorizationStore } from './feishu-authorization-store'
import { feishuMirror } from './feishu-mirror'
import { feishuReplyScheduler } from './feishu-reply-scheduler'
import { outcomeSentence } from '../connector-cloud/connector-reply-outcome-sentence'
import { capAnswer } from '../connector-cloud/connector-snapshot'
import { watchChatNews } from '../external-conversations/external-conversation-chat'
import { runtimeConversationHost } from '../external-conversations/external-conversation-runtime-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  feishuConversationId,
  type FeishuBinding,
  feishuLocation,
  feishuMessageId
} from './feishu-routing'

const PAGE = 64
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const uuid = (value: string) => digest(value).slice(0, 40)
const silent = () => {}
const logger = { error: silent, warn: silent, info: silent, debug: silent, trace: silent }

export function startFeishuHost(
  runtime: OrcaRuntimeService,
  getBots: () => readonly Bot[],
  binding: FeishuBinding,
  isFenced: () => boolean,
  authorizationStore: FeishuAuthorizationStore
): { repliesFilled: () => void; stop: () => void } | undefined {
  const botScope = digest(binding.botId)
  const account = `feishu:${binding.appId}:${botScope}`
  const host = runtimeConversationHost(runtime)
  const seam = runtime.getExternalConversationSeam()
  if (!seam || !host.chat || !host.bots) {
    return
  }
  const credentials = { appId: binding.appId, appSecret: binding.appSecret, logger }
  const api = new Lark.Client(credentials)
  const authorization = feishuAuthorization(
    api,
    binding,
    authorizationStore,
    () => repliesFilled(),
    () => bot()?.name ?? 'Orca 机器人'
  )
  const ws = new Lark.WSClient({
    ...credentials,
    handshakeTimeoutMs: 15_000,
    onReady: () => console.info('[feishu] event connection ready'),
    onReconnected: () => console.info('[feishu] event connection restored'),
    onError: () =>
      console.warn('[feishu] event connection failed; check app credentials and event setup')
  })
  let stopped = false
  const active = () => !stopped && !isFenced()
  const bot = () =>
    active() && !host.bots?.refusal(binding.botId)
      ? getBots().find(({ id }) => id === binding.botId)
      : undefined
  const destination = (externalId: string) => {
    const route = feishuLocation(externalId)
    return route?.[0] === binding.appId &&
      (route[2]
        ? authorizationStore.groupAllowed(route[1])
        : binding.allowedUsers.includes(route[3]))
      ? route
      : null
  }

  async function post(externalId: string, key: string, text: string, original?: string) {
    const route = destination(externalId)
    if (!route || !bot()) {
      return false
    }
    const [, chat, root] = route
    const data = {
      msg_type: 'text',
      content: JSON.stringify({ text: capAnswer(text, 24 * 1024) }),
      uuid: uuid(`${account}:${key}`)
    }
    const response =
      original || root
        ? await api.im.v1.message.reply({
            path: { message_id: original || root },
            data: { ...data, reply_in_thread: Boolean(root) }
          })
        : await api.im.v1.message.create({
            params: { receive_id_type: 'chat_id' },
            data: { ...data, receive_id: chat }
          })
    if (response.code !== 0) {
      throw new Error(`Feishu API code ${response.code ?? 'unknown'}`)
    }
    return true
  }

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
  const dispatcher = new Lark.EventDispatcher({ logger }).register({
    'card.action.trigger': (event) =>
      bot()
        ? authorization.callback(event)
        : { toast: { type: 'error', content: '机器人当前不可用' } },
    'im.message.receive_v1': receiveMessage
  })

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
  void ws
    .start({ eventDispatcher: dispatcher })
    .catch(() => console.warn('[feishu] could not start the event connection'))
  return {
    repliesFilled,
    stop: () => {
      stopped = true
      scheduler.stop()
      unwatchLocal()
      unwatch()
      ws.close({ force: true })
    }
  }
}
