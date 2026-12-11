import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFeishuNameCache } from './lark-name-cache'

afterEach(() => vi.useRealTimers())

describe('Feishu access group names', () => {
  it('deduplicates IDs and refreshes a renamed group without blocking access', async () => {
    vi.useFakeTimers()
    const lookup = vi.fn().mockResolvedValueOnce('发布群').mockResolvedValueOnce('发布与值班')
    const cache = createFeishuNameCache()
    const snapshot = () => cache.snapshot(['oc_a', 'oc_a'], lookup)
    expect(snapshot()).toEqual({})
    expect(snapshot()).toEqual({})
    await vi.advanceTimersByTimeAsync(0)
    expect(snapshot()).toEqual({ oc_a: '发布群' })
    expect(lookup).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(snapshot()).toEqual({ oc_a: '发布群' })
    await vi.advanceTimersByTimeAsync(0)
    expect(snapshot()).toEqual({ oc_a: '发布与值班' })
  })

  it('leaves unauthorized groups as IDs and retries after the failure cache expires', async () => {
    vi.useFakeTimers()
    const lookup = vi.fn().mockRejectedValueOnce(new Error('forbidden')).mockResolvedValue('新群')
    const cache = createFeishuNameCache()
    const snapshot = () => cache.snapshot(['oc_a'], lookup)
    snapshot()
    await vi.advanceTimersByTimeAsync(0)
    expect(snapshot()).toEqual({})
    expect(lookup).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    snapshot()
    await vi.advanceTimersByTimeAsync(0)
    expect(snapshot()).toEqual({ oc_a: '新群' })
    expect(cache.snapshot([], lookup)).toEqual({})
  })
})
