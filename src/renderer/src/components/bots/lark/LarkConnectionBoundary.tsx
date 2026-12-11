import type { ReactNode } from 'react'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'

export function LarkConnectionBoundary({
  appId,
  area,
  children
}: {
  appId: string
  area: 'card' | 'access'
  children: ReactNode
}) {
  return (
    <RecoverableRenderErrorBoundary
      boundaryId={`bot-feishu-${area}`}
      surface="page"
      fallback={() => <p className="px-2 py-1 text-sm text-muted-foreground">{appId}</p>}
    >
      {children}
    </RecoverableRenderErrorBoundary>
  )
}
