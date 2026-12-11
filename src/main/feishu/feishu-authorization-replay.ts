// 作用：授权成功后处理最后一次提及，并在暂时失败或重启后继续尝试。
// 核心：读取持久队列、兼容旧申请、复用消息接收链路、成功后清除待处理状态。
// 伪代码：读取已批准申请 → 恢复最后消息 → 正常接收 → 标记完成；失败保留重试。
import type * as Lark from '@larksuiteoapi/node-sdk'
import type { FeishuAuthorizationStore } from './feishu-authorization-store'
import type { FeishuBinding } from './feishu-routing'
import { feishuPendingMessage, feishuPendingMessageEvent } from './feishu-pending-message'

export function feishuAuthorizationReplay(
  api: Lark.Client,
  binding: FeishuBinding,
  store: FeishuAuthorizationStore
) {
  let replaying = false
  async function recover(chatId: string, userId: string, approvedAt: number) {
    let pageToken: string | undefined
    for (let page = 0; page < 5; page++) {
      const response = await api.im.v1.message.list({
        params: {
          container_id_type: 'chat',
          container_id: chatId,
          page_size: 50,
          sort_type: 'ByCreateTimeDesc',
          end_time: String(Math.ceil(approvedAt / 1000)),
          page_token: pageToken
        }
      })
      if (response.code !== 0) {
        throw new Error(`authorization replay history API code ${response.code ?? 'unknown'}`)
      }
      for (const message of response.data?.items ?? []) {
        if (
          message.deleted ||
          message.sender?.sender_type !== 'user' ||
          message.sender.id !== userId ||
          Number(message.create_time) > approvedAt
        ) {
          continue
        }
        const pending = feishuPendingMessage(binding, {
          sender: { sender_type: 'user', sender_id: { open_id: userId } },
          message: {
            ...message,
            chat_id: chatId,
            chat_type: 'group',
            message_type: message.msg_type,
            content: message.body?.content,
            mentions: message.mentions?.map((mention) => ({
              key: mention.key,
              id: { open_id: mention.id }
            }))
          }
        })
        if (pending) {
          return pending
        }
      }
      if (!response.data?.has_more) {
        break
      }
      pageToken = response.data.page_token
    }
    return null
  }

  return async (receive: (event: unknown) => Promise<boolean>) => {
    if (replaying) {
      return
    }
    replaying = true
    try {
      for (const row of store.pendingReplays()) {
        try {
          const message =
            row.latestMessage ?? (await recover(row.chatId, row.userId, row.approvedAt))
          if (!message) {
            console.warn('[feishu] authorization replay original message unavailable:', row.chatId)
            await store.finishReplay(row.token)
            continue
          }
          if (!row.latestMessage) {
            await store.recoverReplay(row.token, message)
          }
          if (await receive(feishuPendingMessageEvent(row.chatId, row.userId, message))) {
            await store.finishReplay(row.token, message.messageId)
            console.info(
              '[feishu] authorization last message admitted:',
              row.chatId,
              message.messageId
            )
          }
        } catch (error) {
          console.warn('[feishu] authorization last message still queued; will retry:', error)
        }
      }
    } finally {
      replaying = false
    }
  }
}
