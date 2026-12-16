import { FeishuAuthorizationRequests } from './lark-authorization-requests'
import {
  activeDynamicGroup,
  adoptLegacyGroups,
  compact,
  nextFeishuCleanup
} from './lark-authorization-lifecycle'
import { createHash, randomBytes } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { canActivateFeishuGroup, type FeishuBinding } from './lark-routing'
import {
  loadFeishuAuthorizationState,
  type FeishuAuthorizationState as State
} from './lark-authorization-state'

const requestId = (token: string) => createHash('sha256').update(token).digest('hex')

export class FeishuAuthorizationStore extends FeishuAuthorizationRequests {
  private queue: Promise<unknown> = Promise.resolve()
  private refreshCleanup?: () => void

  private constructor(
    private readonly file: string,
    binding: FeishuBinding,
    state: State
  ) {
    super(binding, state)
  }

  static async open(file: string, binding: FeishuBinding) {
    const { state, migrated } = await loadFeishuAuthorizationState(file, binding)
    const now = Date.now()
    // Adopt once; the next durable write commits the marker together with any group changes.
    const adopted = adoptLegacyGroups(state, binding.allowedGroups, now)
    const store = new FeishuAuthorizationStore(file, binding, adopted)
    const cleaned = compact(adopted, now)
    if (migrated || cleaned !== adopted) {
      await store.save(cleaned)
    }
    return store
  }

  groupAllowed(chatId: string, now = Date.now()) {
    return this.state.enabledGroups.includes(chatId) && activeDynamicGroup(this.state, chatId, now)
  }

  accessSummary() {
    const now = Date.now()
    const active = this.state.enabledGroups.filter((id) => activeDynamicGroup(this.state, id, now))
    const permanentGroups = active.filter((id) => this.state.history[id].permanent)
    return {
      enabledGroups: [
        ...permanentGroups,
        ...active.filter((id) => !this.state.history[id].permanent)
      ],
      permanentGroups,
      grants: this.state.grants.filter(
        (g) => g.expiresAt > now && this.groupAllowed(g.chatId, now)
      ),
      requests: this.state.requests
        .filter((row) => !row.approved && row.expires > now)
        .map(({ token, chatId, userId, expires }) => ({
          id: requestId(token),
          chatId,
          userId,
          expiresAt: expires
        }))
    }
  }

  pendingNameSources() {
    const now = Date.now()
    return this.state.requests
      .filter((row) => !row.approved && row.expires > now)
      .map(({ userId, latestMessage }) => ({ userId, messageId: latestMessage?.messageId }))
  }

  async approveFromOrca(id: string) {
    const row = this.state.requests.find((entry) => requestId(entry.token) === id)
    const owner = this.binding.ownerOpenId
    return !!(row && owner && (await this.approve(owner, row.token, row.chatId, row.cardId, true)))
  }

  revoke(chatId: string, userId: string) {
    return this.serial(async () => {
      await this.save({
        ...this.state,
        grants: this.state.grants.filter((g) => g.chatId !== chatId || g.userId !== userId),
        requests: this.state.requests.filter(
          (r) => !r.approved || r.chatId !== chatId || r.userId !== userId
        )
      })
    })
  }

  disableGroup(chatId: string) {
    return this.serial(async () => {
      if (!this.groupAllowed(chatId)) {
        return
      }
      await this.save({
        ...this.state,
        enabledGroups: this.state.enabledGroups.filter((id) => id !== chatId),
        history: {
          ...this.state.history,
          [chatId]: {
            users: this.state.history[chatId].users,
            lastActivityAt: this.state.history[chatId].lastActivityAt,
            manuallyDisabled: true
          }
        },
        grants: this.state.grants.filter((g) => g.chatId !== chatId),
        requests: this.state.requests.filter((r) => r.chatId !== chatId)
      })
    })
  }

  setGroupPermanent(chatId: string, permanent: boolean) {
    return this.serial(async () => {
      const now = Date.now()
      if (!this.groupAllowed(chatId, now)) {
        return false
      }
      const history = this.state.history[chatId]
      if (Boolean(history.permanent) === permanent) {
        return true
      }
      const next = { ...history }
      if (permanent) {
        next.permanent = true
      } else {
        delete next.permanent
        next.lastActivityAt = now
      }
      await this.save({ ...this.state, history: { ...this.state.history, [chatId]: next } })
      return true
    })
  }

  settle() {
    return this.queue
  }

  enableGroup(operator: string, chatId: string) {
    return this.serial(async () => {
      if (!canActivateFeishuGroup(this.binding, operator) || !/^oc_[a-zA-Z0-9_]+$/.test(chatId)) {
        return false
      }
      const now = Date.now()
      if (!this.groupAllowed(chatId, now)) {
        const state = compact(this.state, now)
        await this.save({
          ...state,
          enabledGroups: [...state.enabledGroups, chatId],
          history: {
            ...state.history,
            [chatId]: { users: state.history[chatId]?.users ?? [], lastActivityAt: now }
          }
        })
        console.info('[feishu] app collaborator enabled group:', chatId)
      }
      return true
    })
  }

  cleanup() {
    return this.serial(async () => {
      const state = compact(this.state, Date.now())
      if (state !== this.state) {
        await this.save(state)
      }
    })
  }

  startCleanup() {
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = (minimumDelay = 0) => {
      clearTimeout(timer)
      const now = Date.now()
      const deadline = nextFeishuCleanup(this.state, now)
      if (Number.isFinite(deadline)) {
        timer = setTimeout(
          () => {
            const rearm = (delay?: number) => {
              if (this.refreshCleanup === arm) {
                arm(delay)
              }
            }
            void this.cleanup().then(
              () => rearm(),
              (error) => {
                console.warn('[feishu] authorization cleanup failed:', error)
                rearm(60_000)
              }
            )
          },
          Math.min(2_147_483_647, Math.max(1, minimumDelay, deadline - now))
        ).unref()
      }
    }
    this.refreshCleanup = arm
    arm()
    return () => {
      clearTimeout(timer)
      if (this.refreshCleanup === arm) {
        this.refreshCleanup = undefined
      }
    }
  }

  recordGroupActivity(chatId: string) {
    const due = () => {
      const history = this.state.history[chatId]
      return (
        this.state.enabledGroups.includes(chatId) &&
        history &&
        !history.manuallyDisabled &&
        Date.now() > history.lastActivityAt
      )
    }
    if (!due()) {
      return Promise.resolve()
    }
    return this.serial(async () => {
      if (!due()) {
        return
      }
      await this.save({
        ...this.state,
        history: {
          ...this.state.history,
          [chatId]: { ...this.state.history[chatId], lastActivityAt: Date.now() }
        }
      })
    })
  }

  allowed(chatId: string, userId: string) {
    return (
      this.groupAllowed(chatId) &&
      this.state.grants.some(
        (grant) =>
          grant.chatId === chatId && grant.userId === userId && grant.expiresAt > Date.now()
      )
    )
  }

  protected serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work)
    this.queue = next.catch(() => {})
    return next
  }

  protected async save(state: State) {
    const temp = `${this.file}.${randomBytes(8).toString('hex')}.tmp`
    try {
      await writeFile(temp, JSON.stringify(state, null, 4), { mode: 0o600 })
      await rename(temp, this.file)
    } finally {
      await rm(temp, { force: true }).catch(() => {})
    }
    this.state = state
    this.refreshCleanup?.()
  }
}
