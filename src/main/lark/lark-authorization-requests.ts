import { randomBytes } from 'node:crypto'
import { canActivateFeishuGroup, type FeishuBinding } from './lark-routing'
import type { FeishuPendingMessage } from './lark-pending-message'
import {
  DAY_MS,
  REQUEST_TTL_MS,
  type FeishuAuthorizationState as State,
  type FeishuAuthorizationRequest as Request
} from './lark-authorization-state'
import { compact } from './lark-authorization-lifecycle'

export abstract class FeishuAuthorizationRequests {
  protected constructor(
    protected readonly binding: FeishuBinding,
    protected state: State
  ) {}
  protected abstract serial<T>(work: () => Promise<T>): Promise<T>
  protected abstract save(state: State): Promise<void>
  abstract allowed(chatId: string, userId: string): boolean
  abstract groupAllowed(chatId: string): boolean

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
        canActivateFeishuGroup(this.binding, userId) ||
        this.allowed(chatId, userId) ||
        (this.groupAllowed(chatId) && this.binding.allowedUsers.includes(userId))
      ) {
        return
      }
      // Group activation gates use, not applications. A new approval can reopen any group.
      const state = compact(this.state, Date.now())
      const requests = state.requests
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
            ...state,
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
      await this.save({ ...state, requests: [...requests, row] })
    })
  }

  approve(operator: string, token: string, chatId: string, cardId: string, pendingOnly = false) {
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
        return !pendingOnly &&
          this.allowed(chatId, row.userId) &&
          (row.grantExpiresAt ?? 0) > Date.now()
          ? row
          : null
      }
      const approvedAt = Date.now()
      const state = compact(this.state, approvedAt)
      const expiresAt = approvedAt + this.binding.authorizationExpiryDays * DAY_MS
      const approved = {
        ...row,
        approved: true,
        grantExpiresAt: expiresAt,
        replayPending: true,
        replayCompleted: false
      }
      await this.save({
        ...state,
        enabledGroups: state.enabledGroups.includes(chatId)
          ? state.enabledGroups
          : [...state.enabledGroups, chatId],
        history: {
          ...state.history,
          [chatId]: {
            ...(state.history[chatId]?.permanent ? { permanent: true as const } : {}),
            users: [...new Set([...(state.history[chatId]?.users ?? []), row.userId])],
            lastActivityAt: approvedAt
          }
        },
        grants: [
          ...state.grants.filter(
            (grant) => grant.chatId !== row.chatId || grant.userId !== row.userId
          ),
          { chatId: row.chatId, userId: row.userId, approvedAt, expiresAt }
        ],
        requests: state.requests.map((request) => (request === row ? approved : request))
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
