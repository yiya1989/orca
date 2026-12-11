import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Lark from '@larksuiteoapi/node-sdk'
import { describe, expect, it, vi } from 'vitest'
import { FeishuAuthorizationStore } from './feishu-authorization-store'
import { feishuAuthorizationReplay } from './feishu-authorization-replay'
import { feishuPendingMessage } from './feishu-pending-message'
import { feishuBinding, feishuLocation, routeFeishuMessage } from './feishu-routing'

const binding = feishuBinding.parse({
  appId: 'cli_test',
  appSecret: 'test-only',
  botId: 'bot-test',
  botOpenId: 'ou_bot',
  ownerOpenId: 'ou_owner',
  allowedUsers: ['ou_owner'],
  allowedGroups: []
})
const client = () => new Lark.Client({ appId: binding.appId, appSecret: binding.appSecret })
const event = (messageId: string, createdAt: number, text: string) => ({
  sender: { sender_type: 'user', sender_id: { open_id: 'ou_guest' } },
  message: {
    message_id: messageId,
    root_id: 'om_thread',
    create_time: String(createdAt),
    chat_id: 'oc_new',
    chat_type: 'group',
    message_type: 'text',
    content: JSON.stringify({ text: `@bot ${text}` }),
    mentions: [{ key: '@bot', id: { open_id: 'ou_bot' } }]
  }
})

describe('Feishu authorization last-message replay', () => {
  it('persists only the latest mention and retries it once through the authorized original thread', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-replay-'))
    const file = join(dir, 'state.json')
    try {
      const store = await FeishuAuthorizationStore.open(file, binding)
      let token = ''
      let cards = 0
      const send = async (value: string) => {
        cards++
        token = value
        return 'om_card'
      }
      for (const [id, time, text] of [
        ['om_first', 10, 'first'],
        ['om_last', 20, 'last'],
        ['om_older', 15, 'older'],
        ['om_last', 20, 'duplicate']
      ] as const) {
        const pending = feishuPendingMessage(binding, event(id, time, text))
        expect(pending).not.toBeNull()
        await store.request('oc_new', 'ou_guest', send, pending!)
      }
      expect(cards).toBe(1)
      expect(JSON.parse(await readFile(file, 'utf8')).requests[0].latestMessage.messageId).toBe(
        'om_last'
      )
      const restored = await FeishuAuthorizationStore.open(file, binding)
      expect(await restored.approve('ou_guest', token, 'oc_new', 'om_card')).toBeNull()
      expect(restored.pendingReplays()).toEqual([])
      await restored.approve('ou_owner', token, 'oc_new', 'om_card')
      expect(restored.pendingReplays()[0].latestMessage?.messageId).toBe('om_last')
      const replay = feishuAuthorizationReplay(client(), binding, restored)
      await replay(async () => false)
      expect(restored.pendingReplays()).toHaveLength(1)
      const restarted = await FeishuAuthorizationStore.open(file, binding)
      const replayAfterRestart = feishuAuthorizationReplay(client(), binding, restarted)
      const received: string[] = []
      const receive = async (input: unknown) => {
        const routed = routeFeishuMessage(
          binding,
          input,
          undefined,
          (chat, user) => restarted.allowed(chat, user),
          (chat) => restarted.groupAllowed(chat)
        )
        expect(routed?.text).toBe('last')
        expect(feishuLocation(routed?.externalId ?? '')).toEqual([
          'cli_test',
          'oc_new',
          'om_thread',
          ''
        ])
        received.push(routed!.deliveryId)
        return true
      }
      await Promise.all([replayAfterRestart(receive), replayAfterRestart(receive)])
      await replayAfterRestart(receive)
      expect(received).toEqual(['om_last'])
      expect(restarted.pendingReplays()).toEqual([])
      expect((await restarted.approve('ou_owner', token, 'oc_new', 'om_card'))?.replayPending).toBe(
        false
      )
      expect(JSON.parse(await readFile(file, 'utf8')).requests[0].latestMessage).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('recovers only the last same-user mention before approval for older cards without a stored message', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-feishu-legacy-replay-'))
    try {
      const store = await FeishuAuthorizationStore.open(join(dir, 'state.json'), binding)
      let token = ''
      await store.request('oc_new', 'ou_guest', async (value) => {
        token = value
        return 'om_card'
      })
      await store.approve('ou_owner', token, 'oc_new', 'om_card')
      const approvedAt = store.pendingReplays()[0].approvedAt
      const history = (
        id: string,
        time: number,
        user: string,
        mentions = [{ key: '@bot', id: 'ou_bot' }]
      ) => ({
        message_id: id,
        create_time: String(time),
        msg_type: 'text',
        sender: { sender_type: 'user', id: user, id_type: 'open_id' },
        body: { content: JSON.stringify({ text: `@bot ${id}` }) },
        mentions: mentions.map((mention) => ({ ...mention, id_type: 'open_id', name: 'Bot' }))
      })
      const api = client()
      vi.spyOn(api.im.v1.message, 'list').mockResolvedValue({
        code: 0,
        data: {
          has_more: false,
          items: [
            history('om_after', approvedAt + 1, 'ou_guest'),
            history('om_other_user', approvedAt - 1, 'ou_other'),
            history('om_unmentioned', approvedAt - 2, 'ou_guest', []),
            history('om_last', approvedAt - 3, 'ou_guest'),
            history('om_first', approvedAt - 4, 'ou_guest')
          ]
        }
      })
      const replay = feishuAuthorizationReplay(api, binding, store)
      const received: string[] = []
      await replay(async (input) => {
        const routed = routeFeishuMessage(
          binding,
          input,
          undefined,
          (chat, user) => store.allowed(chat, user),
          (chat) => store.groupAllowed(chat)
        )
        received.push(routed!.deliveryId)
        return true
      })
      expect(received).toEqual(['om_last'])
      expect(store.pendingReplays()).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
