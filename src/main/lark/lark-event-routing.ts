import type { FeishuAuthorizationStore } from './lark-authorization-store'
import {
  canActivateFeishuGroup,
  feishuAuthorizationRequest,
  routeFeishuMessage,
  type FeishuBinding
} from './lark-routing'

export async function routeAuthorizedFeishuMessage(
  binding: FeishuBinding,
  event: unknown,
  store: FeishuAuthorizationStore,
  isLinkedThread: (externalId: string) => boolean = () => false
) {
  const candidate = feishuAuthorizationRequest(binding, event, () => true)
  if (
    candidate &&
    canActivateFeishuGroup(binding, candidate.userId) &&
    !store.groupAllowed(candidate.chatId) &&
    routeFeishuMessage(binding, event, undefined, undefined, () => true)
  ) {
    try {
      await store.enableGroup(candidate.userId, candidate.chatId)
    } catch (error) {
      console.warn('[feishu] group activation failed; message rejected:', error)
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
