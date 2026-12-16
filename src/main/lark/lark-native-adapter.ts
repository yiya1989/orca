// Reuses authorization and side-chat routing with the native Lark transport and sealed credentials.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  defaultLarkCredentialStorePath,
  LarkCredentialStore,
  type LarkAppCredential
} from './lark-credential-store'
import type {
  LarkInboundMessageEvent,
  LarkCardActionEvent,
  LarkCardActionResponse
} from './lark-ws-events'
import type { FeishuConfigEntry } from './lark-config'
import type { FeishuBinding } from './lark-routing'
import type { Slot } from './lark-connection-view'

export function feishuNativeAdapter({
  runtime,
  userDataPath,
  slots,
  active,
  prepare,
  persist,
  start
}: {
  runtime: OrcaRuntimeService
  userDataPath: string
  slots: Map<string, Slot>
  active: () => boolean
  prepare: (entry: FeishuConfigEntry, binding: FeishuBinding) => Promise<Slot>
  persist: (entries: FeishuConfigEntry[]) => Promise<void>
  start: (slot: Slot) => Promise<void>
}) {
  async function adopt(app: LarkAppCredential): Promise<Slot | undefined> {
    if (!active() || !app.ownerOpenId || app.ownerConfirmed === false) {
      return undefined
    }
    const previous = slots.get(app.appId)
    if (
      previous &&
      (previous.binding.botId !== app.botId ||
        previous.binding.ownerOpenId !== app.ownerOpenId ||
        previous.binding.domain !== app.region)
    ) {
      throw new Error('app_already_bound')
    }
    if (
      previous?.entry.native &&
      previous.binding.appSecret === app.appSecret &&
      previous.binding.botOpenId === app.botOpenId &&
      previous.host
    ) {
      return previous
    }
    let allowedUsers = previous?.binding.allowedUsers ?? [app.ownerOpenId]
    let collaboratorAccess = previous?.binding.collaboratorAccess
    if (!previous) {
      try {
        const { inspectFeishuApp } = await import('./lark-permission-operation')
        const { readFeishuCollaborators } = await import('./lark-collaborators')
        const people = await readFeishuCollaborators(
          await inspectFeishuApp({
            appId: app.appId,
            appSecret: app.appSecret,
            domain: app.region
          }),
          app.appId
        )
        if (people.ownerOpenId === app.ownerOpenId) {
          allowedUsers = people.allowedUsers
          collaboratorAccess = true
        }
      } catch {
        console.warn('[feishu] native app collaborator lookup unavailable; use Sync configuration')
      }
    }
    const entry: FeishuConfigEntry = {
      ...previous?.entry,
      native: true,
      botId: app.botId,
      app_id: app.appId,
      domain: app.region,
      owner_open_id: app.ownerOpenId,
      bot_open_id: app.botOpenId,
      allowed_users: allowedUsers,
      collaborator_access: collaboratorAccess
    }
    delete entry.app_secret
    delete entry.appSecret
    delete entry.credentials
    delete entry.credential_ref
    const binding: FeishuBinding = {
      botId: app.botId,
      appId: app.appId,
      appSecret: app.appSecret,
      domain: app.region,
      ownerOpenId: app.ownerOpenId,
      botOpenId: app.botOpenId,
      allowedUsers: entry.allowed_users ?? [app.ownerOpenId],
      allowedGroups: previous?.binding.allowedGroups ?? [],
      authorizationExpiryDays: previous?.binding.authorizationExpiryDays ?? 30,
      collaboratorAccess,
      conversationNames: previous?.binding.conversationNames
    }
    const slot = await prepare(entry, binding)
    await persist(
      [...slots.values()]
        .map(({ entry }) => entry)
        .filter((old) => (old.app_id ?? old.appId) !== app.appId)
        .concat(entry)
    )
    previous?.host?.stop()
    await previous?.authorization.settle()
    slots.set(app.appId, slot)
    await start(slot)
    return slot
  }

  async function sync() {
    const apps = await (
      runtime.larkHost?.credentialStore ??
      new LarkCredentialStore(defaultLarkCredentialStorePath(userDataPath))
    ).listApps()
    for (const app of apps) {
      await adopt(app)
    }
    for (const [id, slot] of slots) {
      if (!slot.entry.native) {
        continue
      }
      if (
        !apps.some(
          (app) =>
            app.appId === id &&
            app.botId === slot.binding.botId &&
            app.ownerConfirmed !== false &&
            app.ownerOpenId
        )
      ) {
        slot.host?.stop()
        await slot.authorization.settle()
        slots.delete(id)
        continue
      }
      if (slot.host) {
        const state = runtime.larkHost?.wsManager.getConnectionState(id)
        slot.host.health.status =
          state === 'connected'
            ? 'connected'
            : state === 'connecting' || state === 'reconnecting'
              ? 'connecting'
              : 'failed'
        slot.host.health.reason =
          slot.host.health.status === 'failed' ? 'event_connection_failed' : null
      }
    }
  }

  async function message(app: LarkAppCredential, event: LarkInboundMessageEvent) {
    const slot = await adopt(app)
    if (!slot?.host) {
      throw new Error('enhanced_lark_host_unavailable')
    }
    await slot.host.receiveMessage({
      sender: { sender_type: event.senderType, sender_id: { open_id: event.senderOpenId } },
      message: {
        message_id: event.messageId,
        chat_id: event.chatId,
        chat_type: event.chatType,
        root_id: event.rootId,
        create_time: event.createTime,
        message_type: event.msgType,
        content: event.content,
        mentions: event.mentions.map((mention) => ({ ...mention, id: { open_id: mention.openId } }))
      }
    })
  }

  async function card(
    app: LarkAppCredential,
    event: LarkCardActionEvent
  ): Promise<LarkCardActionResponse> {
    const slot = await adopt(app)
    return (
      (await slot?.host?.receiveCardAction(event)) ?? {
        toast: { type: 'warning', content: 'Connector unavailable.' }
      }
    )
  }
  async function rotate(botId: string, appId: string, appSecret: string) {
    const slot = slots.get(appId)
    if (!slot || !runtime.larkHost) {
      throw new Error('connection_not_found')
    }
    const { saveAndConnectLarkApp } = await import('./lark-setup-service')
    const result = await saveAndConnectLarkApp(
      runtime.larkHost,
      (id, updater) => runtime.bots.update(id, updater),
      { botId, appId, replaceAppId: appId, appSecret, region: slot.binding.domain ?? 'feishu' }
    )
    if (result.status === 'auth_error') {
      return result.error
    }
    await sync()
    return undefined
  }
  async function reconnect(appId: string) {
    const app = await runtime.larkHost?.credentialStore.getApp(appId)
    if (!app || !runtime.larkHost) {
      throw new Error('connection_not_found')
    }
    await runtime.larkHost.disconnectApp(appId)
    await runtime.larkHost.connectAppWithRetry(app)
    await sync()
  }
  async function prepareApp(app: LarkAppCredential) {
    const previous = slots.get(app.appId)
    if (previous && !previous.entry.native) {
      if (
        previous.binding.botId !== app.botId ||
        previous.binding.domain !== app.region ||
        (app.ownerOpenId && previous.binding.ownerOpenId !== app.ownerOpenId)
      ) {
        throw new Error('app_already_bound')
      }
      previous.host?.stop()
      previous.host = undefined
      await previous.authorization.settle()
    }
  }
  return { sync, message, card, rotate, reconnect, prepareApp }
}
