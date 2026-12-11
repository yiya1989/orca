import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { readStoredCredentialToken } from '../credentials/integration-credential-file'
import { feishuBinding, type FeishuBinding } from './lark-routing'

const larkCredentialFields = lazyZodSchema(() =>
  z.object({
    app_id: z.string().optional(),
    app_secret: z.string().optional(),
    domain: z.enum(['feishu', 'lark']).optional(),
    owner_open_id: z.string().optional(),
    scanning_open_id: z.string().optional(),
    group_messages_authorized: z.boolean().optional()
  })
)

const orcaConfig = lazyZodSchema(() =>
  larkCredentialFields
    .extend({
      botId: z.string(),
      credentials: z.string().min(1).optional(),
      credential_ref: z.uuid().optional(),
      native: z.literal(true).optional(),
      collaborator_access: z.literal(true).optional(),
      bot_open_id: z.string().optional(),
      allowed_users: z.array(z.string()).optional(),
      allowed_groups: z.array(z.string()).optional(),
      conversation_names: z.record(z.string(), z.string()).optional(),
      authorization_expiry_days: z.number().int().min(1).max(3650).optional(),
      appId: z.string().optional(),
      appSecret: z.string().optional(),
      botOpenId: z.string().optional(),
      allowedUsers: z.array(z.string()).optional(),
      allowedGroups: z.array(z.string()).optional()
    })
    .strict()
)

function parse<T>(raw: string, schema: z.ZodType<T>, label: string): T {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error(`${label}: invalid JSON`)
  }
  const result = schema.safeParse(data)
  if (!result.success) {
    throw new Error(
      `${label}: invalid configuration (${result.error.issues
        .map((issue) => issue.path.join('.') || 'root')
        .join(', ')})`
    )
  }
  return result.data
}

export async function loadFeishuBinding(raw: string, file: string): Promise<FeishuBinding> {
  const local = parse(raw, orcaConfig, 'feishu-bot.json')
  return resolveBinding(local, file)
}

export type FeishuConfigEntry = z.infer<typeof orcaConfig>

export function feishuCredentialPath(file: string, ref: string) {
  return resolve(dirname(file), `feishu-credential-${ref}.token`)
}

export function parseFeishuConfig(raw: string): { bots: FeishuConfigEntry[] } {
  return parse(raw, z.strictObject({ bots: z.array(orcaConfig) }), 'feishu-bot.json')
}

export async function loadFeishuBindings(raw: string, file: string): Promise<FeishuBinding[]> {
  const config = parseFeishuConfig(raw)
  const bindings: FeishuBinding[] = []
  const apps = new Set<string>()
  for (const [index, local] of config.bots.entries()) {
    const binding = await resolveBinding(local, file).catch((error: Error) => {
      throw new Error(`bots.${index}: ${error.message}`)
    })
    if (apps.has(binding.appId)) {
      throw new Error(`bots.${index}.app_id: duplicate Feishu app`)
    }
    apps.add(binding.appId)
    bindings.push(binding)
  }
  return bindings
}

async function resolveBinding(
  local: z.infer<typeof orcaConfig>,
  file: string
): Promise<FeishuBinding> {
  let imported: z.infer<typeof larkCredentialFields> | undefined
  let savedSecret: string | null = null
  if (local.native) {
    if (
      local.credential_ref ||
      local.credentials ||
      local.app_secret !== undefined ||
      local.appSecret !== undefined
    ) {
      throw new Error('native: cannot combine credential sources')
    }
    const { defaultLarkCredentialStorePath, LarkCredentialStore } =
      await import('./lark-credential-store')
    const app = await new LarkCredentialStore(defaultLarkCredentialStorePath(dirname(file))).getApp(
      local.app_id ?? ''
    )
    if (
      !app ||
      app.botId !== local.botId ||
      app.region !== local.domain ||
      app.ownerOpenId !== local.owner_open_id ||
      !app.ownerOpenId ||
      app.ownerConfirmed === false
    ) {
      throw new Error('native: confirmed Lark installation not found')
    }
    savedSecret = app.appSecret
  }
  if (local.credential_ref) {
    if (local.credentials || local.app_secret !== undefined || local.appSecret !== undefined) {
      throw new Error('credential_ref: cannot combine with legacy credentials')
    }
    savedSecret = await readStoredCredentialToken(
      'Feishu',
      await readFile(feishuCredentialPath(file, local.credential_ref))
    )
    if (!savedSecret) {
      throw new Error('credential_ref: empty credential')
    }
  }
  if (local.credentials) {
    const path = resolve(dirname(file), local.credentials)
    let contents: string
    try {
      contents = await readFile(path, 'utf8')
    } catch {
      throw new Error('credentials: could not read the referenced file')
    }
    imported = parse(contents, larkCredentialFields, 'credentials')
    if ((local.app_id ?? local.appId) && (local.app_id ?? local.appId) !== imported.app_id) {
      throw new Error('app_id: must match the credentials file')
    }
    if (local.app_secret !== undefined || local.appSecret !== undefined) {
      throw new Error('app_secret: remove the inline secret when using credentials')
    }
  }
  const owner = imported?.owner_open_id ?? local.owner_open_id
  if (imported?.domain && local.domain && imported.domain !== local.domain) {
    throw new Error('domain: must match the credentials file')
  }
  const allowedGroups = local.allowed_groups ?? local.allowedGroups ?? []
  const botOpenId = local.bot_open_id ?? local.botOpenId
  if (allowedGroups.length && !botOpenId) {
    throw new Error('bot_open_id: required when allowed_groups is non-empty')
  }
  if (
    (allowedGroups.length || botOpenId) &&
    (imported?.group_messages_authorized === false || local.group_messages_authorized === false)
  ) {
    throw new Error('allowed_groups/bot_open_id: group messaging was not authorized')
  }
  const result = feishuBinding.safeParse({
    botId: local.botId,
    appId: imported ? imported.app_id : (local.app_id ?? local.appId),
    appSecret:
      savedSecret ?? (imported ? imported.app_secret : (local.app_secret ?? local.appSecret)),
    domain: imported?.domain ?? local.domain,
    botOpenId,
    ownerOpenId: owner,
    collaboratorAccess: local.collaborator_access,
    authorizationExpiryDays: local.authorization_expiry_days,
    allowedUsers: local.allowed_users ?? local.allowedUsers ?? (owner ? [owner] : undefined),
    allowedGroups,
    conversationNames: local.conversation_names
  })
  if (!result.success) {
    throw new Error(
      `invalid binding (${result.error.issues.map((issue) => issue.path.join('.')).join(', ')})`
    )
  }
  return result.data
}
