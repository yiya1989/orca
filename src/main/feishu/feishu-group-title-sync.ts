import type { Client } from '@larksuiteoapi/node-sdk'
import type { ExternalConversationLink } from '../../shared/connectors/external-conversation-link'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { feishuDisplayNames } from './feishu-display-names'
import type { FeishuBinding, routeFeishuMessage } from './feishu-routing'

export function refreshFeishuGroupTitle(...args: Parameters<typeof syncFeishuGroupTitle>) {
  void syncFeishuGroupTitle(...args).catch(() =>
    console.warn('[feishu] group title synchronization failed; message was admitted')
  )
}

export async function syncFeishuGroupTitle(
  api: Client,
  binding: FeishuBinding,
  routed: NonNullable<ReturnType<typeof routeFeishuMessage>>,
  link: ExternalConversationLink | null | undefined,
  host: Pick<StructuredAgentSessionHost, 'deps' | 'setUserConversationName'> | null
) {
  if (!routed.group || !link?.title || !host) {
    return
  }
  const record = host.deps.store.getConversation(link.sessionId)
  const before = record?.conversationName
  if (!before || (!before.startsWith('群聊•') && !before.startsWith('群聊：'))) {
    return
  }
  // The link keeps the opening ask across restarts; a follow-up never replaces its preview.
  const { groupName, conversationName } = await feishuDisplayNames(api, binding, {
    ...routed,
    text: link.title
  })
  if (!groupName || conversationName === before) {
    return
  }
  return host.setUserConversationName(link.sessionId, conversationName, 'rename', undefined, {
    expectedName: before,
    expectedNameSource: record.conversationNameSource ?? null
  })
}
