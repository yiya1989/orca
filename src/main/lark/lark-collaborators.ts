import type { Client } from '@larksuiteoapi/node-sdk'

type Collaborator = { type?: string; user_id?: string }
const openId = /^ou_[a-zA-Z0-9_]+$/

export function parseFeishuCollaborators(collaborators: Collaborator[] | undefined) {
  if (!Array.isArray(collaborators)) {
    throw new Error('collaborators_unavailable')
  }
  const owners = new Set<string>()
  const administrators = new Set<string>()
  for (const member of collaborators) {
    if (member?.type !== 'owner' && member?.type !== 'administrator') {
      continue
    }
    if (typeof member.user_id !== 'string' || !openId.test(member.user_id)) {
      throw new Error('collaborators_unavailable')
    }
    const ids = member.type === 'owner' ? owners : administrators
    ids.add(member.user_id)
  }
  if (owners.size !== 1) {
    throw new Error('collaborators_unavailable')
  }
  const [ownerOpenId] = owners
  administrators.delete(ownerOpenId)
  return { ownerOpenId, allowedUsers: [ownerOpenId, ...[...administrators].sort()] }
}

export async function readFeishuCollaborators(api: Client, appId: string) {
  const result = await api
    .request<{ code?: number; data?: { collaborators?: Collaborator[] } }>({
      method: 'GET',
      url: `/open-apis/application/v6/applications/${encodeURIComponent(appId)}/collaborators`,
      params: { user_id_type: 'open_id' },
      timeout: 10_000
    })
    .catch(() => {
      throw new Error('collaborators_unavailable')
    })
  if (result.code !== 0) {
    throw new Error('collaborators_unavailable')
  }
  return parseFeishuCollaborators(result.data?.collaborators)
}
