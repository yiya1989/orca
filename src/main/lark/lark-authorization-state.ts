import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { FeishuBinding } from './lark-routing'
import { feishuPendingMessageSchema } from './lark-pending-message'

export const DAY_MS = 24 * 60 * 60 * 1000
export const REQUEST_TTL_MS = DAY_MS
export const GROUP_IDLE_MS = 60 * DAY_MS
const chatId = z.lazy(() => z.string().regex(/^oc_[a-zA-Z0-9_]+$/))
const userId = z.lazy(() => z.string().regex(/^ou_[a-zA-Z0-9_]+$/))
const requestSchema = lazyZodSchema(() =>
  z.strictObject({
    token: z.string().regex(/^[a-f0-9]{48}$/),
    chatId,
    userId,
    cardId: z.string().regex(/^om_[a-zA-Z0-9_]+$/),
    expires: z.number().finite(),
    approved: z.boolean(),
    grantExpiresAt: z.number().finite().optional(),
    latestMessage: feishuPendingMessageSchema.optional(),
    replayPending: z.boolean().optional(),
    replayCompleted: z.boolean().optional()
  })
)
export type FeishuAuthorizationRequest = z.infer<typeof requestSchema>
const grantSchema = lazyZodSchema(() =>
  z.strictObject({
    chatId,
    userId,
    approvedAt: z.number().finite(),
    expiresAt: z.number().finite()
  })
)
const stateV2 = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(2),
    scope: z.string(),
    enabledGroups: z.array(chatId).default([]),
    grants: z.array(grantSchema),
    requests: z.array(requestSchema)
  })
)
const historySchema = lazyZodSchema(() =>
  z.strictObject({
    users: z.array(userId),
    lastActivityAt: z.number().finite(),
    permanent: z.literal(true).optional(),
    manuallyDisabled: z.literal(true).optional()
  })
)
const stateSchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(3),
    scope: z.string(),
    enabledGroups: z.array(chatId),
    grants: z.array(grantSchema),
    requests: z.array(requestSchema),
    history: z.record(chatId, historySchema),
    legacyGroupsAdopted: z.literal(true).optional()
  })
)
export type FeishuAuthorizationState = z.infer<typeof stateSchema>
const legacySchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    scope: z.string(),
    grants: z.array(z.tuple([chatId, userId])),
    requests: z.array(requestSchema)
  })
)

const authorizationScope = (binding: FeishuBinding) =>
  JSON.stringify([
    ...(binding.domain === 'lark' ? ['lark'] : []),
    binding.appId,
    binding.botId,
    binding.ownerOpenId ?? ''
  ])

export async function feishuAuthorizationFile(userDataPath: string, binding: FeishuBinding) {
  if (!/^cli_[a-zA-Z0-9_]+$/.test(binding.appId)) {
    throw new Error('app_id: invalid authorization file identity')
  }
  if (binding.domain === 'lark') {
    return join(userDataPath, `lark-group-authorizations-${binding.appId}.json`)
  }
  const legacy = join(userDataPath, 'feishu-group-authorizations.json')
  const scope = authorizationScope(binding)
  try {
    const parsed: unknown = JSON.parse(await readFile(legacy, 'utf8'))
    const previous = z.object({ scope: z.string() }).parse(parsed)
    if (previous.scope === scope) {
      return legacy
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error
    }
  }
  return join(userDataPath, `feishu-group-authorizations-${binding.appId}.json`)
}

export async function loadFeishuAuthorizationState(file: string, binding: FeishuBinding) {
  const scope = authorizationScope(binding)
  const empty: FeishuAuthorizationState = {
    version: 3,
    scope,
    enabledGroups: [],
    grants: [],
    requests: [],
    history: {}
  }
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    const current = stateSchema.safeParse(parsed)
    if (current.success) {
      return { state: current.data.scope === scope ? current.data : empty, migrated: false }
    }
    const previous = stateV2.safeParse(parsed)
    if (previous.success) {
      const old = previous.data
      if (old.scope !== scope) {
        return { state: empty, migrated: false }
      }
      return { state: upgradeHistory({ ...old, version: 3, history: {} }), migrated: true }
    }
    const legacy = legacySchema.parse(parsed)
    if (legacy.scope !== scope) {
      return { state: empty, migrated: false }
    }
    // Legacy grants did not store approval time; preserve the original file timestamp once.
    const approvedAt = (await stat(file)).mtimeMs
    const expiresAt = approvedAt + binding.authorizationExpiryDays * DAY_MS
    const grants = legacy.grants.map(([chat, user]) => ({
      chatId: chat,
      userId: user,
      approvedAt,
      expiresAt
    }))
    const state: FeishuAuthorizationState = {
      version: 3,
      scope,
      enabledGroups: [],
      history: {},
      grants,
      requests: legacy.requests.map((request) => ({
        ...request,
        ...(request.approved &&
        grants.some((grant) => grant.chatId === request.chatId && grant.userId === request.userId)
          ? { grantExpiresAt: expiresAt }
          : {})
      }))
    }
    return { state: upgradeHistory(state), migrated: true }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { state: empty, migrated: false }
    }
    throw error
  }
}

function upgradeHistory(state: FeishuAuthorizationState) {
  const now = Date.now()
  for (const id of state.enabledGroups) {
    state.history[id] = { users: [], lastActivityAt: now }
  }
  for (const { chatId, userId } of [
    ...state.grants,
    ...state.requests.filter((request) => request.approved)
  ]) {
    const row = (state.history[chatId] ??= { users: [], lastActivityAt: now })
    if (!row.users.includes(userId)) {
      row.users.push(userId)
    }
  }
  return state
}
