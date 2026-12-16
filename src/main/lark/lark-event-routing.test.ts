import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@larksuiteoapi/node-sdk'
import { describe, expect, it, vi } from 'vitest'
import { feishuAuthorization } from './lark-authorization'
import { FeishuAuthorizationStore } from './lark-authorization-store'
import { routeAuthorizedFeishuMessage } from './lark-event-routing'
import { feishuAuthorizationRequest, feishuBinding } from './lark-routing'

const binding = feishuBinding.parse({
  botId: 'agent-test',
  appId: 'cli_test',
  appSecret: 'test-only',
  ownerOpenId: 'ou_owner',
  botOpenId: 'ou_bot',
  allowedUsers: ['ou_explicit'],
  allowedGroups: []
})
const event = {
  sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner' } },
  message: {
    message_id: 'om_message',
    chat_id: 'oc_new',
    chat_type: 'group',
    message_type: 'text',
    content: '{"text":"@bot hello"}',
    mentions: [{ key: '@bot', id: { open_id: 'ou_bot' } }]
  }
}

describe('Feishu collaborator group activation', () => {
  it('lets a synced administrator ask in a new group and in DM without granting card approval', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-admin-'))
    const managed = {
      ...binding,
      allowedUsers: ['ou_owner', 'ou_admin'],
      collaboratorAccess: true as const
    }
    const admin = { ...event, sender: { ...event.sender, sender_id: { open_id: 'ou_admin' } } }
    try {
      const store = await FeishuAuthorizationStore.open(join(dir, 'state.json'), managed)
      expect((await routeAuthorizedFeishuMessage(managed, admin, store))?.text).toBe('hello')
      expect(store.groupAllowed('oc_new')).toBe(true)
      const dm = { ...admin, message: { ...admin.message, chat_type: 'p2p', mentions: [] } }
      expect((await routeAuthorizedFeishuMessage(managed, dm, store))?.senderId).toBe('ou_admin')
      let token = ''
      await store.request('oc_new', 'ou_guest', async (value) => {
        token = value
        return 'om_card'
      })
      expect(await store.approve('ou_admin', token, 'oc_new', 'om_card')).toBeNull()
      expect(await store.approve('ou_owner', token, 'oc_new', 'om_card')).not.toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('sends one card for a non-owner mention after disabling the group and admits only after approval', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-disabled-group-'))
    try {
      const store = await FeishuAuthorizationStore.open(join(dir, 'state.json'), binding)
      await store.enableGroup('ou_owner', 'oc_new')
      await store.disableGroup('oc_new')
      const guest = {
        ...event,
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_guest' } }
      }
      const create = vi.fn().mockResolvedValue({ code: 0, data: { message_id: 'om_card' } })
      const authorization = feishuAuthorization(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this request path only invokes im.v1.message.create.
        { im: { v1: { message: { create } } } } as unknown as Client,
        binding,
        store
      )
      const receive = async (input: unknown) => {
        const routed = await routeAuthorizedFeishuMessage(binding, input, store)
        if (!routed) {
          await authorization.request(input)
        }
        return routed
      }
      expect(await receive(guest)).toBeNull()
      expect(await receive(guest)).toBeNull()
      expect(create).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          data: expect.objectContaining({ receive_id: 'oc_new', msg_type: 'interactive' })
        })
      )
      expect(store.groupAllowed('oc_new')).toBe(false)
      const [request] = store.accessSummary().requests
      expect(await store.approveFromOrca(request.id)).toBe(true)
      expect((await receive(guest))?.text).toBe('hello')
      expect(create).toHaveBeenCalledTimes(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('admits the first owner mention durably while keeping member approval scoped to that group', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-groups-'))
    const file = join(dir, 'state.json')
    try {
      const store = await FeishuAuthorizationStore.open(file, binding)
      const guest = {
        ...event,
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_guest' } }
      }
      expect(await routeAuthorizedFeishuMessage(binding, guest, store)).toBeNull()
      expect(await store.enableGroup('ou_guest', 'oc_new')).toBe(false)
      expect(await store.enableGroup('ou_owner', 'invalid')).toBe(false)
      let cards = 0
      const send = async () => {
        cards++
        return 'om_card'
      }
      expect(feishuAuthorizationRequest(binding, guest, () => true)?.chatId).toBe('oc_new')
      expect(store.groupAllowed('oc_new')).toBe(false)
      const results = await Promise.all([
        routeAuthorizedFeishuMessage(binding, event, store),
        routeAuthorizedFeishuMessage(binding, event, store),
        routeAuthorizedFeishuMessage(
          binding,
          {
            ...event,
            message: {
              ...event.message,
              chat_id: 'oc_rich',
              message_type: 'post',
              content: '{"content":[[{"tag":"at","user_id":"@bot"},{"tag":"text","text":"hello"}]]}'
            }
          },
          store
        )
      ])
      expect(results.map((row) => row?.text)).toEqual(['hello', 'hello', 'hello'])
      expect(JSON.parse(await readFile(file, 'utf8')).enabledGroups).toEqual(['oc_new', 'oc_rich'])
      expect(await routeAuthorizedFeishuMessage(binding, guest, store)).toBeNull()
      expect(
        feishuAuthorizationRequest(binding, guest, (chat) => store.groupAllowed(chat))?.chatId
      ).toBe('oc_new')
      let token = ''
      await store.request('oc_new', 'ou_guest', async (value) => {
        token = value
        return send()
      })
      expect(cards).toBe(1)
      expect(await store.approve('ou_guest', token, 'oc_new', 'om_card')).toBeNull()
      expect(await store.approve('ou_owner', token, 'oc_new', 'om_card')).not.toBeNull()
      expect((await routeAuthorizedFeishuMessage(binding, guest, store))?.text).toBe('hello')
      expect(
        await routeAuthorizedFeishuMessage(
          binding,
          { ...guest, message: { ...guest.message, chat_id: 'oc_other' } },
          store
        )
      ).toBeNull()
      const restored = await FeishuAuthorizationStore.open(file, binding)
      expect(restored.groupAllowed('oc_new')).toBe(true)
      expect(restored.allowed('oc_new', 'ou_guest')).toBe(true)
      expect((await routeAuthorizedFeishuMessage(binding, event, restored))?.text).toBe('hello')
      for (const changed of [
        { ...binding, appId: 'cli_other' },
        { ...binding, botId: 'other-bot' },
        { ...binding, ownerOpenId: 'ou_other' }
      ]) {
        const scoped = await FeishuAuthorizationStore.open(file, changed)
        expect(scoped.groupAllowed('oc_new')).toBe(false)
        expect(scoped.allowed('oc_new', 'ou_guest')).toBe(false)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects invalid activation events and does not admit a group when persistence fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-groups-failure-'))
    try {
      const store = await FeishuAuthorizationStore.open(join(dir, 'state.json'), binding)
      for (const input of [
        { ...event, sender: { ...event.sender, sender_type: 'app' } },
        {
          ...event,
          sender: { sender_type: 'user', sender_id: { open_id: 'ou_explicit' } }
        },
        ...[
          { ...event.message, chat_id: 'invalid' },
          { ...event.message, chat_type: 'p2p' },
          { ...event.message, mentions: [] },
          { ...event.message, mentions: [{ key: '@bot', id: { open_id: 'ou_other' } }] },
          { ...event.message, message_type: 'image' },
          { ...event.message, content: '{' },
          { ...event.message, content: '{"text":"@bot "}' },
          {
            ...event.message,
            message_type: 'post',
            content: '{"content":[[{"tag":"img","image_key":"image"}]]}'
          }
        ].map((message) => ({ ...event, message }))
      ]) {
        await routeAuthorizedFeishuMessage(binding, input, store)
        expect(store.groupAllowed('oc_new')).toBe(false)
      }
      await rm(dir, { recursive: true, force: true })
      expect(await routeAuthorizedFeishuMessage(binding, event, store)).toBeNull()
      expect(store.groupAllowed('oc_new')).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
