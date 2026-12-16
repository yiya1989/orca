import { describe, expect, it } from 'vitest'
import { parseFeishuCollaborators } from './lark-collaborators'

describe('Feishu app collaborator access', () => {
  it('allows exactly the owner and administrators regardless of API order or duplicates', () => {
    expect(
      parseFeishuCollaborators([
        { type: 'administrator', user_id: 'ou_z' },
        { type: 'developer', user_id: 'ou_dev' },
        { type: 'owner', user_id: 'ou_owner' },
        { type: 'operator', user_id: 'ou_ops' },
        { type: 'administrator', user_id: 'ou_owner' },
        { type: 'administrator', user_id: 'ou_a' }
      ])
    ).toEqual({ ownerOpenId: 'ou_owner', allowedUsers: ['ou_owner', 'ou_a', 'ou_z'] })
  })

  it('rejects an incomplete or ambiguous source instead of rewriting access', () => {
    expect(() => parseFeishuCollaborators([])).toThrow('collaborators_unavailable')
    expect(() =>
      parseFeishuCollaborators([
        { type: 'owner', user_id: 'ou_owner' },
        { type: 'owner', user_id: 'ou_second' }
      ])
    ).toThrow('collaborators_unavailable')
    expect(() =>
      parseFeishuCollaborators([
        { type: 'owner', user_id: 'ou_owner' },
        { type: 'administrator', user_id: 'other_id_type' }
      ])
    ).toThrow('collaborators_unavailable')
  })
})
