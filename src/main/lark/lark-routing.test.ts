import { describe, expect, it } from 'vitest'
import {
  canAskFeishu,
  canActivateFeishuGroup,
  nativeFeishuMemberAllowed,
  feishuBinding,
  feishuAuthorizationRequest,
  feishuConversationId,
  feishuLocation,
  routeFeishuMessage
} from './lark-routing'
import type { Bot } from '../../shared/bot-types'

describe('Feishu message routing', () => {
  it('honors native invitations only for the matching app and source, and revokes them immediately', () => {
    const bot: Pick<Bot, 'members'> = {
      members: [
        { id: 'ou_invited', name: 'Invited person', source: 'lark', workspaceId: 'cli_native' },
        { id: 'ou_other_app', name: 'Other app', source: 'lark', workspaceId: 'cli_other' },
        { id: 'ou_other_source', name: 'Other source', source: 'slack', workspaceId: 'cli_native' }
      ]
    }
    const native = feishuBinding.parse({
      botId: 'agent-native',
      appId: 'cli_native',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner']
    })
    const binding = { ...native, nativeMemberAllowed: nativeFeishuMemberAllowed(() => bot, native) }
    expect(canAskFeishu(binding, 'ou_invited')).toBe(true)
    expect(canActivateFeishuGroup(binding, 'ou_invited')).toBe(true)
    expect(canAskFeishu(binding, 'ou_other_app')).toBe(false)
    expect(canActivateFeishuGroup(binding, 'ou_other_app')).toBe(false)
    expect(canAskFeishu(binding, 'ou_other_source')).toBe(false)
    expect(canActivateFeishuGroup(binding, 'ou_other_source')).toBe(false)
    bot.members = []
    expect(canAskFeishu(binding, 'ou_invited')).toBe(false)
    expect(canActivateFeishuGroup(binding, 'ou_invited')).toBe(false)
    expect(canAskFeishu(binding, 'ou_owner')).toBe(true)
  })
  it('isolates a rebound bot without changing the outbound destination', () => {
    const base = 'cli_test:oc_dm::ou_alice'
    const scope = 'a'.repeat(64)
    expect(feishuConversationId(base, scope, false)).toBe(base)
    const rebound = feishuConversationId(base, scope, true)
    expect(rebound).not.toBe(base)
    expect(feishuLocation(rebound)).toEqual(feishuLocation(base))
  })
  const binding = feishuBinding.parse({
    botId: 'agent-feishu',
    appId: 'cli_test',
    appSecret: 'test-only',
    botOpenId: 'ou_bot',
    allowedUsers: ['ou_alice'],
    allowedGroups: ['oc_group']
  })
  const mentions = [{ key: '@_user_1', id: { open_id: 'ou_bot' } }]
  const event = {
    sender: { sender_type: 'user', sender_id: { open_id: 'ou_alice' } },
    message: {
      message_id: 'om_reply',
      root_id: 'om_root',
      chat_id: 'oc_group',
      chat_type: 'group',
      message_type: 'text',
      content: JSON.stringify({ text: '@_user_1 hello' }),
      mentions
    }
  }

  it('reuses the Feishu DM key across messages and keeps Lark in a separate chat', () => {
    const dm = {
      ...event,
      message: {
        ...event.message,
        chat_type: 'p2p',
        chat_id: 'oc_dm',
        root_id: null
      }
    }
    const first = routeFeishuMessage(binding, dm)
    const next = routeFeishuMessage(binding, {
      ...dm,
      message: { ...dm.message, message_id: 'om_next' }
    })
    const lark = routeFeishuMessage({ ...binding, domain: 'lark' }, dm)
    expect(first?.externalId).toBe('cli_test:oc_dm::ou_alice')
    expect(next?.externalId).toBe(first?.externalId)
    expect(next?.deliveryId).not.toBe(first?.deliveryId)
    expect(lark?.externalId).not.toBe(first?.externalId)
    expect(feishuLocation(lark?.externalId ?? '', 'feishu')).toBeNull()
    expect(feishuLocation(lark?.externalId ?? '', 'lark')).toEqual(
      feishuLocation(first?.externalId ?? '', 'feishu')
    )
  })

  it('requests authorization only for user mentions in an allowed group', () => {
    const guest = {
      ...event,
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_guest' } },
      message: { ...event.message, message_type: 'post' }
    }
    expect(feishuAuthorizationRequest(binding, guest)?.userId).toBe('ou_guest')
    expect(routeFeishuMessage(binding, guest)).toBeNull()
    for (const message of [
      { ...guest.message, chat_id: 'oc_other' },
      { ...guest.message, mentions: [] },
      { ...guest.message, chat_type: 'p2p' }
    ]) {
      expect(feishuAuthorizationRequest(binding, { ...guest, message })).toBeNull()
    }
  })

  it('accepts an approved group member’s rich-text mention without widening access', () => {
    const guest = {
      ...event,
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_guest' } },
      message: {
        ...event.message,
        message_type: 'post',
        content: JSON.stringify({
          title: '',
          content: [
            [
              { tag: 'at', user_id: '@_user_1', user_name: '' },
              { tag: 'text', text: ' 再次测试：收到请回复～' }
            ]
          ],
          content_v2: [[{ tag: 'md', text: '再次测试：收到请回复～' }]]
        })
      }
    }
    const allowed = (chat: string, user: string) => chat === 'oc_group' && user === 'ou_guest'
    expect(routeFeishuMessage(binding, guest, undefined, allowed)?.text).toBe(
      '再次测试：收到请回复～'
    )
    expect(routeFeishuMessage(binding, guest)).toBeNull()
    for (const message of [
      { ...guest.message, chat_id: 'oc_other' },
      { ...guest.message, chat_type: 'p2p' },
      { ...guest.message, mentions: [] },
      { ...guest.message, content: '{' },
      { ...guest.message, message_type: 'interactive' },
      { ...guest.message, content: '{"content":[[{"tag":"img","image_key":"image"}]]}' }
    ]) {
      expect(routeFeishuMessage(binding, { ...guest, message }, undefined, allowed)).toBeNull()
    }
  })

  it('keeps allowed mentions in the original thread and drops unauthorized input', () => {
    const routed = routeFeishuMessage(binding, event)
    expect(routed?.text).toBe('hello')
    expect(routed?.deliveryId).toBe('om_reply')
    expect(feishuLocation(routed?.externalId ?? '')).toEqual([
      'cli_test',
      'oc_group',
      'om_root',
      ''
    ])
    expect(
      routeFeishuMessage(binding, { ...event, message: { ...event.message, mentions: [] } })
    ).toBeNull()
    expect(
      routeFeishuMessage(binding, { ...event, message: { ...event.message, chat_id: 'oc_other' } })
    ).toBeNull()
    expect(
      routeFeishuMessage(binding, { ...event, sender: { ...event.sender, sender_type: 'app' } })
    ).toBeNull()
    expect(
      routeFeishuMessage(binding, {
        ...event,
        sender: { ...event.sender, sender_id: { open_id: 'ou_other' } }
      })
    ).toBeNull()
  })

  it('keeps a direct conversation stable across multiple messages', () => {
    const message = { ...event.message, chat_type: 'p2p', chat_id: 'oc_dm', mentions: [] }
    const first = routeFeishuMessage(binding, { ...event, message })
    const second = routeFeishuMessage(binding, {
      ...event,
      message: { ...message, message_id: 'om_next' }
    })
    expect(first?.externalId).toBe('cli_test:oc_dm::ou_alice')
    expect(second?.externalId).toBe(first?.externalId)
  })

  it('accepts unmentioned replies only in a previously linked, allowed thread', () => {
    const reply = {
      ...event,
      message: { ...event.message, content: '{"text":"不错不错"}', mentions: [] }
    }
    const linked = (id: string) => id === 'cli_test:oc_group:om_root:'
    expect(routeFeishuMessage(binding, reply, linked)?.text).toBe('不错不错')
    expect(routeFeishuMessage(binding, reply, linked)?.externalId).toBe(
      routeFeishuMessage(binding, event)?.externalId
    )
    expect(routeFeishuMessage(binding, reply)).toBeNull()
    for (const message of [
      { ...reply.message, root_id: '' },
      { ...reply.message, root_id: 'om_other' },
      { ...reply.message, chat_id: 'oc_other' }
    ]) {
      expect(routeFeishuMessage(binding, { ...reply, message }, linked)).toBeNull()
    }
    expect(
      routeFeishuMessage(
        binding,
        {
          ...reply,
          sender: { sender_type: 'user', sender_id: { open_id: 'ou_other' } }
        },
        linked
      )
    ).toBeNull()
  })
})
