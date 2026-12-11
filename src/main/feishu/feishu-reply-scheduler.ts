// 作用：合并回复唤醒，失败时退避重试，空闲或退出时停止计时。
// 核心功能：串行排空与有界退避；伪代码：收到信号 → 排空 → 有未完成任务则退避，否则停止。
const RETRY_MS = 30_000
const MAX_RETRY_MS = 5 * 60_000

export function feishuReplyScheduler(drain: () => Promise<boolean>, active: () => boolean) {
  let stopped = false
  let draining = false
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let retryDelay = RETRY_MS
  const running = () => !stopped && active()
  const stopRetry = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const scheduleRetry = () => {
    if (timer || !running()) {
      return
    }
    timer = setTimeout(() => {
      timer = undefined
      wake()
    }, retryDelay)
    timer.unref()
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS)
  }
  const wake = () => {
    dirty = true
    if (draining || !running()) {
      return
    }
    draining = true
    let retryNeeded = false
    void (async () => {
      while (dirty && running()) {
        dirty = false
        retryNeeded = await drain()
      }
    })()
      .catch(() => {
        retryNeeded = true
        console.warn('[feishu] could not read replies; will retry')
      })
      .finally(() => {
        draining = false
        if (dirty && running()) {
          wake()
        } else if (retryNeeded) {
          scheduleRetry()
        } else {
          stopRetry()
          retryDelay = RETRY_MS
        }
      })
  }
  return {
    wake,
    stop() {
      stopped = true
      stopRetry()
    }
  }
}
