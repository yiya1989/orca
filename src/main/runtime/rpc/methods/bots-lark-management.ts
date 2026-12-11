import {
  BotFeishu,
  type BotFeishuResult
} from '../../../../shared/connector-bot-lark-management-contract'
import { defineMethod } from '../core'
import { ownerOnly } from './bots-caller-gates'

const publicErrors = new Set([
  'bot_identity_unavailable',
  'bot_identity_mismatch',
  'collaborators_unavailable',
  'collaborator_owner_changed',
  'event_connection_failed',
  'config_changed_on_disk',
  'permission_check_unavailable',
  'permission_bundle_changed',
  'permission_apply_unavailable',
  'host_unavailable'
])

export const BOT_FEISHU_METHOD = defineMethod({
  name: 'bots.feishu.configure',
  permission: 'workspace',
  share: 'not-shared',
  params: BotFeishu,
  handler: async (params, context): Promise<BotFeishuResult> => {
    ownerOnly(context, 'Only the Bot owner can manage Feishu connections.')
    const { runtime } = context
    if (!runtime.bots.enabled() || !runtime.feishuHost) {
      return { ok: false, error: 'host_unavailable' }
    }
    try {
      return await runtime.feishuHost.configure(params)
    } catch (error) {
      const code =
        error instanceof Error && publicErrors.has(error.message)
          ? error.message
          : 'configuration_failed'
      return { ok: false, error: code }
    }
  }
})
