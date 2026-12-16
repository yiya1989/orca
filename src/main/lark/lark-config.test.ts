import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { writeEncryptedCredential } from '../credentials/integration-credential-file'
import { createOrcadSecretStore } from '../orcad/credentials/orcad-secret-store'
import { feishuCredentialPath, loadFeishuBinding, loadFeishuBindings } from './lark-config'
import { defaultLarkCredentialStorePath, LarkCredentialStore } from './lark-credential-store'

describe('Feishu configuration', () => {
  const botId = 'orca-bot'
  const credentials = {
    app_id: 'cli_test',
    app_secret: 'test-only',
    domain: 'feishu',
    owner_open_id: 'ou_owner',
    scanning_open_id: 'ou_scanner',
    group_messages_authorized: false
  }
  const load = (data: unknown, file = '/test/feishu-bot.json') =>
    loadFeishuBinding(JSON.stringify(data), file)

  it('reads a sealed host credential by reference and rejects mixed sources', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-secret-'))
    try {
      const store = createOrcadSecretStore()
      await store.prepare({
        keyDir: dir,
        platform: 'linux',
        env: {},
        legacyKeyring: null,
        machineIdentity: () => '0123456789abcdef0123456789abcdef'
      })
      setSecretStore(store)
      const file = join(dir, 'feishu-bot.json')
      const ref = randomUUID()
      const path = feishuCredentialPath(file, ref)
      const entry = { botId, app_id: 'cli_test', owner_open_id: 'ou_owner', credential_ref: ref }
      await writeEncryptedCredential('Feishu', path, credentials.app_secret)
      expect(await readFile(path)).not.toEqual(Buffer.from(credentials.app_secret))
      if (process.platform !== 'win32') {
        expect((await stat(path)).mode & 0o777).toBe(0o600)
      }
      await expect(load(entry, file)).resolves.toMatchObject({ appSecret: credentials.app_secret })
      await expect(load({ ...entry, app_secret: 'plain' }, file)).rejects.toThrow(
        'cannot combine with legacy credentials'
      )
      await expect(load({ ...entry, credential_ref: '../other' }, file)).rejects.toThrow(
        'credential_ref'
      )
    } finally {
      _resetSecretStoreForTests()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('loads the bots array atomically and rejects duplicate app consumers', async () => {
    const entry = { botId, ...credentials }
    const file = '/test/feishu-bot.json'
    const list = (data: unknown) => loadFeishuBindings(JSON.stringify(data), file)
    await expect(
      list({ bots: [entry, { ...entry, app_id: 'cli_second' }] })
    ).resolves.toMatchObject([
      { botId, appId: 'cli_test' },
      { botId, appId: 'cli_second' }
    ])
    await expect(list({ bots: [] })).resolves.toEqual([])
    await expect(list(entry)).rejects.toThrow('bots')
    await expect(list({ bots: [entry, entry] })).rejects.toThrow('bots.1.app_id')
    await expect(list({ bots: [entry, { ...entry, app_secret: '' }] })).rejects.toThrow('bots.1')
    await expect(list({ bots: [entry], extra: true })).rejects.toThrow('invalid configuration')
  })

  it('resolves native bindings only from a confirmed sealed installation with the same owner and bot', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-native-binding-'))
    try {
      const secretStore = createOrcadSecretStore()
      await secretStore.prepare({
        keyDir: dir,
        platform: 'linux',
        env: {},
        legacyKeyring: null,
        machineIdentity: () => '0123456789abcdef0123456789abcdef'
      })
      setSecretStore(secretStore)
      const store = new LarkCredentialStore(defaultLarkCredentialStorePath(dir))
      const file = join(dir, 'feishu-bot.json')
      const app = await store.saveApp({
        appId: 'cli_native',
        appSecret: 'native-secret',
        botId,
        region: 'feishu',
        ownerOpenId: 'ou_owner',
        ownerConfirmed: false
      })
      const entry = {
        native: true,
        botId,
        app_id: app.appId,
        domain: app.region,
        owner_open_id: app.ownerOpenId,
        allowed_users: ['ou_owner']
      }
      await expect(load(entry, file)).rejects.toThrow('confirmed Lark installation not found')
      await store.updateApp(app.appId, { ownerConfirmed: true })
      await expect(load(entry, file)).resolves.toMatchObject({ appSecret: 'native-secret' })
      await expect(load({ ...entry, app_secret: 'inline' }, file)).rejects.toThrow('cannot combine')
      await expect(load({ ...entry, owner_open_id: 'ou_attacker' }, file)).rejects.toThrow(
        'confirmed Lark installation not found'
      )
      await expect(load({ ...entry, botId: 'different-bot' }, file)).rejects.toThrow(
        'confirmed Lark installation not found'
      )
      expect(await readFile(store.path)).not.toEqual(Buffer.from('native-secret'))
      await store.deleteApp(app.appId)
      await expect(load(entry, file)).rejects.toThrow('confirmed Lark installation not found')
    } finally {
      _resetSecretStoreForTests()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('imports external credentials and authorizes the owner only by default', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-'))
    try {
      const file = join(dir, 'feishu-bot.json')
      await writeFile(join(dir, 'credentials.json'), JSON.stringify(credentials), { mode: 0o600 })
      const local = { botId, credentials: 'credentials.json' }
      await expect(load(local, file)).resolves.toMatchObject({
        botId,
        appId: 'cli_test',
        ownerOpenId: 'ou_owner',
        allowedUsers: ['ou_owner'],
        allowedGroups: [],
        botOpenId: undefined
      })
      await expect(load({ ...local, app_id: 'cli_other' }, file)).rejects.toThrow('must match')
      await expect(load({ ...local, app_secret: 'other' }, file)).rejects.toThrow('inline secret')
      await expect(load({ ...local, allowed_users: ['ou_explicit'] }, file)).resolves.toMatchObject(
        {
          allowedUsers: ['ou_explicit']
        }
      )
      await expect(
        load({ ...local, allowed_groups: ['oc_group'], bot_open_id: 'ou_bot' }, file)
      ).rejects.toThrow('group messaging was not authorized')
      await expect(load({ ...local, bot_open_id: 'ou_bot' }, file)).rejects.toThrow(
        'group messaging was not authorized'
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('supports inline credentials and requires a bot identity for groups', async () => {
    await expect(load({ botId, ...credentials })).resolves.toMatchObject({
      allowedUsers: ['ou_owner']
    })
    await expect(load({ botId, ...credentials, allowed_groups: ['oc_group'] })).rejects.toThrow(
      'bot_open_id'
    )
    await expect(load({ botId, ...credentials, owner_open_id: undefined })).rejects.toThrow(
      'allowedUsers'
    )
    await expect(load({ botId, ...credentials, domain: 'lark' })).resolves.toMatchObject({
      domain: 'lark'
    })
    await expect(load({ botId, ...credentials, domain: 'other' })).rejects.toThrow('domain')
  })

  it('keeps legacy inline bot bindings working', async () => {
    const legacy = {
      botId,
      appId: 'cli_test',
      appSecret: 'test-only',
      botOpenId: 'ou_bot',
      allowedUsers: ['ou_user'],
      allowedGroups: ['oc_group']
    }
    await expect(load(legacy)).resolves.toEqual({ ...legacy, authorizationExpiryDays: 30 })
    await expect(load({ ...legacy, authorization_expiry_days: 7 })).resolves.toMatchObject({
      authorizationExpiryDays: 7
    })
    for (const days of [0, -1, 1.5, 3651, '30', null]) {
      await expect(load({ ...legacy, authorization_expiry_days: days })).rejects.toThrow(
        'authorization_expiry_days'
      )
    }
  })
})
