import type { FeishuConnection } from '../../../../../shared/connector-bot-lark-management-contract'
import { larkEndpoints } from '../../../../../shared/connector-bot-lark-contract'

export function LarkChatLink({
  domain,
  target,
  id,
  name
}: {
  domain: FeishuConnection['domain']
  target: 'openId' | 'openChatId' | 'appId'
  id: string
  name?: string
}) {
  const path = target === 'appId' ? '/client/bot/open' : '/client/chat/open'
  const url = new URL(path, larkEndpoints(domain).appLinkBaseUrl)
  url.searchParams.set(target, id)
  return (
    <a
      href={url.href}
      target="_blank"
      rel="noopener noreferrer"
      title={name ? id : undefined}
      className="box-decoration-clone rounded bg-muted px-1 py-0.5 text-theme-accent no-underline hover:bg-theme-accent/16 focus-visible:bg-theme-accent/16"
    >
      {name ?? id}
    </a>
  )
}
