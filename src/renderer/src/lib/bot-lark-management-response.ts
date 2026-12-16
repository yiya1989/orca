import * as z from 'zod'
import { feishuPermissionReportSchema } from '../../../shared/lark-permission-report'

const id = z.string().min(1)
const text = z.string().nullable().catch(null)
const timestamp = z.number().min(-8.64e15).max(8.64e15)
const names = z.record(z.string(), z.string()).optional().catch(undefined)
const grant = z.object({ chatId: id, userId: id, expiresAt: timestamp })

function decodedList<T>(item: z.ZodType<T>) {
  return z
    .array(item.nullable().catch(null))
    .catch([])
    .transform((items) => items.flatMap((entry) => (entry === null ? [] : [entry])))
}

const response = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    permissions: feishuPermissionReportSchema.optional().catch(undefined),
    connections: z
      .array(
        z
          .object({
            appId: id,
            domain: z.enum(['feishu', 'lark']),
            name: text,
            status: z.enum(['connecting', 'connected', 'failed']).catch('failed'),
            reason: text,
            lastReceivedAt: timestamp.nullable().catch(null),
            lastSentAt: timestamp.nullable().catch(null),
            ownerOpenId: id.optional().catch(undefined),
            allowedUsers: decodedList(id),
            collaboratorAccess: z.boolean().optional().catch(undefined),
            allowedUserNames: names,
            authorizationExpiryDays: z.number().int().min(1).max(3650).optional().catch(undefined),
            enabledGroups: decodedList(id),
            permanentGroups: decodedList(id),
            groupNames: names,
            grantUserNames: names,
            requestUserNames: names,
            grants: decodedList(grant),
            requests: decodedList(grant.extend({ id }))
          })
          .nullable()
          .catch(null)
      )
      .transform((items) => items.filter((item) => item !== null))
  }),
  z.object({ ok: z.literal(false), error: id })
])

export type BotFeishuViewResult = z.infer<typeof response>
export type BotFeishuView = Extract<BotFeishuViewResult, { ok: true }>['connections'][number]

const hostUnavailable = 'host_unavailable'
export const feishuHostUnavailable = { ok: false, error: hostUnavailable } as const

export function decodeBotFeishuResponse(value: unknown): BotFeishuViewResult {
  const result = response.safeParse(value)
  return result.success ? result.data : feishuHostUnavailable
}
