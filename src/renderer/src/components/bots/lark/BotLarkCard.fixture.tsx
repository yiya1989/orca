import { defineFixture } from '../../../component-fixtures/component-fixture'
import { refreshBotLark } from '@/lib/bot-lark-state'
import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { base } from '../bot-connectors-host-fixture'
import type { Bot, BotLarkApp } from '../../../../../shared/bot-types'
import type { ConnectorLarkAppStatus } from '../../../../../shared/connector-bot-lark-contract'
import { BotLarkCard } from './BotLarkCard'
import { BotConnectorPageShown, BotConnectorRowKey } from '../bot-connector-page'
import { BotWhoCanAskPage } from '../settings-view/BotWhoCanAskPage'
import { LarkConnectionDetails } from './LarkConnectionDetails'
import type { BotFeishuView } from '@/lib/bot-lark-management-response'
import {
  larkPermissionIds,
  larkPermissionScopes,
  isFeishuPermissionRequired,
  type FeishuPermissionReport
} from '../../../../../shared/lark-permission-report'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'

const APP_RECORD: BotLarkApp = {
  appId: 'cli_a1b2c3d4e5f60001',
  region: 'feishu',
  botName: 'Scout',
  tenantName: 'Northstar Labs',
  ownerOpenId: 'ou_owner_maya',
  ownerName: 'Maya Lin'
}

const INVENTED_BOT: Bot = {
  ...base,
  id: 'bot-scout',
  name: 'Scout',
  larkApps: [APP_RECORD],
  members: [
    { id: 'ou_daniel', name: 'Daniel Cho', source: 'lark', workspaceId: APP_RECORD.appId },
    { id: 'ou_priya', name: 'Priya Nair', source: 'lark', workspaceId: APP_RECORD.appId }
  ]
}

const connection: BotFeishuView = {
  appId: APP_RECORD.appId,
  domain: 'feishu',
  name: 'Scout',
  status: 'connected',
  reason: null,
  lastReceivedAt: new Date(2026, 11, 15, 14, 32).getTime(),
  lastSentAt: null,
  ownerOpenId: APP_RECORD.ownerOpenId,
  allowedUsers: ['ou_owner_maya', 'ou_daniel', 'ou_priya'],
  allowedUserNames: {
    ou_owner_maya: 'Maya Lin',
    ou_daniel: 'Daniel Cho',
    ou_priya: 'Priya Nair'
  },
  collaboratorAccess: true,
  enabledGroups: [],
  permanentGroups: [],
  grants: [],
  requests: []
}

const permissionReport: FeishuPermissionReport = {
  checks: larkPermissionIds.map((id) => ({
    id,
    scope: larkPermissionScopes[id][0],
    optional: !isFeishuPermissionRequired(id),
    status: id === 'members' || id === 'groupHistory' ? 'missing' : 'granted'
  })),
  applyScopes: [],
  probes: [],
  events: { connected: true }
}

function stubLarkHost(
  live: ConnectorLarkAppStatus,
  withExtensions = false,
  report = permissionReport
): void {
  const prev = window.api.runtime.call
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    call: async (args: { method: string; params?: unknown }) => {
      if (args.method === 'bots.list') {
        return { ok: true, result: { bots: [INVENTED_BOT] } }
      }
      if (args.method === 'bots.lark.state') {
        return { ok: true, result: { ok: true, value: { apps: [live] } } }
      }
      if (args.method === 'bots.feishu.configure') {
        const action =
          args.params && typeof args.params === 'object' && 'action' in args.params
            ? args.params.action
            : undefined
        return {
          ok: true,
          result: {
            ok: true,
            connections: withExtensions ? [connection] : [],
            ...(action === 'checkPermissions' ? { permissions: report } : {})
          }
        }
      }
      if (args.method === 'bots.lark.people') {
        return {
          ok: true,
          result: {
            ok: true,
            value: {
              people: [
                { openId: 'ou_daniel', name: 'Daniel Cho' },
                { openId: 'ou_priya', name: 'Priya Nair' }
              ]
            }
          }
        }
      }
      return prev(args)
    }
  })
  void refreshBotLark('local')
}

function NativePage() {
  const row = `lark:${APP_RECORD.appId}`
  return (
    <Frame>
      <BotConnectorPageShown.Provider value={row}>
        <BotConnectorRowKey.Provider value={row}>
          <BotLarkCard bot={INVENTED_BOT} app={APP_RECORD} />
        </BotConnectorRowKey.Provider>
      </BotConnectorPageShown.Provider>
    </Frame>
  )
}

const connectedState: ConnectorLarkAppStatus = {
  ...APP_RECORD,
  botId: INVENTED_BOT.id,
  groupMsgStatus: 'active',
  wsState: 'connected'
}

export const nativePage = defineFixture({
  width: 766,
  setup: () => stubLarkHost(connectedState),
  render: () => <NativePage />
})

export const nativePageWithExtensions = defineFixture({
  width: 766,
  setup: () => stubLarkHost(connectedState, true),
  render: () => <NativePage />
})

export const nativeAppInformationWithExtensions = defineFixture({
  width: 766,
  setup: () => stubLarkHost(connectedState, true),
  render: () => <NativePage />
})

export const nativeNarrowWithExtensions = defineFixture({
  width: 320,
  setup: () => stubLarkHost(connectedState, true),
  render: () => <NativePage />
})

export const nativeMenuWithExtensions = defineFixture({
  width: 766,
  setup: () => stubLarkHost(connectedState, true),
  render: () => <NativePage />,
  interact: async (frame) => {
    const trigger = frame.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
    if (!trigger) {
      throw new Error('Native menu missing')
    }
    trigger.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerType: 'mouse'
      })
    )
  }
})

async function showMenuSection(
  frame: HTMLElement,
  menuText: RegExp,
  sectionText: RegExp
): Promise<void> {
  const trigger = frame.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
  if (!trigger) {
    throw new Error('Native menu missing')
  }
  trigger.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
  )
  const deadline = performance.now() + 5_000
  while (performance.now() < deadline) {
    const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (element) => menuText.test(element.textContent || '')
    )
    if (item) {
      item.click()
      break
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
  while (performance.now() < deadline) {
    if (sectionText.test(frame.textContent || '')) {
      return
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
  throw new Error('Inline section missing')
}

const showPermissions = (frame: HTMLElement) =>
  showMenuSection(
    frame,
    /^(Check permissions|权限检查)$/,
    /permissions JSON|权限 JSON|No missing permissions|无需导入/
  )

export const nativePermissionsWithExtensions = defineFixture({
  width: 766,
  setup: () => stubLarkHost(connectedState, true),
  render: () => <NativePage />,
  interact: showPermissions
})

export const nativePermissionsNarrow = defineFixture({
  width: 320,
  setup: () => stubLarkHost(connectedState, true),
  render: () => <NativePage />,
  interact: showPermissions
})

export const legacyPage = defineFixture({
  width: 766,
  setup: () => stubLarkHost(connectedState, true),
  render: () => (
    <Frame>
      <BotConnectorPageShown.Provider value="feishu:scout">
        <BotConnectorRowKey.Provider value="feishu:scout">
          <LarkConnectionDetails bot={INVENTED_BOT} link={connection} />
        </BotConnectorRowKey.Provider>
      </BotConnectorPageShown.Provider>
    </Frame>
  )
})

export const legacyPermissions = defineFixture({
  ...legacyPage,
  interact: showPermissions
})

const nativeLarkRow = `lark:${APP_RECORD.appId}`
export const nativeLarkPage = defineFixture({
  width: 766,
  setup: () => stubLarkHost({ ...connectedState, region: 'lark' }),
  render: () => (
    <Frame>
      <BotConnectorPageShown.Provider value={nativeLarkRow}>
        <BotConnectorRowKey.Provider value={nativeLarkRow}>
          <BotLarkCard bot={INVENTED_BOT} app={{ ...APP_RECORD, region: 'lark' }} />
        </BotConnectorRowKey.Provider>
      </BotConnectorPageShown.Provider>
    </Frame>
  )
})

const chineseStore = {
  settings: { ...getDefaultSettings('/home/fixture'), uiLanguage: 'zh' as const }
}

export const approvedPageChinese = defineFixture({
  ...nativePageWithExtensions,
  store: chineseStore
})

export const approvedMenuChinese = defineFixture({
  ...nativeMenuWithExtensions,
  store: chineseStore
})

export const oneMissingPermissionChinese = defineFixture({
  ...approvedPageChinese,
  setup: () =>
    stubLarkHost(connectedState, true, {
      ...permissionReport,
      checks: permissionReport.checks.map((check) => ({
        ...check,
        status: check.id === 'personName' ? 'missing' : 'granted'
      }))
    }),
  interact: showPermissions
})

export const noMissingPermissionsChinese = defineFixture({
  ...approvedPageChinese,
  setup: () =>
    stubLarkHost(connectedState, true, {
      ...permissionReport,
      checks: permissionReport.checks.map((check) => ({ ...check, status: 'granted' }))
    }),
  interact: showPermissions
})

export const secretChinese = defineFixture({
  ...approvedPageChinese,
  interact: (frame) =>
    showMenuSection(frame, /^(Update app secret|更新秘钥)$/, /App Secret|应用密钥/)
})

export const approvedPermissionsChinese = defineFixture({
  ...nativePermissionsWithExtensions,
  store: chineseStore
})

export const nativeAccessWithExtensions = defineFixture({
  width: 766,
  setup: () => stubLarkHost(connectedState, true),
  render: () => (
    <Frame>
      <BotWhoCanAskPage bot={INVENTED_BOT} />
    </Frame>
  )
})

export const nativePairingPage = defineFixture({
  width: 766,
  setup: () => stubLarkHost({ ...connectedState, ownerConfirmed: false, pairingCode: '828514' }),
  render: () => <NativePage />
})

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <ConfirmationDialogProvider>
      <div className="bg-background p-4">{children}</div>
    </ConfirmationDialogProvider>
  )
}

export const connected = defineFixture({
  width: 440,
  setup: () =>
    stubLarkHost({
      ...APP_RECORD,
      botId: INVENTED_BOT.id,
      groupMsgStatus: 'active',
      wsState: 'connected'
    }),
  render: () => (
    <Frame>
      <BotLarkCard bot={INVENTED_BOT} app={APP_RECORD} defaultOpen />
    </Frame>
  )
})

export const pendingAdmin = defineFixture({
  width: 440,
  setup: () =>
    stubLarkHost({
      ...APP_RECORD,
      botId: INVENTED_BOT.id,
      groupMsgStatus: 'pending_admin',
      appEnabled: true,
      wsState: 'connected'
    }),
  render: () => (
    <Frame>
      <BotLarkCard bot={INVENTED_BOT} app={APP_RECORD} defaultOpen />
    </Frame>
  )
})

export const failedAuth = defineFixture({
  width: 440,
  setup: () =>
    stubLarkHost({
      ...APP_RECORD,
      botId: INVENTED_BOT.id,
      groupMsgStatus: 'active',
      wsState: 'failed',
      wsFailureReason: 'auth_error'
    }),
  render: () => (
    <Frame>
      <BotLarkCard bot={INVENTED_BOT} app={APP_RECORD} defaultOpen />
    </Frame>
  )
})

export const failedRetrying = defineFixture({
  width: 440,
  setup: () =>
    stubLarkHost({
      ...APP_RECORD,
      botId: INVENTED_BOT.id,
      groupMsgStatus: 'active',
      wsState: 'failed',
      wsFailureReason: 'other'
    }),
  render: () => (
    <Frame>
      <BotLarkCard bot={INVENTED_BOT} app={APP_RECORD} defaultOpen />
    </Frame>
  )
})

export const reconnecting = defineFixture({
  width: 440,
  setup: () =>
    stubLarkHost({
      ...APP_RECORD,
      botId: INVENTED_BOT.id,
      groupMsgStatus: 'active',
      wsState: 'reconnecting'
    }),
  render: () => (
    <Frame>
      <BotLarkCard bot={INVENTED_BOT} app={APP_RECORD} defaultOpen />
    </Frame>
  )
})
