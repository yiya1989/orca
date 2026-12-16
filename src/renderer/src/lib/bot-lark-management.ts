import { useEffect, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { BotFeishuInput } from '../../../shared/connector-bot-lark-management-contract'
import type { Bot } from '../../../shared/bot-types'
import { botHostTarget, botRefKey } from './bot-hosts'
import { installWindowVisibilityInterval } from './window-activity/window-visibility-interval'
import {
  decodeBotFeishuResponse,
  feishuHostUnavailable,
  type BotFeishuViewResult
} from './bot-lark-management-response'

const changes = new EventTarget()

async function callBotFeishu(
  bot: Pick<Bot, 'hostId'>,
  input: BotFeishuInput
): Promise<BotFeishuViewResult> {
  try {
    const response = await callRuntimeRpc<unknown>(
      botHostTarget(bot.hostId),
      'bots.feishu.configure',
      input,
      ['rotateSecret', 'previewPermissions', 'checkPermissions', 'applyPermissions'].includes(
        input.action
      )
        ? { responseTimeoutMs: 45_000 }
        : undefined
    )
    return decodeBotFeishuResponse(response)
  } catch {
    return feishuHostUnavailable
  }
}

export async function configureBotFeishu(
  bot: Bot,
  input: BotFeishuInput
): Promise<BotFeishuViewResult> {
  const result = await callBotFeishu(bot, input)
  if (
    result.ok &&
    !['read', 'checkPermissions', 'previewPermissions', 'applyPermissions'].includes(input.action)
  ) {
    changes.dispatchEvent(new Event(botRefKey(bot)))
  }
  return result
}

export function useBotFeishu(bot: Bot | null): BotFeishuViewResult | null {
  const [view, setView] = useState<{ key: string; result: BotFeishuViewResult } | null>(null)
  const hostId = bot?.hostId
  const botId = bot?.id
  useEffect(() => {
    if (!hostId || !botId) {
      return
    }
    const key = botRefKey({ id: botId, hostId })
    let stopped = false
    let request = 0
    const refresh = () => {
      request += 1
      const current = request
      void callBotFeishu({ hostId }, { botId, action: 'read' }).then((result) => {
        if (!stopped && current === request) {
          setView({ key, result })
        }
      })
    }
    changes.addEventListener(key, refresh)
    const stopRefresh = installWindowVisibilityInterval({ run: refresh, intervalMs: 10_000 })
    return () => {
      stopped = true
      changes.removeEventListener(key, refresh)
      stopRefresh()
    }
  }, [hostId, botId])
  return bot && view?.key === botRefKey(bot) ? view.result : null
}
