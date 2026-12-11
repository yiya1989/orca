import { readFeishuConnections, type Slot } from './lark-connection-view'
import { feishuConnectionCredentials } from './lark-connection-credentials'
import { join } from 'node:path'
import type {
  BotFeishuInput,
  BotFeishuResult
} from '../../shared/connector-bot-lark-management-contract'
import type { ConnectorHostOptions } from '../connector-cloud/connector-host-install'
import type { FeishuConfigEntry } from './lark-config'
import type { FeishuBinding } from './lark-routing'
import { inspectFeishuApp, manageFeishuPermissions } from './lark-permission-operation'
import { feishuNativeAdapter } from './lark-native-adapter'
import { feishuConfigFile } from './lark-config-file'
import type { FeishuHostService } from './lark-compat-host-service'
export type { FeishuHostService } from './lark-compat-host-service'

export function installFeishuHost({
  runtime,
  store,
  userDataPath,
  isFenced
}: Pick<ConnectorHostOptions, 'runtime' | 'store' | 'userDataPath' | 'isFenced'>): () => void {
  let stopped = false
  let loadFailed = false
  const active = () => !stopped && !isFenced()
  const slots = new Map<string, Slot>()
  const file = join(userDataPath, 'feishu-bot.json')
  const entries = () => [...slots.values()].map(({ entry }) => entry)
  const { saveCredential, removeCredential } = feishuConnectionCredentials(file, entries)
  const read = (botId: string, includeNames = false) =>
    readFeishuConnections(slots, botId, includeNames)
  const config = feishuConfigFile(file, active)
  const readConfig = config.read
  const persist = config.persist

  async function prepare(entry: FeishuConfigEntry, binding: FeishuBinding): Promise<Slot> {
    const { FeishuAuthorizationStore } = await import('./lark-authorization-store')
    const { feishuAuthorizationFile } = await import('./lark-authorization-state')
    const authorization = await FeishuAuthorizationStore.open(
      await feishuAuthorizationFile(userDataPath, binding),
      binding
    )
    return { entry, binding, authorization }
  }

  async function start(slot: Slot, onInitialConnection?: (ready: boolean) => void) {
    const { startFeishuHost } = await import('./lark-compat-host')
    if (active()) {
      slot.host = startFeishuHost(
        runtime,
        () => store.getBots(),
        slot.binding,
        () => isFenced() || (slot.entry.native === true && !runtime.larkHost),
        slot.authorization,
        onInitialConnection,
        slot.entry.native === true
      )
    }
  }

  async function startAndWait(slot: Slot) {
    const { promise: connected, resolve: report } = Promise.withResolvers<boolean>()
    const timeout = setTimeout(() => report(false), 20_000).unref()
    try {
      slot.host = undefined
      await start(slot, report)
      if (!slot.host || !(await connected)) {
        throw new Error('event_connection_failed')
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  async function verifyIdentity(
    credentials: Pick<FeishuBinding, 'appId' | 'appSecret' | 'domain' | 'botOpenId'>
  ) {
    const { readFeishuBotIdentity } = await import('./lark-sdk-client')
    return readFeishuBotIdentity(await inspectFeishuApp(credentials), credentials.botOpenId)
  }

  async function collaborators(binding: Pick<FeishuBinding, 'appId' | 'appSecret' | 'domain'>) {
    const { readFeishuCollaborators } = await import('./lark-collaborators')
    return readFeishuCollaborators(await inspectFeishuApp(binding), binding.appId)
  }

  const native = feishuNativeAdapter({
    runtime,
    userDataPath,
    slots,
    active,
    prepare,
    persist,
    start
  })

  async function connect(input: Extract<BotFeishuInput, { action: 'connect' }>) {
    const identity = await verifyIdentity(input)
    const people = await collaborators(input)
    const entry: FeishuConfigEntry = {
      botId: input.botId,
      domain: input.domain,
      app_id: input.appId,
      owner_open_id: people.ownerOpenId,
      allowed_users: people.allowedUsers,
      collaborator_access: true,
      bot_open_id: identity.openId
    }
    let slot!: Slot
    await saveCredential(entry, input.appSecret, async (next, binding) => {
      slot = await prepare(next, binding)
      await persist([...entries(), next])
    })
    slots.set(input.appId, slot)
    await start(slot)
  }

  async function update(input: BotFeishuInput): Promise<BotFeishuResult> {
    if (!active() || !store.getBots().some(({ id }) => id === input.botId)) {
      return { ok: false, error: 'host_unavailable' }
    }
    if (loadFailed) {
      return { ok: false, error: 'configuration_unavailable' }
    }
    await native.sync()
    if (input.action === 'read') {
      return { ok: true, connections: read(input.botId, true) }
    }
    const slot = slots.get(input.appId)
    if (
      input.action === 'previewPermissions' ||
      input.action === 'checkPermissions' ||
      input.action === 'applyPermissions'
    ) {
      return manageFeishuPermissions(input, slot, active)
    }
    if (input.action === 'connect') {
      if (slot) {
        return { ok: false, error: 'app_already_bound' }
      }
      await connect(input)
    } else if (!slot || slot.binding.botId !== input.botId) {
      return { ok: false, error: 'connection_not_found' }
    } else if (input.action === 'test') {
      await (slot.host ? slot.host.refreshIdentity() : verifyIdentity(slot.binding))
    } else if (input.action === 'refreshCollaborators') {
      const people = await collaborators(slot.binding)
      if (slot.binding.ownerOpenId !== people.ownerOpenId) {
        return { ok: false, error: 'collaborator_owner_changed' }
      }
      await (slot.host ? slot.host.refreshIdentity() : verifyIdentity(slot.binding))
      if (
        !slot.entry.collaborator_access ||
        JSON.stringify(people.allowedUsers) !== JSON.stringify(slot.binding.allowedUsers)
      ) {
        const entry = {
          ...slot.entry,
          allowed_users: people.allowedUsers,
          collaborator_access: true as const
        }
        delete entry.allowedUsers
        await persist(entries().map((old) => (old === slot.entry ? entry : old)))
        slot.entry = entry
        slot.binding.allowedUsers = people.allowedUsers
        slot.binding.collaboratorAccess = true
      }
    } else if (input.action === 'rotateSecret') {
      if (slot.entry.native) {
        const error = await native.rotate(input.botId, input.appId, input.appSecret)
        if (error) {
          return { ok: false, error }
        }
        return { ok: true, connections: read(input.botId) }
      }
      await verifyIdentity({ ...slot.binding, appSecret: input.appSecret })
      const entry = {
        ...slot.entry,
        app_id: slot.binding.appId,
        domain: slot.binding.domain ?? ('feishu' as const),
        owner_open_id: slot.binding.ownerOpenId
      }
      await saveCredential(entry, input.appSecret, async (next, binding) => {
        const previous = slot.binding.appSecret
        slot.host?.stop()
        await slot.authorization.settle()
        slot.binding.appSecret = binding.appSecret
        try {
          await startAndWait(slot)
          await persist(entries().map((old) => (old === slot.entry ? next : old)))
          slot.entry = next
        } catch (error) {
          slot.host?.stop()
          await slot.authorization.settle()
          slot.binding.appSecret = previous
          await start(slot)
          throw error
        }
      })
    } else if (input.action === 'reconnect') {
      if (slot.entry.native) {
        await native.reconnect(input.appId)
        return { ok: true, connections: read(input.botId) }
      }
      const disk = await readConfig()
      if (!config.matches(disk.raw)) {
        return { ok: false, error: 'config_changed_on_disk' }
      }
      const binding = disk.bindings.find(({ appId }) => appId === input.appId)
      if (
        !binding ||
        binding.ownerOpenId !== slot.binding.ownerOpenId ||
        binding.botOpenId !== slot.binding.botOpenId ||
        binding.domain !== slot.binding.domain
      ) {
        return { ok: false, error: 'config_changed_on_disk' }
      }
      await verifyIdentity(binding)
      slot.host?.stop()
      await slot.authorization.settle()
      slot.binding.appSecret = binding.appSecret
      await start(slot)
    } else if (input.action === 'disconnect') {
      await persist(entries().filter((entry) => entry !== slot.entry))
      slot.host?.stop()
      await slot.authorization.settle()
      slots.delete(input.appId)
      if (slot.entry.native) {
        await runtime.larkHost?.disconnectApp(input.appId, { deleteCredentials: true })
        await runtime.bots.update(input.botId, (saved) => ({
          larkApps: (saved.larkApps ?? []).filter((app) => app.appId !== input.appId)
        }))
      }
      await removeCredential(slot.entry.credential_ref)
    } else if (input.action === 'policy') {
      if (input.authorizationExpiryDays === slot.binding.authorizationExpiryDays) {
        return { ok: true, connections: read(input.botId) }
      }
      const entry = {
        ...slot.entry,
        authorization_expiry_days: input.authorizationExpiryDays
      }
      await persist(entries().map((old) => (old === slot.entry ? entry : old)))
      slot.entry = entry
      slot.binding.authorizationExpiryDays = input.authorizationExpiryDays
    } else if (input.action === 'approve') {
      if (!(await slot.authorization.approveFromOrca(input.requestId))) {
        return { ok: false, error: 'request_no_longer_pending' }
      }
      slot.host?.repliesFilled()
    } else if (input.action === 'setGroupPermanent') {
      if (!(await slot.authorization.setGroupPermanent(input.chatId, input.permanent))) {
        return { ok: false, error: 'group_not_enabled' }
      }
    } else if (input.action === 'disableGroup') {
      await slot.authorization.disableGroup(input.chatId)
    } else {
      await slot.authorization.revoke(input.chatId, input.userId)
    }
    return { ok: true, connections: read(input.botId) }
  }

  let queue: Promise<unknown> = (async () => {
    const { raw, bots, bindings } = await readConfig()
    const prepared = await Promise.all(bindings.map((binding, i) => prepare(bots[i], binding)))
    config.accept(raw)
    for (const slot of prepared) {
      slots.set(slot.binding.appId, slot)
      await start(slot)
    }
  })().catch(() => {
    loadFailed = true
    for (const slot of slots.values()) {
      slot.host?.stop()
    }
    slots.clear()
    console.warn('[feishu] could not load connector configuration or authorization state')
  })
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task)
    queue = next.catch(() => {})
    return next
  }
  const ready = queue
  const service: FeishuHostService = {
    prepareNativeApp: (app) => ready.then(() => native.prepareApp(app)),
    repliesFilled: () => slots.forEach((slot) => slot.host?.repliesFilled()),
    receiveNativeMessage: (app, event) => enqueue(() => native.message(app, event)),
    receiveNativeCard: (app, event) => enqueue(() => native.card(app, event)),
    configure: (input) => enqueue(() => update(input))
  }
  runtime.feishuHost = service
  return () => {
    stopped = true
    for (const slot of slots.values()) {
      slot.host?.stop()
    }
    if (runtime.feishuHost === service) {
      runtime.feishuHost = null
    }
  }
}
