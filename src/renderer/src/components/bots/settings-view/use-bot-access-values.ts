// Settings summaries share the enhanced connector's access state and expiry clock.
import { useTranslate } from '@/i18n/use-translate'
import { useAccessRequests } from '@/lib/bot-access-requests'
import { useBotFeishu } from '@/lib/bot-lark-management'
import { useNow } from '@/lib/window-activity/use-now'
import { botMembersFrom, type Bot } from '../../../../../shared/bot-types'
import { ACCOUNT_CONNECTORS, useBotConnectorState } from '../bot-connectors'
import { countValue, whoCanAskValue } from '../bot-settings-row-states'

function useBotAccessCounts(bot: Bot): {
  hasFeishu: boolean
  ready: boolean
  whoCanAsk: string | null
} {
  const t = useTranslate()
  const feishu = useBotFeishu(bot)
  const connections = feishu?.ok ? feishu.connections : []
  const requests = useAccessRequests().filter(
    (request) => request.botId === bot.id && request.hostId === bot.hostId
  ).length
  const people = ACCOUNT_CONNECTORS.filter(
    (connector) => connector.id !== 'google' && connector.id !== 'lark'
  ).reduce((sum, connector) => sum + botMembersFrom(bot.members, connector.id).length, 0)
  const feishuPeople = new Set<string>()
  const groups = new Set<string>()
  const pending = new Set<string>()
  const now = useNow(60_000, connections.length > 0)
  for (const link of connections) {
    const prefix = `${link.domain}:${link.appId}:`
    for (const id of link.allowedUsers) {
      if (id !== link.ownerOpenId) {
        feishuPeople.add(prefix + id)
      }
    }
    for (const grant of link.grants) {
      if (grant.expiresAt > now && grant.userId !== link.ownerOpenId) {
        feishuPeople.add(prefix + grant.userId)
      }
    }
    for (const id of link.enabledGroups) {
      groups.add(prefix + id)
    }
    for (const request of link.requests) {
      if (request.expiresAt > now) {
        pending.add(prefix + request.id)
      }
    }
  }
  for (const member of botMembersFrom(bot.members, 'lark')) {
    const app = bot.larkApps?.find((app) => app.appId === member.workspaceId)
    if (app && member.id !== app.ownerOpenId) {
      feishuPeople.add(`${app.region}:${app.appId}:${member.id}`)
    }
  }
  const who = whoCanAskValue(people + feishuPeople.size, requests + pending.size, t)
  const ready = feishu?.ok === true
  return {
    hasFeishu: connections.length > 0,
    ready,
    whoCanAsk: ready
      ? groups.size > 0
        ? `${who} · ${t('bots.settingsView.accessGroups', '{{count}} groups', {
            count: groups.size,
            defaultValue_one: '{{count}} group'
          })}`
        : who
      : null
  }
}

export function useBotWhoCanAskValue(bot: Bot): string | null {
  return useBotAccessCounts(bot).whoCanAsk
}

export function useBotAccessValues(bot: Bot): {
  connectors: string | null
  whoCanAsk: string | null
} {
  const state = useBotConnectorState(bot)
  const counts = useBotAccessCounts(bot)
  const services = new Set(state.catalog.filter(state.added).map((connector) => connector.id))
  if (counts.hasFeishu) {
    services.add('lark')
  }
  return {
    connectors: counts.ready || services.size > 0 ? countValue(services.size) : null,
    whoCanAsk: counts.whoCanAsk
  }
}
