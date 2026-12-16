import type { Bot } from '../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { useTranslate } from '@/i18n/use-translate'
import { BotConnectorSection } from '../bot-connector-people'
import { BotHowToAsk } from '../BotHowToAsk'
import { BotWhoCanAskSummary } from '../settings-view/BotWhoCanAskSummary'

export function LarkCardHelp({ bot, text, host }: { bot: Bot; text: string; host: string }) {
  const t = useTranslate()
  return (
    <>
      <BotConnectorSection title={t('bots.connector.howToAsk', 'How to ask')}>
        <div className="mb-3 space-y-1.5 text-xs leading-5 text-muted-foreground">
          <p>
            <BotHowToAsk text={text} />
          </p>
          <p>
            {bot.hostId === LOCAL_EXECUTION_HOST_ID
              ? t('bots.lark.connection.listensLocal', 'Listens while {{host}} is awake.', { host })
              : t('bots.lark.connection.listensServer', 'Listens while {{host}} is running.', {
                  host
                })}
          </p>
        </div>
      </BotConnectorSection>
      <BotWhoCanAskSummary bot={bot} />
    </>
  )
}
