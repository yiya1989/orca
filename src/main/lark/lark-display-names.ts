import type { Client } from '@larksuiteoapi/node-sdk'
import { externalConversationTitle } from '../../shared/external-conversation-title'
import { feishuLocation, type FeishuBinding, type routeFeishuMessage } from './lark-routing'

// Naming is optional: metadata outages and missing directory permissions must not delay delivery.
async function resolveName(lookup: Promise<string | undefined>) {
  const timeout = AbortSignal.timeout(1500)
  return Promise.race([
    lookup.catch(() => undefined),
    new Promise<undefined>((done) =>
      timeout.addEventListener('abort', () => done(undefined), { once: true })
    )
  ])
}

export function readFeishuGroupName(api: Client, chatId: string) {
  return resolveName(
    Promise.resolve()
      .then(() => api.im.v1.chat.get({ path: { chat_id: chatId } }))
      .then((result) =>
        result.code === 0
          ? result.data?.i18n_names?.zh_cn?.trim() || result.data?.name?.trim() || undefined
          : undefined
      )
  )
}

function readMessageSenderName(api: Client, messageId: string, userId: string) {
  return resolveName(
    Promise.resolve()
      .then(() =>
        api.im.v1.message.get({
          path: { message_id: messageId },
          params: { with_sender_name: true }
        })
      )
      .then((result) => {
        if (result.code !== 0) {
          return undefined
        }
        const sender = result.data?.items?.find((item) => item.sender?.id === userId)?.sender
        return sender?.sender_i18n_names?.zh_cn?.trim() || sender?.sender_name?.trim() || undefined
      })
  )
}

function readContactName(api: Client, userId: string) {
  return resolveName(
    Promise.resolve()
      .then(() =>
        api.contact.v3.user.get({
          path: { user_id: userId },
          params: { user_id_type: 'open_id' }
        })
      )
      .then((result) =>
        result.code === 0 ? result.data?.user?.name?.trim() || undefined : undefined
      )
  )
}

export async function readFeishuCollaboratorName(
  api: Client,
  userId: string,
  chatIds: readonly string[]
) {
  const contact = await readContactName(api, userId)
  if (contact) {
    return contact
  }
  return readNameInGroups(
    api,
    userId,
    chatIds.slice(0, 5).map((chatId) => ({ chatId }))
  )
}

function readChatMemberName(api: Client, chatId: string, userId: string) {
  return resolveName(
    Promise.resolve().then(async () => {
      let pageToken: string | undefined
      for (let page = 0; page < 3; page += 1) {
        const result = await api.im.v1.chatMembers.get({
          path: { chat_id: chatId },
          params: { member_id_type: 'open_id', page_size: 100, page_token: pageToken }
        })
        if (result.code !== 0) {
          return undefined
        }
        const name = result.data?.items?.find(({ member_id }) => member_id === userId)?.name?.trim()
        if (name) {
          return name
        }
        if (!result.data?.has_more || !result.data.page_token) {
          return undefined
        }
        pageToken = result.data.page_token
      }
      return undefined
    })
  )
}

async function readNameInGroups(
  api: Client,
  userId: string,
  groups: readonly { chatId: string; approvedAt?: number }[]
) {
  const names = await Promise.all(
    groups.map(async ({ chatId, approvedAt }) => {
      const [member, messageId] = await Promise.all([
        readChatMemberName(api, chatId, userId),
        recentMessageFrom(api, chatId, userId)
      ])
      const recent = messageId && (await readMessageSenderName(api, messageId, userId))
      if (recent || member) {
        return recent || member
      }
      if (approvedAt === undefined) {
        return undefined
      }
      const historical = await recentMessageFrom(
        api,
        chatId,
        userId,
        String(Math.ceil(approvedAt / 1000))
      )
      return historical ? readMessageSenderName(api, historical, userId) : undefined
    })
  )
  return names.find(Boolean)
}

function recentMessageFrom(api: Client, chatId: string, userId: string, endTime?: string) {
  return resolveName(
    Promise.resolve()
      .then(() =>
        api.im.v1.message.list({
          params: {
            container_id_type: 'chat',
            container_id: chatId,
            sort_type: 'ByCreateTimeDesc',
            page_size: 50,
            end_time: endTime
          }
        })
      )
      .then((result) =>
        result.code === 0
          ? result.data?.items?.find(
              (item) =>
                !item.deleted && item.sender?.sender_type === 'user' && item.sender.id === userId
            )?.message_id
          : undefined
      )
  )
}

export type FeishuGrantNameSource = { chatId: string; userId: string; approvedAt: number }
export type FeishuRequestNameSource = { userId: string; messageId?: string }

export async function readFeishuRequestUserName(
  api: Client,
  userId: string,
  messageIds: readonly string[]
) {
  for (const id of messageIds.slice(0, 5)) {
    const name = await readMessageSenderName(api, id, userId)
    if (name) {
      return name
    }
  }
  return readContactName(api, userId)
}

export async function readFeishuGrantUserName(
  api: Client,
  userId: string,
  grants: readonly FeishuGrantNameSource[]
) {
  const contact = await readContactName(api, userId)
  if (contact) {
    return contact
  }

  return readNameInGroups(api, userId, grants.slice(0, 5))
}

export async function feishuDisplayNames(
  api: Client,
  binding: FeishuBinding,
  {
    group,
    senderId,
    chatId,
    externalId,
    deliveryId,
    text
  }: NonNullable<ReturnType<typeof routeFeishuMessage>>
) {
  const aliases = binding.conversationNames
  const alias = group
    ? (aliases?.[feishuLocation(externalId)?.[2] ?? ''] ?? aliases?.[chatId])
    : aliases?.[senderId]
  const name =
    group || alias
      ? undefined
      : await resolveName(
          readMessageSenderName(api, deliveryId, senderId).then(
            (sender) => sender ?? readContactName(api, senderId)
          )
        )
  const groupName = !group || alias ? undefined : await readFeishuGroupName(api, chatId)
  const preview = Array.from(text.replace(/\s+/g, ' ').trim())
  const suffix = group ? `•${preview.slice(0, 10).join('')}${preview.length > 10 ? '...' : ''}` : ''
  return {
    name,
    groupName: group ? (alias ?? groupName) : undefined,
    conversationName: externalConversationTitle(
      'feishu',
      `${group ? '群聊' : '单聊'}•${alias ?? (group ? groupName || '未命名群' : name || '未知用户')}${suffix}`
    )
  }
}
