import * as z from 'zod'
import { lazyZodSchema } from './schema/lazy-zod-schema'

const groupHistoryScope = 'im:message.group_msg'

export const larkPermissionScopes = {
  send: ['im:message:send_as_bot', 'im:message', 'im:message:send'],
  update: ['im:message:update'],
  direct: ['im:message.p2p_msg:readonly', 'im:message.p2p_msg'],
  groupMention: [
    'im:message.group_at_msg:readonly',
    'im:message.group_at_msg',
    'im:message.group_at_msg.include_bot:readonly',
    groupHistoryScope,
    'im:message.group_msg:readonly',
    'im:message.group_msg.include_bot:read'
  ],
  messageRead: ['im:message:readonly', 'im:message', 'im:message.history:readonly'],
  reactions: ['im:message.reactions:write_only', 'im:message'],
  resource: ['im:resource'],
  groupName: ['im:chat:read', 'im:chat:readonly', 'im:chat'],
  members: ['im:chat.members:read', 'im:chat:readonly', 'im:chat', 'im:chat.group_info:readonly'],
  botAccess: ['im:chat.members:bot_access'],
  groupHistory: [groupHistoryScope],
  collaborators: ['application:application:self_manage']
} satisfies Record<string, readonly [string, ...string[]]>

export type LarkPermissionCapability = keyof typeof larkPermissionScopes

export function isLarkPermissionCapability(id: string): id is LarkPermissionCapability {
  return Object.hasOwn(larkPermissionScopes, id)
}

export const larkPermissionIds = Object.keys(larkPermissionScopes).filter(
  isLarkPermissionCapability
)

export const LARK_SETUP_TENANT_SCOPES: readonly string[] = larkPermissionIds.map(
  (id) => larkPermissionScopes[id][0]
)

export const feishuPermissionGroups = {
  core: ['send', 'direct', 'groupMention', 'update', 'resource'],
  names: ['groupName', 'messageRead', 'members', 'botAccess', 'reactions', 'collaborators'],
  additional: ['groupHistory']
} as const satisfies Record<string, readonly LarkPermissionCapability[]>

export function isFeishuPermissionRequired(id: LarkPermissionCapability) {
  return id === 'members' || feishuPermissionGroups.core.some((core) => core === id)
}

export function isFeishuExtendedPermission(id: LarkPermissionCapability) {
  return feishuPermissionGroups.additional.some((extra) => extra === id)
}

export const feishuPermissionReportSchema = lazyZodSchema(() =>
  z.object({
    checks: z.array(
      z.object({
        id: z.enum([...larkPermissionIds, 'directory', 'personName']),
        optional: z.boolean(),
        status: z.enum(['granted', 'pending', 'missing', 'unknown']),
        scope: z.string()
      })
    ),
    applyScopes: z.array(z.string()),
    probes: z.array(
      z.object({
        id: z.enum(['ownerName', 'authorizedName', 'groupName', 'members', 'groupHistory']),
        status: z.enum(['ok', 'noName', 'noSample', 'restricted', 'failed']),
        code: z.number().optional()
      })
    ),
    events: z.object({
      connected: z.boolean(),
      messageObserved: z.boolean().optional(),
      cardObserved: z.boolean().optional()
    })
  })
)

export type FeishuPermissionReport = z.infer<typeof feishuPermissionReportSchema>
export type LarkReportedPermission = FeishuPermissionReport['checks'][number] & {
  id: LarkPermissionCapability
}
