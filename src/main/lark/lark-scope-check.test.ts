import { describe, expect, it } from 'vitest'
import { summarizeFeishuScopes } from './lark-scope-check'

describe('Feishu tenant permission bundles', () => {
  it('refuses to submit bundles containing directory scopes outside connector setup', () => {
    const scope = (scope_name: string) => ({
      scope_name,
      scope_type: 'tenant' as const,
      grant_status: 2
    })
    const members = scope('im:chat.members:read')
    for (const [id, extra] of [
      ['directory', 'contact:contact.base:readonly'],
      ['personName', 'contact:user.base:readonly']
    ]) {
      const { checks, applyScopes } = summarizeFeishuScopes([members, scope(extra)])
      expect(checks.find(({ id }) => id === 'members')?.optional).toBe(false)
      expect(checks.find((check) => check.id === id)).toBeUndefined()
      expect(applyScopes).toEqual([])
    }
    expect(summarizeFeishuScopes([members]).applyScopes).toEqual(['im:chat.members:read'])
    expect(summarizeFeishuScopes([members, scope('im:message.group_msg')]).applyScopes).toEqual([])
  })
  it('does not treat user grants as tenant grants or offer a bundled request with unrelated rows', () => {
    const pending = {
      scope_name: 'im:message:send_as_bot',
      scope_type: 'tenant',
      grant_status: 2
    } as const
    const userGrant = { ...pending, scope_type: 'user', grant_status: 1 } as const
    expect(summarizeFeishuScopes([userGrant]).checks.find(({ id }) => id === 'send')?.status).toBe(
      'missing'
    )
    expect(summarizeFeishuScopes([pending, userGrant]).applyScopes).toEqual([
      'im:message:send_as_bot'
    ])
    expect(
      summarizeFeishuScopes([pending, userGrant, { ...pending, scope_name: 'unrelated:write' }])
        .applyScopes
    ).toEqual([])
    expect(
      summarizeFeishuScopes([pending, { ...userGrant, scope_type: undefined }]).applyScopes
    ).toEqual([])
  })
})
