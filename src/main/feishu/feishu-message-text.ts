import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

const element = lazyZodSchema(() =>
  z.object({
    tag: z.string(),
    text: z.string().optional(),
    href: z.string().optional(),
    user_id: z.string().optional(),
    user_name: z.string().optional()
  })
)
const post = lazyZodSchema(() =>
  z.object({
    title: z.string().optional(),
    content: z.array(z.array(element)).optional(),
    content_v2: z.array(z.array(element)).optional()
  })
)
type BotMention = { key: string; id: { open_id?: string } }

function postText(body: z.infer<typeof post>, mentions: readonly BotMention[]) {
  const rows = body.content ?? body.content_v2 ?? []
  const lines = rows.map((row) =>
    row
      .map((node) => {
        switch (node.tag) {
          case 'at':
            return mentions.some(
              ({ key, id }) => node.user_id === key || node.user_id === id.open_id
            )
              ? ''
              : `@${node.user_name || node.user_id || ''}`
          case 'a':
            return node.href ? `${node.text || node.href} (${node.href})` : node.text || ''
          case 'text':
          case 'md':
          case 'code_block':
            return node.text || ''
          case 'hr':
            return '\n'
          default:
            return ''
        }
      })
      .join('')
  )
  return [body.title ?? '', ...lines].filter(Boolean).join('\n')
}

export function feishuMessageText(
  messageType: string,
  raw: string,
  mentions: readonly BotMention[]
): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (messageType === 'text') {
    const body = z.object({ text: z.string() }).safeParse(parsed)
    return body.success ? body.data.text : null
  }
  if (messageType !== 'post') {
    return null
  }
  const direct = post.safeParse(parsed)
  let body = direct.success && (direct.data.content || direct.data.content_v2) ? direct.data : null
  if (!body) {
    const locales = z.record(z.string(), z.unknown()).safeParse(parsed)
    if (!locales.success) {
      return null
    }
    for (const locale of ['zh_cn', 'en_us', 'ja_jp', ...Object.keys(locales.data)]) {
      const candidate = post.safeParse(locales.data[locale])
      if (candidate.success && (candidate.data.content || candidate.data.content_v2)) {
        body = candidate.data
        break
      }
    }
  }
  if (!body) {
    return null
  }
  return postText(body, mentions).replace(
    /<at\s+user_id=["']([^"']+)["'][^>]*>.*?<\/at>/g,
    (tag, id: string) => (mentions.some((mention) => mention.id.open_id === id) ? '' : tag)
  )
}
