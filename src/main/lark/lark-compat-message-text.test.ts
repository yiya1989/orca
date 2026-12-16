import { describe, expect, it } from 'vitest'
import { feishuMessageText } from './lark-compat-message-text'

describe('Feishu rich-text extraction', () => {
  const bot = [{ key: '@_user_1', id: { open_id: 'ou_bot' } }]

  it('preserves paragraphs, title, links and other mentions without duplicating v2 text', () => {
    const content = {
      title: '测试',
      content: [
        [
          { tag: 'at', user_id: 'ou_bot' },
          { tag: 'text', text: '第一行' }
        ],
        [
          { tag: 'a', text: '文档', href: 'https://example.com' },
          { tag: 'at', user_id: 'ou_other', user_name: '同事' }
        ],
        [{ tag: 'code_block', text: 'echo hello' }]
      ],
      content_v2: [[{ tag: 'md', text: '重复正文' }]]
    }
    const expected = '测试\n第一行\n文档 (https://example.com)@同事\necho hello'
    expect(feishuMessageText('post', JSON.stringify(content), bot)).toBe(expected)
    expect(feishuMessageText('post', JSON.stringify({ zh_cn: content }), bot)).toBe(expected)
    expect(feishuMessageText('post', JSON.stringify({ en_us: content }), bot)).toBe(expected)
  })

  it('handles markdown-only posts and rejects malformed or unsupported input', () => {
    expect(
      feishuMessageText(
        'post',
        JSON.stringify({
          content_v2: [[{ tag: 'md', text: '<at user_id="ou_bot"></at>收到' }]]
        }),
        bot
      )
    ).toBe('收到')
    for (const raw of ['null', '{', '{"content":null}', '{"content":[null]}', '{"zh_cn":null}']) {
      expect(feishuMessageText('post', raw, bot)).toBeNull()
    }
    expect(feishuMessageText('image', '{"text":"ignored"}', bot)).toBeNull()
  })
})
