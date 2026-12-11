import { expect, it } from 'vitest'
import { feishuAdmitOrReopen } from './feishu-admission'
import type { Delivery } from '../external-conversations/external-conversation-types'

it('reopens a deleted linked chat through the same named path as a first message', async () => {
  let namedOpens = 0
  const reopen = async (): Promise<Delivery> => {
    namedOpens++
    return { outcome: 'refused', reason: 'bot_not_found' }
  }
  await feishuAdmitOrReopen(null, reopen)
  await feishuAdmitOrReopen({ outcome: 'refused', reason: 'chat_gone' }, reopen)
  expect(namedOpens).toBe(2)
  const paused: Delivery = { outcome: 'refused', reason: 'bot_paused' }
  expect(await feishuAdmitOrReopen(paused, reopen)).toBe(paused)
  expect(namedOpens).toBe(2)
})
