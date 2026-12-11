import type { Client } from '@larksuiteoapi/node-sdk'
import { externalConversationTitle } from '../../shared/external-conversation-title'
import { feishuLocation, type FeishuBinding, type routeFeishuMessage } from './feishu-routing'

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
          (async () => {
            // Message metadata includes names without granting access to the contact directory.
            const message = await api.im.v1.message
              .get({
                path: { message_id: deliveryId },
                params: { with_sender_name: true }
              })
              .catch(() => undefined)
            const sender = message?.data?.items?.find(
              (item) => item.sender?.id === senderId
            )?.sender
            if (sender?.sender_name || sender?.sender_i18n_names?.zh_cn) {
              return sender.sender_name || sender.sender_i18n_names?.zh_cn
            }
            return api.contact.v3.user
              .get({
                path: { user_id: senderId },
                params: { user_id_type: 'open_id' }
              })
              .then((result) => result.data?.user?.name)
          })()
        )
  const groupName =
    !group || alias
      ? undefined
      : await resolveName(
          api.im.v1.chat.get({ path: { chat_id: chatId } }).then((result) => result.data?.name)
        )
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
