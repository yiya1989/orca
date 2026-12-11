import { randomBytes } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import type { FeishuBinding } from './feishu-routing'
import type { FeishuPendingMessage } from './feishu-pending-message'
import {
  DAY_MS,
  REQUEST_TTL_MS,
  loadFeishuAuthorizationState,
  type FeishuAuthorizationState as State,
  type FeishuAuthorizationRequest as Request
} from './feishu-authorization-state'

export class FeishuAuthorizationStore {
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(
    private readonly file: string,
    private readonly binding: FeishuBinding,
    private state: State
  ) {}

  static async open(file: string, binding: FeishuBinding) {
    const { state, migrated } = await loadFeishuAuthorizationState(file, binding)
    const store = new FeishuAuthorizationStore(file, binding, state)
    if (migrated) {
      await store.save(state)
    }
    return store
  }

  groupAllowed(chatId: string) {
    return this.binding.allowedGroups.includes(chatId) || this.state.enabledGroups.includes(chatId)
  }

  enableGroup(operator: string, chatId: string) {
    return this.serial(async () => {
      if (
        !this.binding.ownerOpenId ||
        operator !== this.binding.ownerOpenId ||
        !/^oc_[a-zA-Z0-9_]+$/.test(chatId)
      ) {
        return false
      }
      if (!this.groupAllowed(chatId)) {
        await this.save({ ...this.state, enabledGroups: [...this.state.enabledGroups, chatId] })
        console.info('[feishu] owner enabled group:', chatId)
      }
      return true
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

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work)
    this.queue = next.catch(() => {})
    return next
  }

  private async save(state: State) {
    const temp = `${this.file}.${randomBytes(8).toString('hex')}.tmp`
    try {
      await writeFile(temp, JSON.stringify(state, null, 4), { mode: 0o600 })
      await rename(temp, this.file)
    } finally {
      await rm(temp, { force: true }).catch(() => {})
    }
    this.state = state
  }

  request(
    chatId: string,
    userId: string,
    send: (token: string) => Promise<string>,
    latestMessage?: FeishuPendingMessage
  ) {
    return this.serial(async () => {
      if (
        !this.binding.ownerOpenId ||
        !/^oc_[a-zA-Z0-9_]+$/.test(chatId) ||
        !/^ou_[a-zA-Z0-9_]+$/.test(userId) ||
        userId === this.binding.ownerOpenId ||
        this.allowed(chatId, userId) ||
        (this.groupAllowed(chatId) && this.binding.allowedUsers.includes(userId))
      ) {
        return
      }
      const requests = this.state.requests.filter(
        (row) =>
          row.expires > Date.now() ||
          (row.approved && row.replayPending && this.allowed(row.chatId, row.userId))
      )
      const pending = requests.find(
        (row) => !row.approved && row.chatId === chatId && row.userId === userId
      )
      if (pending) {
        if (
          latestMessage &&
          (!pending.latestMessage ||
            (latestMessage.messageId !== pending.latestMessage.messageId &&
              latestMessage.createdAt >= pending.latestMessage.createdAt))
        ) {
          await this.save({
            ...this.state,
            requests: requests.map((row) => (row === pending ? { ...row, latestMessage } : row))
          })
        }
        return
      }
      if (requests.length >= 500) {
        throw new Error('authorization request limit reached')
      }
      const token = randomBytes(24).toString('hex')
      const cardId = await send(token)
      if (!/^om_[a-zA-Z0-9_]+$/.test(cardId)) {
        throw new Error('invalid authorization card message id')
      }
      const row: Request = {
        token,
        chatId,
        userId,
        cardId,
        expires: Date.now() + REQUEST_TTL_MS,
        approved: false,
        ...(latestMessage ? { latestMessage } : {})
      }
      await this.save({ ...this.state, requests: [...requests, row] })
    })
  }

  approve(operator: string, token: string, chatId: string, cardId: string) {
    return this.serial(async (): Promise<Request | null> => {
      if (!this.binding.ownerOpenId || operator !== this.binding.ownerOpenId) {
        return null
      }
      const row = this.state.requests.find(
        (request) =>
          request.token === token &&
          request.chatId === chatId &&
          request.cardId === cardId &&
          request.expires > Date.now()
      )
      if (!row) {
        return null
      }
      if (row.approved) {
        return this.allowed(chatId, row.userId) && (row.grantExpiresAt ?? 0) > Date.now()
          ? row
          : null
      }
      const approvedAt = Date.now()
      const expiresAt = approvedAt + this.binding.authorizationExpiryDays * DAY_MS
      const approved = {
        ...row,
        approved: true,
        grantExpiresAt: expiresAt,
        replayPending: true,
        replayCompleted: false
      }
      await this.save({
        ...this.state,
        enabledGroups: this.groupAllowed(chatId)
          ? this.state.enabledGroups
          : [...this.state.enabledGroups, chatId],
        grants: [
          ...this.state.grants.filter(
            (grant) => grant.chatId !== row.chatId || grant.userId !== row.userId
          ),
          { chatId: row.chatId, userId: row.userId, approvedAt, expiresAt }
        ],
        requests: this.state.requests.map((request) => (request === row ? approved : request))
      })
      return approved
    })
  }

  pendingReplays() {
    return this.state.requests.flatMap((row) => {
      const grant = this.state.grants.find(
        (grant) => grant.chatId === row.chatId && grant.userId === row.userId
      )
      return row.approved && row.replayPending && this.allowed(row.chatId, row.userId) && grant
        ? [{ ...row, approvedAt: grant.approvedAt }]
        : []
    })
  }

  recoverReplay(token: string, latestMessage: FeishuPendingMessage) {
    return this.serial(async () => {
      const row = this.state.requests.find(
        (row) => row.token === token && row.approved && row.replayPending && !row.latestMessage
      )
      if (row) {
        await this.save({
          ...this.state,
          requests: this.state.requests.map((request) =>
            request === row ? { ...row, latestMessage } : request
          )
        })
      }
    })
  }

  finishReplay(token: string, messageId?: string) {
    return this.serial(async () => {
      const row = this.state.requests.find(
        (row) =>
          row.token === token &&
          row.approved &&
          row.replayPending &&
          row.latestMessage?.messageId === messageId
      )
      if (row) {
        await this.save({
          ...this.state,
          requests: this.state.requests.map((request) =>
            request === row
              ? { ...row, replayPending: false, replayCompleted: true, latestMessage: undefined }
              : request
          )
        })
      }
    })
  }
}
