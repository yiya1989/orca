import type { FeishuConnection } from '../../shared/connector-bot-lark-management-contract'
import type { FeishuAuthorizationStore } from './lark-authorization-store'
import type { FeishuConfigEntry } from './lark-config'
import type { FeishuHost } from './lark-compat-host'
import type { FeishuBinding } from './lark-routing'

export type Slot = {
  binding: FeishuBinding
  entry: FeishuConfigEntry
  authorization: FeishuAuthorizationStore
  host?: FeishuHost
}

export function readFeishuConnections(
  slots: ReadonlyMap<string, Slot>,
  botId: string,
  includeNames = false
): FeishuConnection[] {
  return [...slots.values()]
    .filter(({ binding }) => binding.botId === botId)
    .map((slot) => {
      const access = slot.authorization.accessSummary()
      const { ownerOpenId, allowedUsers } = slot.binding
      const askers = ownerOpenId ? [...new Set([ownerOpenId, ...allowedUsers])] : [...allowedUsers]
      const groupNames = includeNames
        ? slot.host?.groupNames([
            ...access.enabledGroups,
            ...access.grants.map(({ chatId }) => chatId),
            ...access.requests.map(({ chatId }) => chatId)
          ])
        : undefined
      return {
        appId: slot.binding.appId,
        domain: slot.binding.domain ?? 'feishu',
        ownerOpenId,
        botOpenId: slot.binding.botOpenId,
        allowedUsers: askers,
        collaboratorAccess: slot.entry.collaborator_access === true,
        allowedUserNames: includeNames
          ? slot.host?.allowedUserNames(askers, access.enabledGroups)
          : undefined,
        authorizationExpiryDays: slot.binding.authorizationExpiryDays,
        ...(slot.host?.health ?? {
          name: null,
          status: 'failed',
          reason: 'host_unavailable',
          lastReceivedAt: null,
          lastSentAt: null
        }),
        ...access,
        groupNames,
        grantUserNames: includeNames ? slot.host?.grantUserNames(access.grants) : undefined,
        requestUserNames: includeNames
          ? slot.host?.requestUserNames(slot.authorization.pendingNameSources())
          : undefined
      }
    })
}
