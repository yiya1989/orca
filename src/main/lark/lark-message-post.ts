import { createHash } from 'node:crypto'
import type { Client } from '@larksuiteoapi/node-sdk'
import { capAnswer } from '../connector-cloud/connector-snapshot'
import type { ConnectionHealth } from './lark-sdk-client'
import type { feishuLocation } from './lark-routing'

export function feishuMessagePost(
  api: Client,
  account: string,
  health: ConnectionHealth,
  destination: (id: string) => ReturnType<typeof feishuLocation>,
  canPost: () => boolean
) {
  return async (externalId: string, key: string, text: string, original?: string) => {
    const route = destination(externalId)
    if (!route || !canPost()) {
      return false
    }
    const [, chat, root] = route
    const data = {
      msg_type: 'text',
      content: JSON.stringify({ text: capAnswer(text, 24 * 1024) }),
      uuid: createHash('sha256').update(`${account}:${key}`).digest('hex').slice(0, 40)
    }
    const response =
      original || root
        ? await api.im.v1.message.reply({
            path: { message_id: original || root },
            data: { ...data, reply_in_thread: Boolean(root) }
          })
        : await api.im.v1.message.create({
            params: { receive_id_type: 'chat_id' },
            data: { ...data, receive_id: chat }
          })
    if (response.code !== 0) {
      throw new Error(`Feishu API code ${response.code ?? 'unknown'}`)
    }
    health.lastSentAt = Date.now()
    return true
  }
}
