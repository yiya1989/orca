import type { Client } from '@larksuiteoapi/node-sdk'
import {
  larkPermissionIds,
  larkPermissionScopes,
  isFeishuExtendedPermission,
  isFeishuPermissionRequired,
  type LarkReportedPermission
} from '../../shared/lark-permission-report'

type Check = LarkReportedPermission
type Scope = { scope_name: string; grant_status: number; scope_type?: 'user' | 'tenant' }
const endpoint = '/open-apis/application/v6/scopes'

export function summarizeFeishuScopes(rows: Scope[]) {
  const checks: Check[] = larkPermissionIds.map((id) => {
    const candidates = larkPermissionScopes[id]
    for (const [grant, status] of [
      [1, 'granted'],
      [2, 'pending']
    ] as const) {
      const scope = candidates.find((name) =>
        rows.some(
          (row) =>
            row.scope_type === 'tenant' && row.scope_name === name && row.grant_status === grant
        )
      )
      if (scope) {
        return { id, status, scope, optional: !isFeishuPermissionRequired(id) }
      }
    }
    const unknown = rows.some(
      (row) =>
        row.scope_type !== 'user' &&
        candidates.includes(row.scope_name) &&
        (row.scope_type !== 'tenant' || (row.grant_status !== 1 && row.grant_status !== 2))
    )
    return {
      id,
      status: unknown ? 'unknown' : 'missing',
      scope: candidates[0],
      optional: !isFeishuPermissionRequired(id)
    }
  })
  const needed = new Set(
    // A pending all-messages scope can also appear under group mentions.
    checks
      .filter(
        ({ id, scope, status }) =>
          status === 'pending' &&
          !isFeishuExtendedPermission(id) &&
          scope !== larkPermissionScopes.groupHistory[0]
      )
      .map(({ scope }) => scope)
  )
  const outstanding = rows.filter(
    ({ scope_type, grant_status }) =>
      (scope_type !== 'tenant' && scope_type !== 'user') || grant_status !== 1
  )
  // The API submits a bundle and accepts no scope IDs. Decline if any row is outside the reviewed tenant set.
  const applyScopes = outstanding.every(
    ({ scope_type, grant_status, scope_name }) =>
      scope_type === 'tenant' && grant_status === 2 && needed.has(scope_name)
  )
    ? [...needed].sort()
    : []
  return { checks, applyScopes }
}

export async function readFeishuScopes(api: Client) {
  const result = await api
    .request<{ code?: number; data?: { scopes?: Scope[] } }>({
      method: 'GET',
      url: endpoint,
      timeout: 8_000
    })
    .catch(() => null)
  if (
    result?.code !== 0 ||
    !Array.isArray(result.data?.scopes) ||
    !result.data.scopes.every(
      (row) => row && typeof row.scope_name === 'string' && Number.isInteger(row.grant_status)
    )
  ) {
    throw new Error('permission_check_unavailable')
  }
  return summarizeFeishuScopes(result.data.scopes)
}

export async function applyFeishuScopes(
  api: Client,
  reviewedScopes: readonly string[],
  active: () => boolean
) {
  const { applyScopes } = await readFeishuScopes(api)
  if (
    !applyScopes.length ||
    JSON.stringify(applyScopes) !== JSON.stringify([...reviewedScopes].sort()) ||
    !active()
  ) {
    throw new Error('permission_bundle_changed')
  }
  const result = await api
    .request<{ code?: number }>({
      method: 'POST',
      url: `${endpoint}/apply`,
      timeout: 8_000
    })
    .catch(() => null)
  if (result?.code !== 0) {
    throw new Error('permission_apply_unavailable')
  }
}
