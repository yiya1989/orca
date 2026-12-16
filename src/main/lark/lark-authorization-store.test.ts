import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DAY_MS, GROUP_IDLE_MS, feishuAuthorizationFile } from './lark-authorization-state'
import { FeishuAuthorizationStore } from './lark-authorization-store'
import { feishuBinding, routeFeishuMessage } from './lark-routing'

describe('Feishu group authorization boundary', () => {
  it('preserves legacy grants and isolates other apps regardless of configuration order', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-multi-'))
    const first = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_first',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner']
    })
    const second = { ...first, appId: 'cli_second' }
    const legacy = join(dir, 'feishu-group-authorizations.json')
    try {
      const old = await FeishuAuthorizationStore.open(legacy, first)
      await old.enableGroup('ou_owner', 'oc_first')
      const secondFile = await feishuAuthorizationFile(dir, second)
      expect(secondFile).toBe(join(dir, 'feishu-group-authorizations-cli_second.json'))
      const other = await FeishuAuthorizationStore.open(secondFile, second)
      expect(other.groupAllowed('oc_first')).toBe(false)
      await other.enableGroup('ou_owner', 'oc_second')
      for (const binding of [second, first]) {
        const file = await feishuAuthorizationFile(dir, binding)
        const restored = await FeishuAuthorizationStore.open(file, binding)
        expect(restored.groupAllowed('oc_first')).toBe(binding.appId === 'cli_first')
        expect(restored.groupAllowed('oc_second')).toBe(binding.appId === 'cli_second')
      }
      expect(await feishuAuthorizationFile(dir, first)).toBe(legacy)
      const lark = { ...first, domain: 'lark' as const }
      const larkFile = await feishuAuthorizationFile(dir, lark)
      expect(larkFile).not.toBe(legacy)
      expect((await FeishuAuthorizationStore.open(larkFile, lark)).groupAllowed('oc_first')).toBe(
        false
      )
      await writeFile(legacy, '{broken')
      await expect(feishuAuthorizationFile(dir, first)).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('applies Orca approvals and revocations to the live authorization store', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-orca-access-'))
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner']
    })
    const file = join(dir, 'state.json')
    try {
      const store = await FeishuAuthorizationStore.open(file, binding)
      let token = ''
      await store.request('oc_new', 'ou_guest', async (value) => {
        token = value
        return 'om_card'
      })
      const [request] = store.accessSummary().requests
      expect(request.id).not.toBe(token)
      expect(await store.approveFromOrca(request.id)).toBe(true)
      expect(await store.approveFromOrca(request.id)).toBe(false)
      expect(store.allowed('oc_new', 'ou_guest')).toBe(true)
      await store.revoke('oc_new', 'ou_guest')
      expect(store.allowed('oc_new', 'ou_guest')).toBe(false)
      await store.disableGroup('oc_new')
      expect((await FeishuAuthorizationStore.open(file, binding)).groupAllowed('oc_new')).toBe(
        false
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('allows the first non-owner request in a new group but enables access only on durable owner approval', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-first-guest-'))
    const file = join(dir, 'state.json')
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      botOpenId: 'ou_bot',
      allowedUsers: ['ou_owner', 'ou_explicit'],
      allowedGroups: []
    })
    try {
      const store = await FeishuAuthorizationStore.open(file, binding)
      let token = ''
      let cards = 0
      const send = async (value: string) => {
        token = value
        cards++
        return 'om_card'
      }
      await store.request('invalid', 'ou_guest', send)
      await store.request('oc_new', 'invalid', send)
      expect(cards).toBe(0)
      await Promise.all([
        store.request('oc_new', 'ou_guest', send),
        store.request('oc_new', 'ou_guest', send)
      ])
      expect(cards).toBe(1)
      expect(store.groupAllowed('oc_new')).toBe(false)
      expect(store.allowed('oc_new', 'ou_guest')).toBe(false)
      for (const args of [
        ['ou_guest', token, 'oc_new', 'om_card'],
        ['ou_owner', token, 'oc_other', 'om_card'],
        ['ou_owner', token, 'oc_new', 'om_other']
      ]) {
        expect(await store.approve(args[0], args[1], args[2], args[3])).toBeNull()
        expect(store.groupAllowed('oc_new')).toBe(false)
      }
      expect(await store.approve('ou_owner', token, 'oc_new', 'om_card')).not.toBeNull()
      expect(store.groupAllowed('oc_new')).toBe(true)
      expect(store.allowed('oc_new', 'ou_guest')).toBe(true)
      const saved = JSON.parse(await readFile(file, 'utf8'))
      expect(saved.enabledGroups).toEqual(['oc_new'])
      expect(saved.grants).toMatchObject([{ chatId: 'oc_new', userId: 'ou_guest' }])
      const restored = await FeishuAuthorizationStore.open(file, binding)
      expect(restored.groupAllowed('oc_new')).toBe(true)
      expect(restored.allowed('oc_new', 'ou_guest')).toBe(true)
      await restored.request('oc_other', 'ou_explicit', send)
      expect(cards).toBe(2)
      await rm(dir, { recursive: true, force: true })
      await expect(restored.approve('ou_owner', token, 'oc_other', 'om_card')).rejects.toThrow()
      expect(restored.groupAllowed('oc_other')).toBe(false)
      expect(restored.allowed('oc_other', 'ou_explicit')).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('persists owner-approved grants for one group and rejects forged or replayed context', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-auth-'))
    const file = join(dir, 'authorizations.json')
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      botOpenId: 'ou_bot',
      allowedUsers: ['ou_owner'],
      allowedGroups: ['oc_group', 'oc_other']
    })
    try {
      const store = await FeishuAuthorizationStore.open(file, binding)
      let token = ''
      let cards = 0
      const send = async (value: string) => {
        token = value
        cards++
        return 'om_card'
      }
      await Promise.all([
        store.request('oc_group', 'ou_guest', send),
        store.request('oc_group', 'ou_guest', send)
      ])
      expect(cards).toBe(1)
      for (const args of [
        ['ou_guest', token, 'oc_group', 'om_card'],
        ['ou_owner', 'fake-token', 'oc_group', 'om_card'],
        ['ou_owner', token, 'oc_other', 'om_card'],
        ['ou_owner', token, 'oc_group', 'om_fake']
      ]) {
        expect(await store.approve(args[0], args[1], args[2], args[3])).toBeNull()
      }
      expect(store.allowed('oc_group', 'ou_guest')).toBe(false)
      const event = {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_guest' } },
        message: {
          message_id: 'om_message',
          chat_id: 'oc_group',
          chat_type: 'group',
          message_type: 'text',
          content: '{"text":"@bot hello"}',
          mentions: [{ key: '@bot', id: { open_id: 'ou_bot' } }]
        }
      }
      const route = (input: unknown) =>
        routeFeishuMessage(binding, input, undefined, (chat, user) => store.allowed(chat, user))
      expect(route(event)).toBeNull()
      expect(await store.approve('ou_owner', token, 'oc_group', 'om_card')).not.toBeNull()
      expect(route(event)?.text).toBe('hello')
      expect(route({ ...event, message: { ...event.message, chat_id: 'oc_other' } })).toBeNull()
      expect(route({ ...event, message: { ...event.message, chat_type: 'p2p' } })).toBeNull()
      await store.approve('ou_owner', token, 'oc_group', 'om_card')
      const saved = JSON.parse(await readFile(file, 'utf8'))
      expect(saved.version).toBe(3)
      expect(saved.grants).toMatchObject([{ chatId: 'oc_group', userId: 'ou_guest' }])
      expect(saved.grants).toHaveLength(1)
      expect(saved.grants[0].expiresAt - saved.grants[0].approvedAt).toBe(30 * DAY_MS)
      const restored = await FeishuAuthorizationStore.open(file, binding)
      expect(restored.allowed('oc_group', 'ou_guest')).toBe(true)
      const changedOwner = await FeishuAuthorizationStore.open(file, {
        ...binding,
        ownerOpenId: 'ou_newowner'
      })
      expect(changedOwner.allowed('oc_group', 'ou_guest')).toBe(false)
      const contents = JSON.parse(await readFile(file, 'utf8'))
      contents.requests[0].expires = 0
      await writeFile(file, JSON.stringify(contents))
      const expired = await FeishuAuthorizationStore.open(file, binding)
      expect(await expired.approve('ou_owner', token, 'oc_group', 'om_card')).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('expires configured grants exactly on time and applies changed configuration to new approvals', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-expiry-'))
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.UTC(2026, 11, 11)
    vi.setSystemTime(start)
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner'],
      allowedGroups: ['oc_group'],
      authorizationExpiryDays: 3
    })
    const file = join(dir, 'state.json')
    try {
      const store = await FeishuAuthorizationStore.open(file, binding)
      let token = ''
      await store.request('oc_group', 'ou_guest', async (value) => {
        token = value
        return 'om_card'
      })
      const approval = await store.approve('ou_owner', token, 'oc_group', 'om_card')
      expect(approval?.grantExpiresAt).toBe(start + 3 * DAY_MS)
      vi.setSystemTime(start + 3 * DAY_MS - 1)
      expect(store.allowed('oc_group', 'ou_guest')).toBe(true)
      vi.setSystemTime(start + 3 * DAY_MS)
      expect(store.allowed('oc_group', 'ou_guest')).toBe(false)
      expect(await store.approve('ou_owner', token, 'oc_group', 'om_card')).toBeNull()
      const restored = await FeishuAuthorizationStore.open(file, {
        ...binding,
        authorizationExpiryDays: 7
      })
      expect(restored.allowed('oc_group', 'ou_guest')).toBe(false)
      await restored.request('oc_group', 'ou_guest', async (value) => {
        token = value
        return 'om_newcard'
      })
      expect(
        (await restored.approve('ou_owner', token, 'oc_group', 'om_newcard'))?.grantExpiresAt
      ).toBe(start + 10 * DAY_MS)
      expect(restored.allowed('oc_group', 'ou_guest')).toBe(true)
      expect(JSON.parse(await readFile(file, 'utf8')).grants).toHaveLength(1)
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('migrates legacy permanent grants once without renewing them on restart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-migrate-'))
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.UTC(2026, 11, 11)
    vi.setSystemTime(start + DAY_MS)
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner'],
      allowedGroups: ['oc_group']
    })
    const file = join(dir, 'state.json')
    try {
      await writeFile(
        file,
        JSON.stringify({
          version: 1,
          scope: '["cli_test","agent-test","ou_owner"]',
          grants: [['oc_group', 'ou_guest']],
          requests: []
        })
      )
      await utimes(file, new Date(start), new Date(start))
      const migrated = await FeishuAuthorizationStore.open(file, binding)
      expect(migrated.allowed('oc_group', 'ou_guest')).toBe(true)
      const state = JSON.parse(await readFile(file, 'utf8'))
      expect(state.version).toBe(3)
      expect(state.grants).toEqual([
        {
          chatId: 'oc_group',
          userId: 'ou_guest',
          approvedAt: start,
          expiresAt: start + 30 * DAY_MS
        }
      ])
      vi.setSystemTime(start + 30 * DAY_MS)
      const restored = await FeishuAuthorizationStore.open(file, binding)
      expect(restored.allowed('oc_group', 'ou_guest')).toBe(false)
      const saved = JSON.parse(await readFile(file, 'utf8'))
      expect(saved.grants).toEqual([])
      expect(saved.history.oc_group.users).toEqual(['ou_guest'])
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('accepts fresh applications after archival or manual disable without restoring stale grants', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-idle-'))
    const file = join(dir, 'state.json')
    const start = Date.UTC(2026, 11, 12)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(start)
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner'],
      allowedGroups: ['oc_configured']
    })
    try {
      const token = vi.fn(async () => 'om_card')
      const store = await FeishuAuthorizationStore.open(file, binding)
      await store.request('oc_new', 'ou_guest', token)
      expect(await store.approveFromOrca(store.accessSummary().requests[0].id)).toBe(true)
      await store.enableGroup('ou_owner', 'oc_owner_only')
      vi.setSystemTime(start + 30 * DAY_MS)
      expect(store.allowed('oc_new', 'ou_guest')).toBe(false)
      expect(store.accessSummary().grants).toEqual([])
      expect(store.groupAllowed('oc_new')).toBe(true)
      await store.recordGroupActivity('oc_new')
      vi.setSystemTime(start + GROUP_IDLE_MS)
      expect(store.groupAllowed('oc_owner_only')).toBe(false)
      expect(store.groupAllowed('oc_configured')).toBe(true)
      expect(store.groupAllowed('oc_new')).toBe(true)
      vi.setSystemTime(start + 30 * DAY_MS + GROUP_IDLE_MS)
      expect(store.groupAllowed('oc_new')).toBe(false)
      await store.cleanup()
      const saved = JSON.parse(await readFile(file, 'utf8'))
      expect(saved.enabledGroups).toEqual(['oc_configured'])
      expect(saved.grants).toEqual([])
      expect(saved.requests).toEqual([])
      expect(saved.history.oc_new.users).toEqual(['ou_guest'])
      const restored = await FeishuAuthorizationStore.open(file, binding)
      expect(restored.accessSummary()).toEqual({
        enabledGroups: ['oc_configured'],
        permanentGroups: ['oc_configured'],
        grants: [],
        requests: []
      })
      await restored.request('oc_new', 'ou_stranger', token)
      await restored.request('oc_new', 'ou_guest', token)
      expect(token).toHaveBeenCalledTimes(3)
      expect(restored.groupAllowed('oc_new')).toBe(false)
      expect(restored.allowed('oc_new', 'ou_guest')).toBe(false)
      const guestRequest = () =>
        restored.accessSummary().requests.find(({ userId }) => userId === 'ou_guest')!
      expect(await restored.approveFromOrca(guestRequest().id)).toBe(true)
      expect(restored.allowed('oc_new', 'ou_guest')).toBe(true)
      expect(await restored.enableGroup('ou_owner', 'oc_owner_only')).toBe(true)
      expect(restored.groupAllowed('oc_owner_only')).toBe(true)
      await restored.disableGroup('oc_new')
      await restored.request('oc_new', 'ou_guest', token)
      await restored.request('oc_new', 'ou_guest', token)
      expect(token).toHaveBeenCalledTimes(4)
      expect(restored.groupAllowed('oc_new')).toBe(false)
      expect(restored.allowed('oc_new', 'ou_guest')).toBe(false)
      expect(await restored.approveFromOrca(guestRequest().id)).toBe(true)
      expect(restored.allowed('oc_new', 'ou_guest')).toBe(true)
      expect(restored.allowed('oc_new', 'ou_stranger')).toBe(false)
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps pinned groups first across restarts and starts a fresh idle window when unpinned', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-permanent-'))
    const file = join(dir, 'state.json')
    const start = Date.UTC(2026, 11, 12)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(start)
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner'],
      allowedGroups: ['oc_legacy']
    })
    try {
      const store = await FeishuAuthorizationStore.open(file, binding)
      await store.enableGroup('ou_owner', 'oc_normal')
      await store.enableGroup('ou_owner', 'oc_pinned')
      expect(await store.setGroupPermanent('oc_missing', true)).toBe(false)
      expect(await store.setGroupPermanent('oc_pinned', true)).toBe(true)
      expect(store.accessSummary().enabledGroups).toEqual(['oc_legacy', 'oc_pinned', 'oc_normal'])
      await store.request('oc_pinned', 'ou_guest', async () => 'om_card')
      expect(await store.approveFromOrca(store.accessSummary().requests[0].id)).toBe(true)

      const unpinAt = start + 100 * DAY_MS
      vi.setSystemTime(unpinAt)
      const restored = await FeishuAuthorizationStore.open(file, binding)
      expect(restored.accessSummary().permanentGroups).toEqual(['oc_legacy', 'oc_pinned'])
      expect(restored.accessSummary().enabledGroups).toEqual(['oc_legacy', 'oc_pinned'])
      expect(restored.allowed('oc_pinned', 'ou_guest')).toBe(false)
      await restored.setGroupPermanent('oc_legacy', false)
      await restored.request('oc_pinned', 'ou_guest', async () => 'om_new_card')
      expect(await restored.approveFromOrca(restored.accessSummary().requests[0].id)).toBe(true)
      expect(restored.allowed('oc_pinned', 'ou_guest')).toBe(true)
      await restored.request('oc_pinned', 'ou_another_guest', async () => 'om_pending')
      expect(restored.accessSummary().requests).toHaveLength(1)
      await restored.disableGroup('oc_pinned')
      expect(restored.accessSummary()).toMatchObject({
        enabledGroups: ['oc_legacy'],
        permanentGroups: [],
        grants: [],
        requests: []
      })

      vi.setSystemTime(unpinAt + GROUP_IDLE_MS - 1)
      const beforeExpiry = await FeishuAuthorizationStore.open(file, binding)
      expect(beforeExpiry.accessSummary().permanentGroups).toEqual([])
      expect(beforeExpiry.accessSummary().enabledGroups).toEqual(['oc_legacy'])
      expect(await beforeExpiry.setGroupPermanent('oc_legacy', false)).toBe(true)
      vi.setSystemTime(unpinAt + GROUP_IDLE_MS)
      await beforeExpiry.cleanup()
      const expired = await FeishuAuthorizationStore.open(file, binding)
      expect(expired.accessSummary().enabledGroups).toEqual([])
      expect(await expired.setGroupPermanent('oc_legacy', true)).toBe(false)
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps a dynamic group past day 60 only while a current grant or request protects it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-idle-protected-'))
    const start = Date.UTC(2026, 11, 12)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(start)
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner'],
      authorizationExpiryDays: 61
    })
    try {
      const store = await FeishuAuthorizationStore.open(join(dir, 'state.json'), binding)
      const send = async () => 'om_card'
      await store.request('oc_group', 'ou_guest', send)
      expect(await store.approveFromOrca(store.accessSummary().requests[0].id)).toBe(true)
      vi.setSystemTime(start + GROUP_IDLE_MS)
      expect(store.allowed('oc_group', 'ou_guest')).toBe(true)
      vi.setSystemTime(start + 61 * DAY_MS - 1)
      await store.request('oc_group', 'ou_other', send)
      vi.setSystemTime(start + 61 * DAY_MS)
      expect(store.allowed('oc_group', 'ou_guest')).toBe(false)
      expect(store.groupAllowed('oc_group')).toBe(true)
      vi.setSystemTime(start + 62 * DAY_MS)
      await store.cleanup()
      expect(store.groupAllowed('oc_group')).toBe(false)
      expect(store.accessSummary().requests).toEqual([])
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('does not apply grants if durable storage fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-auth-failure-'))
    const binding = feishuBinding.parse({
      botId: 'agent-test',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner'],
      allowedGroups: ['oc_group']
    })
    try {
      const store = await FeishuAuthorizationStore.open(join(dir, 'state.json'), binding)
      let token = ''
      await store.request('oc_group', 'ou_guest', async (value) => {
        token = value
        return 'om_card'
      })
      await rm(dir, { recursive: true, force: true })
      await expect(store.approve('ou_owner', token, 'oc_group', 'om_card')).rejects.toThrow()
      expect(store.allowed('oc_group', 'ou_guest')).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
