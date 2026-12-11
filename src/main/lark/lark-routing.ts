import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { feishuMessageText } from './lark-compat-message-text'
import { localSenderRole } from '../external-conversations/local-connector-admission'
import type { Bot } from '../../shared/bot-types'

const userId = z.lazy(() => z.string().regex(/^ou_[a-zA-Z0-9_]+$/))
const chatId = z.lazy(() => z.string().regex(/^oc_[a-zA-Z0-9_]+$/))
const messageId = z.lazy(() => z.string().regex(/^om_[a-zA-Z0-9_]+$/))
const appId = z.lazy(() => z.string().regex(/^cli_[a-zA-Z0-9_]+$/))

export const feishuBinding = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    appId,
    domain: z.enum(['feishu', 'lark']).optional(),
    appSecret: z.string().min(1),
    botOpenId: userId.optional(),
    ownerOpenId: userId.optional(),
    authorizationExpiryDays: z.number().int().min(1).max(3650).default(30),
    allowedUsers: z.array(userId).min(1),
    collaboratorAccess: z.literal(true).optional(),
    allowedGroups: z.array(chatId).default([]),
    conversationNames: z.record(z.string(), z.string().trim().min(1).max(120)).optional()
  })
)
export type FeishuBinding = z.infer<typeof feishuBinding> & {
  nativeMemberAllowed?: (userId: string) => boolean
}

export function nativeFeishuMemberAllowed(
  getBot: () => Pick<Bot, 'members'> | undefined,
  binding: FeishuBinding
) {
  return (userId: string) => {
    const bot = getBot()
    return (
      !!bot && localSenderRole(bot, 'lark', binding.appId, binding.ownerOpenId, userId) === 'member'
    )
  }
}

export function canAskFeishu(binding: FeishuBinding, userId: string) {
  return (
    userId === binding.ownerOpenId ||
    binding.allowedUsers.includes(userId) ||
    binding.nativeMemberAllowed?.(userId) === true
  )
}

export function canActivateFeishuGroup(binding: FeishuBinding, userId: string) {
  return (
    userId === binding.ownerOpenId ||
    binding.nativeMemberAllowed?.(userId) === true ||
    (binding.collaboratorAccess === true && canAskFeishu(binding, userId))
  )
}

const location = lazyZodSchema(() =>
  z.union([
    z.tuple([appId, chatId, messageId, z.literal('')]),
    z.tuple([appId, chatId, z.literal(''), userId])
  ])
)
type Location = z.infer<typeof location>

export function feishuLocation(
  externalId: string,
  domain?: FeishuBinding['domain']
): Location | null {
  const segments = externalId.split(':')
  const isLark = segments[0] === 'lark'
  if (domain && isLark !== (domain === 'lark')) {
    return null
  }
  if (isLark) {
    segments.shift()
  }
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
    !canAskFeishu(binding, senderId) &&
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
  // Keep historic Feishu keys and isolate international Lark conversations.
  const externalId = `${binding.domain === 'lark' ? 'lark:' : ''}${target.join(':')}`
  if (
    group &&
    (!isGroupAllowed(message.chat_id) ||
      (botMentions.length === 0 && !(message.root_id && isLinkedThread(externalId))))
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
    externalId,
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
