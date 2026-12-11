import { expect, it } from 'vitest'
import { decodeBotFeishuResponse } from './bot-lark-management-response'

it('keeps legacy Lark IDs and valid approvals when a host omits display data or sends a bad row', () => {
  const grant = { chatId: 'oc_group', userId: 'ou_person', expiresAt: 1_800_000_000_000 }
  const result = decodeBotFeishuResponse({
    ok: true,
    connections: [
      null,
      {
        appId: 'cli_legacy',
        domain: 'lark',
        allowedUsers: ['ou_person'],
        enabledGroups: ['oc_group'],
        grants: [{ ...grant, expiresAt: 9e15 }, grant]
      }
    ]
  })
  expect(result).toMatchObject({
    ok: true,
    connections: [
      {
        appId: 'cli_legacy',
        domain: 'lark',
        name: null,
        allowedUsers: ['ou_person'],
        enabledGroups: ['oc_group'],
        permanentGroups: [],
        grants: [grant],
        requests: []
      }
    ]
  })
  expect(decodeBotFeishuResponse(null)).toEqual({ ok: false, error: 'host_unavailable' })
})
