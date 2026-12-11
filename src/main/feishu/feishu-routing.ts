import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { feishuMessageText } from './feishu-message-text'

const userId = z.lazy(() => z.string().regex(/^ou_[a-zA-Z0-9_]+$/))
const chatId = z.lazy(() => z.string().regex(/^oc_[a-zA-Z0-9_]+$/))
const messageId = z.lazy(() => z.string().regex(/^om_[a-zA-Z0-9_]+$/))
const appId = z.lazy(() => z.string().regex(/^cli_[a-zA-Z0-9_]+$/))

export const feishuBinding = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    appId,
    appSecret: z.string().min(1),
    botOpenId: userId.optional(),
    ownerOpenId: userId.optional(),
    authorizationExpiryDays: z.number().int().min(1).max(3650).default(30),
    allowedUsers: z.array(userId).min(1),
    allowedGroups: z.array(chatId).default([]),
    conversationNames: z.record(z.string(), z.string().trim().min(1).max(120)).optional()
  })
)
export type FeishuBinding = z.infer<typeof feishuBinding>

const location = lazyZodSchema(() =>
  z.union([
    z.tuple([appId, chatId, messageId, z.literal('')]),
    z.tuple([appId, chatId, z.literal(''), userId])
  ])
)
type Location = z.infer<typeof location>

export function feishuLocation(externalId: string): Location | null {
  const segments = externalId.split(':')
  if (segments.length === 5 && /^[a-f0-9]{64}$/.test(segments[4])) {
    segments.pop()
  }
  const parsed = location.safeParse(segments)
  return parsed.success ? parsed.data : null
}

/** Keep the familiar chat for its original bot, but isolate a later manual rebind. */
export function feishuConversationId(
  externalId: string,
  botScope: string,
  linkedToAnotherBot: boolean
): string {
  return linkedToAnotherBot ? `${externalId}:${botScope}` : externalId
}

export function feishuMessageId(value: string): string | null {
  return messageId.safeParse(value).success ? value : null
}

export const feishuMessageEvent = lazyZodSchema(() =>
  z.object({
    sender: z.object({
      sender_type: z.literal('user'),
      sender_id: z.object({ open_id: userId })
    }),
    message: z.object({
      message_id: messageId,
      create_time: z.string().regex(/^\d+$/).optional(),
      root_id: messageId.nullish().or(z.literal('')),
      chat_id: chatId,
      chat_type: z.enum(['p2p', 'group']),
      message_type: z.string(),
      content: z.string(),
      mentions: z
        .array(
          z.object({ key: z.string().min(1), id: z.object({ open_id: z.string().optional() }) })
        )
        .nullish()
    })
  })
)

export function routeFeishuMessage(
  binding: FeishuBinding,
  event: unknown,
  isLinkedThread: (externalId: string) => boolean = () => false,
  isGroupUserAllowed: (chatId: string, userId: string) => boolean = () => false,
  isGroupAllowed: (chatId: string) => boolean = (chatId) => binding.allowedGroups.includes(chatId)
) {
  const parsed = feishuMessageEvent.safeParse(event)
  if (!parsed.success) {
    return null
  }
  const { message, sender } = parsed.data
  if (!['text', 'post'].includes(message.message_type)) {
    return null
  }
  const senderId = sender.sender_id.open_id
  const group = message.chat_type === 'group'
  if (
    !binding.allowedUsers.includes(senderId) &&
    !(group && senderId === binding.ownerOpenId) &&
    !(group && isGroupUserAllowed(message.chat_id, senderId))
  ) {
    return null
  }
  const botMentions = binding.botOpenId
    ? (message.mentions ?? []).filter(({ id }) => id.open_id === binding.botOpenId)
    : []
  const target: Location = group
    ? [binding.appId, message.chat_id, message.root_id || message.message_id, '']
    : [binding.appId, message.chat_id, '', senderId]
  if (
    group &&
    (!isGroupAllowed(message.chat_id) ||
      (botMentions.length === 0 && !(message.root_id && isLinkedThread(target.join(':')))))
  ) {
    return null
  }
  const body = feishuMessageText(message.message_type, message.content, botMentions)
  if (body === null) {
    return null
  }
  const text = botMentions.reduce((value, { key }) => value.replaceAll(key, ''), body).trim()
  if (!text) {
    return null
  }
  return {
    externalId: target.join(':'),
    text,
    senderId,
    deliveryId: message.message_id,
    chatId: message.chat_id,
    group
  }
}

export function feishuAuthorizationRequest(
  binding: FeishuBinding,
  event: unknown,
  isGroupAllowed: (chatId: string) => boolean = (chatId) => binding.allowedGroups.includes(chatId)
) {
  const parsed = feishuMessageEvent.safeParse(event)
  if (!parsed.success) {
    return null
  }
  const { message, sender } = parsed.data
  if (
    message.chat_type !== 'group' ||
    !isGroupAllowed(message.chat_id) ||
    !binding.botOpenId ||
    !message.mentions?.some(({ id }) => id.open_id === binding.botOpenId)
  ) {
    return null
  }
  return {
    chatId: message.chat_id,
    userId: sender.sender_id.open_id,
    messageId: message.message_id,
    thread: Boolean(message.root_id)
  }
}
