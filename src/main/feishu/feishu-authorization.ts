import type * as Lark from '@larksuiteoapi/node-sdk'
import type { FeishuBinding } from './feishu-routing'
import { feishuAuthorizationRequest } from './feishu-routing'
import type { FeishuAuthorizationStore } from './feishu-authorization-store'
import { feishuPendingMessage } from './feishu-pending-message'
import { feishuAuthorizationReplay } from './feishu-authorization-replay'

function authorizationCard(
  userId: string,
  ownerId: string,
  token: string,
  days: number,
  botName: string,
  expiresAt?: number
) {
  const approved = expiresAt !== undefined
  const expiry =
    expiresAt === undefined
      ? ''
      : new Date(expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: approved ? '群内授权已批准' : `申请使用 ${botName}` },
      template: approved ? 'green' : 'blue'
    },
    body: {
      elements: [
        {
          tag: 'markdown',
          content: `<at id=${userId}></at> ${approved ? '已获准在当前群 @机器人。授权前最后一条提及消息将自动处理，无需重发。' : '尚未获得当前群的使用权限。'}`
        },
        {
          tag: 'markdown',
          content: `<at id=${ownerId}></at> ${approved ? `已批准本次申请，授权至 ${expiry}（北京时间）。` : `请批准本次申请；申请卡片 24 小时内有效，批准后授权有效 ${days} 天，仅对当前群生效。`}`
        },
        {
          tag: 'button',
          text: { tag: 'plain_text', content: approved ? '已授权' : 'Owner 批准授权' },
          type: 'primary_filled',
          width: 'fill',
          disabled: approved,
          behaviors: [{ type: 'callback', value: { action: 'feishu_group_approve', token } }]
        }
      ]
    }
  }
}

export function feishuAuthorization(
  api: Lark.Client,
  binding: FeishuBinding,
  store: FeishuAuthorizationStore,
  onApproved: () => void = () => {},
  botName: () => string = () => 'Orca 机器人'
) {
  const handlers = {
    async request(event: unknown) {
      const request = feishuAuthorizationRequest(binding, event, () => true)
      const latestMessage = feishuPendingMessage(binding, event)
      if (!request || !latestMessage) {
        return
      }
      await store.request(
        request.chatId,
        request.userId,
        async (token) => {
          const response = await api.im.v1.message.create({
            params: { receive_id_type: 'chat_id' },
            data: {
              receive_id: request.chatId,
              msg_type: 'interactive',
              content: JSON.stringify(
                authorizationCard(
                  request.userId,
                  binding.ownerOpenId!,
                  token,
                  binding.authorizationExpiryDays,
                  botName()
                )
              ),
              uuid: token.slice(0, 40)
            }
          })
          if (response.code !== 0 || !response.data?.message_id) {
            throw new Error(`authorization card API code ${response.code ?? 'unknown'}`)
          }
          console.info(
            '[feishu] authorization card sent:',
            request.chatId,
            response.data.message_id
          )
          return response.data.message_id
        },
        latestMessage
      )
    },
    async callback(event: Lark.RawCardActionEvent) {
      const value = event.action?.value
      if (
        !value ||
        typeof value !== 'object' ||
        !('action' in value) ||
        value.action !== 'feishu_group_approve' ||
        !('token' in value) ||
        typeof value.token !== 'string' ||
        event.action?.tag !== 'button'
      ) {
        return { toast: { type: 'error', content: '无效的授权操作' } }
      }
      const row = await store.approve(
        event.operator?.open_id ?? '',
        value.token,
        event.context?.open_chat_id ?? '',
        event.context?.open_message_id ?? ''
      )
      if (!row) {
        return { toast: { type: 'error', content: '仅 owner 可批准有效的当前群申请' } }
      }
      console.info('[feishu] group authorization approved:', row.chatId, row.userId)
      if (row.replayPending) {
        onApproved()
      }
      return {
        toast: { type: 'success', content: '已授权，将自动处理授权前最后一条提及消息' },
        card: {
          type: 'raw',
          data: authorizationCard(
            row.userId,
            binding.ownerOpenId!,
            row.token,
            binding.authorizationExpiryDays,
            botName(),
            row.grantExpiresAt
          )
        }
      }
    }
  }
  return {
    ...handlers,
    replay: feishuAuthorizationReplay(api, binding, store),
    async callback(event: Lark.RawCardActionEvent) {
      try {
        return await handlers.callback(event)
      } catch (error) {
        console.warn('[feishu] authorization persistence failed:', error)
        return { toast: { type: 'error', content: '授权保存失败，请重试' } }
      }
    }
  }
}
