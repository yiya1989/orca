// 作用：保存授权前最后一次有效提及，并还原原始消息用于授权后处理。
// 核心：校验用户和机器人提及、保留原消息内容/线程/时间、复用正常路由。
// 伪代码：解析事件 → 校验有效提及 → 提取快照 → 授权后恢复原事件。
import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  feishuAuthorizationRequest,
  feishuMessageEvent,
  routeFeishuMessage,
  type FeishuBinding
} from './feishu-routing'

const messageId = z.lazy(() => z.string().regex(/^om_[a-zA-Z0-9_]+$/))
export const feishuPendingMessageSchema = lazyZodSchema(() =>
  z.strictObject({
    messageId,
    rootId: messageId.or(z.literal('')),
    messageType: z.enum(['text', 'post']),
    content: z.string(),
    mentions: z.array(
      z.object({ key: z.string().min(1), id: z.object({ open_id: z.string().optional() }) })
    ),
    createdAt: z.number().finite().nonnegative()
  })
)
export type FeishuPendingMessage = z.infer<typeof feishuPendingMessageSchema>

export function feishuPendingMessage(binding: FeishuBinding, event: unknown) {
  const parsed = feishuMessageEvent.safeParse(event)
  if (
    !parsed.success ||
    !feishuAuthorizationRequest(binding, event, () => true) ||
    !routeFeishuMessage(
      binding,
      event,
      undefined,
      () => true,
      () => true
    )
  ) {
    return null
  }
  const message = parsed.data.message
  return feishuPendingMessageSchema.parse({
    messageId: message.message_id,
    rootId: message.root_id || '',
    messageType: message.message_type,
    content: message.content,
    mentions: message.mentions ?? [],
    createdAt: message.create_time ? Number(message.create_time) : Date.now()
  })
}

export function feishuPendingMessageEvent(
  chatId: string,
  userId: string,
  message: FeishuPendingMessage
) {
  return {
    sender: { sender_type: 'user', sender_id: { open_id: userId } },
    message: {
      message_id: message.messageId,
      root_id: message.rootId,
      create_time: String(message.createdAt),
      chat_id: chatId,
      chat_type: 'group',
      message_type: message.messageType,
      content: message.content,
      mentions: message.mentions
    }
  }
}
