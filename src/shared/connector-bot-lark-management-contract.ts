import * as z from 'zod'
import { lazyZodSchema } from './schema/lazy-zod-schema'
import type { FeishuPermissionReport } from './lark-permission-report'

export const BotFeishu = lazyZodSchema(() => {
  const botId = z.string().min(1)
  const appId = z.string().regex(/^cli_[a-zA-Z0-9_]+$/)
  const userId = z.string().regex(/^ou_[a-zA-Z0-9_]+$/)
  const chatId = z.string().regex(/^oc_[a-zA-Z0-9_]+$/)
  const appSecret = z.string().min(1).max(512)
  const credentials = { domain: z.enum(['feishu', 'lark']), appSecret }
  const scope = { botId, appId }
  return z.discriminatedUnion('action', [
    z.strictObject({ botId, action: z.literal('read') }),
    z.strictObject({
      ...scope,
      action: z.literal('connect'),
      ...credentials
    }),
    z.strictObject({ ...scope, ...credentials, action: z.literal('previewPermissions') }),
    z.strictObject({ ...scope, action: z.literal('checkPermissions') }),
    z.strictObject({
      ...scope,
      action: z.literal('applyPermissions'),
      credentials: z.strictObject(credentials).optional(),
      reviewedScopes: z.array(z.string().min(1).max(128)).min(1).max(32)
    }),
    z.strictObject({ ...scope, action: z.literal('refreshCollaborators') }),
    z.strictObject({ ...scope, action: z.literal('rotateSecret'), appSecret }),
    z.strictObject({ ...scope, action: z.literal('reconnect') }),
    z.strictObject({ ...scope, action: z.literal('test') }),
    z.strictObject({ ...scope, action: z.literal('disconnect') }),
    z.strictObject({
      ...scope,
      action: z.literal('policy'),
      authorizationExpiryDays: z.number().int().min(1).max(3650)
    }),
    z.strictObject({
      ...scope,
      action: z.literal('approve'),
      requestId: z.string().min(1).max(128)
    }),
    z.strictObject({ ...scope, action: z.literal('revoke'), userId, chatId }),
    z.strictObject({
      ...scope,
      action: z.literal('setGroupPermanent'),
      chatId,
      permanent: z.boolean()
    }),
    z.strictObject({ ...scope, action: z.literal('disableGroup'), chatId })
  ])
})

export type BotFeishuInput = z.infer<typeof BotFeishu>
export type FeishuConnection = {
  appId: string
  domain: 'feishu' | 'lark'
  name: string | null
  status: 'connecting' | 'connected' | 'failed'
  reason: string | null
  lastReceivedAt: number | null
  lastSentAt: number | null
  ownerOpenId?: string
  botOpenId?: string
  allowedUsers: readonly string[]
  collaboratorAccess?: boolean
  allowedUserNames?: Readonly<Record<string, string>>
  authorizationExpiryDays: number
  enabledGroups: readonly string[]
  permanentGroups: readonly string[]
  groupNames?: Readonly<Record<string, string>>
  grantUserNames?: Readonly<Record<string, string>>
  requestUserNames?: Readonly<Record<string, string>>
  grants: readonly { chatId: string; userId: string; expiresAt: number }[]
  requests: readonly { id: string; chatId: string; userId: string; expiresAt: number }[]
}
export type BotFeishuResult =
  | { ok: true; connections: FeishuConnection[]; permissions?: FeishuPermissionReport }
  | { ok: false; error: string }
