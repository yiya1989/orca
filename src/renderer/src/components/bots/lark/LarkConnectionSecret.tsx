import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { BotConnectorSection } from '../bot-connector-people'

export function LarkConnectionSecret({
  value,
  busy,
  onChange,
  onCollapse,
  onCancel,
  onSubmit
}: {
  value: string
  busy: boolean
  onChange: (value: string) => void
  onCollapse: () => void
  onCancel: () => void
  onSubmit: (value: string) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <BotConnectorSection
      title={t('bots.feishu.rotateSecret', 'Update app secret')}
      action={
        <Button size="xs" variant="ghost" disabled={busy} onClick={onCollapse}>
          <X className="size-3" />
          {t('bots.feishu.perm.collapse', 'Collapse')}
        </Button>
      }
    >
      <form
        className="grid gap-2 text-xs"
        onSubmit={async (event) => {
          event.preventDefault()
          await onSubmit(value.trim())
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            event.stopPropagation()
            onCancel()
          }
        }}
      >
        <label className="grid gap-1.5">
          {t('bots.feishu.appSecret', 'App Secret')}
          <Input
            name="appSecret"
            type="password"
            autoComplete="new-password"
            required
            maxLength={512}
            disabled={busy}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
        <p className="text-muted-foreground">
          {t(
            'bots.feishu.secretDraftHint',
            'Collapse keeps this input; Cancel clears it. Nothing is saved until you update.'
          )}
        </p>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" type="button" disabled={busy} onClick={onCancel}>
            {t('bots.feishu.cancel', 'Cancel')}
          </Button>
          <Button size="sm" type="submit" disabled={busy || !value.trim()}>
            {busy
              ? t('bots.feishu.connecting', 'Connecting…')
              : t('bots.feishu.rotateSecret', 'Update app secret')}
          </Button>
        </div>
      </form>
    </BotConnectorSection>
  )
}
