// 作用：接收群消息时按 owner 身份启用新群，并复用现有消息路由。
// 核心：有效 owner @消息 → 原子保存群权限 → 路由；其他用户仍走既有授权。
// 伪代码：解析群内提及 → 校验 owner 和文本 → 保存新群 → 按实时权限路由。
import type { FeishuAuthorizationStore } from './feishu-authorization-store'
import {
  feishuAuthorizationRequest,
  routeFeishuMessage,
  type FeishuBinding
} from './feishu-routing'

export async function routeAuthorizedFeishuMessage(
  binding: FeishuBinding,
  event: unknown,
  store: FeishuAuthorizationStore,
  isLinkedThread: (externalId: string) => boolean = () => false
) {
  const candidate = feishuAuthorizationRequest(binding, event, () => true)
  if (
    candidate &&
    candidate.userId === binding.ownerOpenId &&
    !store.groupAllowed(candidate.chatId) &&
    routeFeishuMessage(binding, event, undefined, undefined, () => true)
  ) {
    try {
      await store.enableGroup(candidate.userId, candidate.chatId)
    } catch (error) {
      console.warn('[feishu] owner group activation failed; message rejected:', error)
      return null
    }
  }
  return routeFeishuMessage(
    binding,
    event,
    isLinkedThread,
    (chatId, userId) => store.allowed(chatId, userId),
    (chatId) => store.groupAllowed(chatId)
  )
}
