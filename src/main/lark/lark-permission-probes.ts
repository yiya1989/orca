import type { Client } from '@larksuiteoapi/node-sdk'
import type { FeishuPermissionReport } from '../../shared/lark-permission-report'
import type { Slot } from './lark-connection-view'

type Probe = FeishuPermissionReport['probes'][number]
export async function probeFeishuPermissions(api: Client, slot?: Slot): Promise<Probe[]> {
  const access = slot?.authorization.accessSummary()
  const group = access?.enabledGroups[0] ?? access?.grants[0]?.chatId
  const chatPath = group && `/open-apis/im/v1/chats/${encodeURIComponent(group)}`
  return Promise.all([
    probe<{ name?: string; i18n_names?: { zh_cn?: string } }>(
      api,
      'groupName',
      chatPath,
      undefined,
      (data) => !!(data?.i18n_names?.zh_cn?.trim() || data?.name?.trim())
    ),
    probe(api, 'members', chatPath && `${chatPath}/members`, {
      member_id_type: 'open_id',
      page_size: 1
    })
  ])
}

async function probe<T>(
  api: Client,
  id: Probe['id'],
  url?: string,
  params?: Record<string, string | number | undefined>,
  hasName?: (data?: T) => boolean
): Promise<Probe> {
  if (!url) {
    return { id, status: 'noSample' }
  }
  const result = await api
    .request<{ code?: number; data?: T }>({
      method: 'GET',
      url,
      params,
      timeout: 5_000
    })
    .catch((error: { response?: { data?: { code?: unknown } } }) => {
      const code = error?.response?.data?.code
      return { code: typeof code === 'number' && code !== 0 ? code : undefined, data: undefined }
    })
  const code = result?.code
  if (code === 0) {
    return { id, status: hasName && !hasName(result?.data) ? 'noName' : 'ok', code }
  }
  return {
    id,
    status: code === 41050 || code === 230002 ? 'restricted' : 'failed',
    code
  }
}
