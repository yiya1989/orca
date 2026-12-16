import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { createOrcadSecretStore } from '../orcad/credentials/orcad-secret-store'
import type { ConnectorHostOptions } from '../connector-cloud/connector-host-install'
import { loadFeishuBindings } from './lark-config'
import { installFeishuHost, type FeishuHostService } from './lark-compat-host-install'

const platform = vi.hoisted(() => ({
  ready: true,
  people: { ownerOpenId: 'ou_owner', allowedUsers: ['ou_owner', 'ou_admin'] },
  refreshIdentity: vi.fn(async () => {}),
  stopped: vi.fn()
}))

vi.mock('./lark-compat-host', () => ({
  startFeishuHost: (
    _runtime: unknown,
    _bots: unknown,
    _binding: unknown,
    _fence: unknown,
    _authorization: unknown,
    ready?: (connected: boolean) => void
  ) => {
    ready?.(platform.ready)
    return { stop: platform.stopped, refreshIdentity: platform.refreshIdentity }
  }
}))

vi.mock('./lark-sdk-client', () => ({
  feishuClientOptions: (value: unknown) => value,
  readFeishuBotIdentity: async () => ({ openId: 'ou_bot' })
}))
vi.mock('./lark-collaborators', () => ({
  readFeishuCollaborators: async () => platform.people
}))

describe('Feishu connector access and credential migration', () => {
  let dir: string
  let dispose: (() => void) | undefined
  afterEach(async () => {
    dispose?.()
    _resetSecretStoreForTests()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('uses verified collaborators and only replaces the old credential after a ready event', async () => {
    dir = await mkdtemp(join(tmpdir(), 'orca-feishu-connector-'))
    const secretStore = createOrcadSecretStore()
    await secretStore.prepare({
      keyDir: dir,
      platform: 'linux',
      env: {},
      legacyKeyring: null,
      machineIdentity: () => '0123456789abcdef0123456789abcdef'
    })
    setSecretStore(secretStore)
    const runtime: { feishuHost?: FeishuHostService } = {}
    const scope = { botId: 'orca-bot', appId: 'cli_test' }
    const file = join(dir, 'feishu-bot.json')
    const legacy = join(dir, 'legacy.json')
    const legacyText = JSON.stringify({
      app_id: scope.appId,
      owner_open_id: 'ou_owner',
      app_secret: 'legacy-secret'
    })
    await writeFile(legacy, legacyText)
    await writeFile(
      file,
      JSON.stringify({
        bots: [{ botId: scope.botId, credentials: 'legacy.json', bot_open_id: 'ou_bot' }]
      })
    )
    dispose = installFeishuHost({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the host startup is mocked; installation assigns only feishuHost.
      runtime: runtime as ConnectorHostOptions['runtime'],
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the installer only reads bot IDs via getBots in this test.
      store: { getBots: () => [{ id: scope.botId }] } as ConnectorHostOptions['store'],
      userDataPath: dir,
      isFenced: () => false
    })
    const configure = runtime.feishuHost!.configure

    await expect(configure({ ...scope, action: 'refreshCollaborators' })).resolves.toMatchObject({
      ok: true,
      connections: [{ allowedUsers: ['ou_owner', 'ou_admin'], collaboratorAccess: true }]
    })
    expect(platform.refreshIdentity).toHaveBeenCalledTimes(1)
    const before = await readFile(file, 'utf8')
    platform.people = { ownerOpenId: 'ou_owner', allowedUsers: ['ou_owner', 'ou_new_admin'] }
    platform.refreshIdentity.mockRejectedValueOnce(new Error('bot_identity_unavailable'))
    await expect(configure({ ...scope, action: 'refreshCollaborators' })).rejects.toThrow(
      'bot_identity_unavailable'
    )
    expect(await readFile(file, 'utf8')).toBe(before)
    platform.people = { ownerOpenId: 'ou_other', allowedUsers: ['ou_other'] }
    await expect(configure({ ...scope, action: 'refreshCollaborators' })).resolves.toEqual({
      ok: false,
      error: 'collaborator_owner_changed'
    })
    platform.ready = false
    await expect(
      configure({ ...scope, action: 'rotateSecret', appSecret: 'candidate-secret' })
    ).rejects.toThrow('event_connection_failed')
    expect(await readFile(file, 'utf8')).toBe(before)
    expect((await readdir(dir)).filter((name) => name.endsWith('.token'))).toEqual([])

    platform.ready = true
    await expect(
      configure({ ...scope, action: 'rotateSecret', appSecret: 'candidate-secret' })
    ).resolves.toMatchObject({ ok: true })
    const stored = await readFile(file, 'utf8')
    expect(stored).toContain('credential_ref')
    expect(stored).not.toContain('legacy.json')
    expect(stored).not.toContain('candidate-secret')
    expect(await readFile(legacy, 'utf8')).toBe(legacyText)
    await expect(loadFeishuBindings(stored, file)).resolves.toMatchObject([
      {
        appSecret: 'candidate-secret',
        ownerOpenId: 'ou_owner',
        allowedUsers: ['ou_owner', 'ou_admin']
      }
    ])
  })
})
