import { afterEach, describe, expect, it, vi } from 'vitest'
import { feishuEventConnection } from './lark-sdk-client'
import { feishuBinding } from './lark-routing'

const sdk = vi.hoisted(() => ({
  request: vi.fn(),
  close: vi.fn(),
  ready: () => {}
}))

vi.mock('@larksuiteoapi/node-sdk', () => ({
  Domain: { Feishu: 'feishu' },
  Client: class {
    request = sdk.request
  }
}))

vi.mock('./lark-ws-client', () => ({
  LarkWsClient: class {
    close = sdk.close
    constructor(options: { onReady: () => void }) {
      sdk.ready = options.onReady
    }
  }
}))

describe('Feishu bot display name', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('refreshes a renamed bot in place and preserves the last name on invalid responses', async () => {
    vi.useFakeTimers()
    const binding = feishuBinding.parse({
      botId: 'orca-bot',
      appId: 'cli_test',
      appSecret: 'test-only',
      ownerOpenId: 'ou_owner',
      allowedUsers: ['ou_owner'],
      botOpenId: 'ou_bot'
    })
    const identity = (app_name: string, open_id = 'ou_bot') => ({
      code: 0,
      bot: { app_name, open_id }
    })
    sdk.request.mockResolvedValue(identity('Original name'))
    const connector = feishuEventConnection(binding)
    try {
      sdk.ready()
      await connector.refreshIdentity()
      expect(sdk.request).toHaveBeenCalledTimes(1)
      expect(connector.health.name).toBe('Original name')

      await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
      expect(sdk.request).toHaveBeenCalledTimes(1)
      sdk.request.mockResolvedValue(identity('Renamed bot'))
      await connector.refreshIdentity()
      expect(connector.health.name).toBe('Renamed bot')
      expect(connector.health.status).toBe('connected')
      expect(sdk.close).not.toHaveBeenCalled()

      sdk.request.mockRejectedValueOnce(new Error('network error'))
      await expect(connector.refreshIdentity()).rejects.toThrow('bot_identity_unavailable')
      sdk.request.mockResolvedValueOnce(identity('Different bot', 'ou_other'))
      await expect(connector.refreshIdentity()).rejects.toThrow('bot_identity_mismatch')
      expect(connector.health.name).toBe('Renamed bot')
    } finally {
      connector.stop()
    }
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(sdk.request).toHaveBeenCalledTimes(4)
  })
})
