import { ChevronRight, Users } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { openBotSettings } from '../bot-settings-open'
import { BotConnectorSection } from '../bot-connector-people'
import { useBotWhoCanAskValue } from './use-bot-access-values'

export function BotWhoCanAskSummary({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const value = useBotWhoCanAskValue(bot)
  return (
    <>
      <BotConnectorSection title={t('bots.settingsView.whoCanAsk', 'Who can ask')}>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 rounded-md text-left text-xs leading-5 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={() => openBotSettings(bot.id, 'who-can-ask')}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Users className="size-3.5" />
            </span>
            <span className="wrap-anywhere">{value}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            {t('bots.feishu.accessDetails', 'View details')}
            <ChevronRight className="size-3.5" />
          </span>
        </button>
      </BotConnectorSection>
      <p className="mx-3 mt-1.5 text-xs text-muted-foreground">
        {t(
          'bots.feishu.accessDetailsHint',
          'Manage people, groups and authorizations in the details page.'
        )}
      </p>
    </>
  )
}
