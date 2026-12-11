import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DAY_MS, feishuAuthorizationFile } from './feishu-authorization-state'
import { FeishuAuthorizationStore } from './feishu-authorization-store'
import { feishuBinding, routeFeishuMessage } from './feishu-routing'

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
      await writeFile(legacy, '{broken')
      await expect(feishuAuthorizationFile(dir, first)).rejects.toThrow()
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
      expect(saved.version).toBe(2)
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
      expect(state.version).toBe(2)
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
      expect(JSON.parse(await readFile(file, 'utf8')).grants).toEqual(state.grants)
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
