import type { Delivery } from '../external-conversations/external-conversation-types'

/** Resolve the title inside reopen as well as first admission: a stored link may name a deleted chat. */
export async function feishuAdmitOrReopen(
  sent: Delivery | null,
  reopen: () => Promise<Delivery>
): Promise<Delivery> {
  return !sent || (sent.outcome === 'refused' && sent.reason === 'chat_gone') ? reopen() : sent
}
