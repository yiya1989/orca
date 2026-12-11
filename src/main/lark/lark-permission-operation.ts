import type {
  BotFeishuInput,
  BotFeishuResult
} from '../../shared/connector-bot-lark-management-contract'
import type { Slot } from './lark-connection-view'
import type { FeishuBinding } from './lark-routing'

export async function inspectFeishuApp(
  credentials: Pick<FeishuBinding, 'appId' | 'appSecret' | 'domain'>
) {
  const Lark = await import('@larksuiteoapi/node-sdk')
  const { feishuClientOptions } = await import('./lark-sdk-client')
  return new Lark.Client(feishuClientOptions(credentials))
}

type PermissionInput = Extract<
  BotFeishuInput,
  {
    action: 'previewPermissions' | 'checkPermissions' | 'applyPermissions'
  }
>

export async function manageFeishuPermissions(
  input: PermissionInput,
  slot: Slot | undefined,
  active: () => boolean
): Promise<BotFeishuResult> {
  const draft =
    input.action === 'previewPermissions'
      ? input
      : input.action === 'applyPermissions' && input.credentials
        ? { ...input.credentials, appId: input.appId }
        : undefined
  if (draft ? !!slot : slot?.binding.botId !== input.botId) {
    return { ok: false, error: draft ? 'app_already_bound' : 'connection_not_found' }
  }
  const api = await inspectFeishuApp(draft ?? slot!.binding)
  const { applyFeishuScopes, readFeishuScopes } = await import('./lark-scope-check')
  if (input.action === 'applyPermissions') {
    await applyFeishuScopes(api, input.reviewedScopes, active)
    return { ok: true, connections: [] }
  }
  if (draft) {
    const { readFeishuBotIdentity } = await import('./lark-sdk-client')
    await readFeishuBotIdentity(api)
  }
  const { probeFeishuPermissions } = await import('./lark-permission-probes')
  const [scopes, probes] = await Promise.all([
    readFeishuScopes(api),
    probeFeishuPermissions(api, slot)
  ])
  const host = slot?.host
  return {
    ok: true,
    connections: [],
    permissions: {
      ...scopes,
      probes,
      events: {
        connected: host?.health.status === 'connected'
      }
    }
  }
}
