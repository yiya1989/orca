import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadFeishuBinding, loadFeishuBindings } from './feishu-config'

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
    await expect(load({ botId, ...credentials, domain: 'lark' })).rejects.toThrow('domain')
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
