import { GROUP_IDLE_MS, type FeishuAuthorizationState as State } from './lark-authorization-state'

export function nextFeishuCleanup(state: State, now: number): number {
  if (compact(state, now) !== state) {
    return now
  }
  let next = Infinity
  const consider = (at: number) => {
    if (at > now && at < next) {
      next = at
    }
  }
  for (const id of state.enabledGroups) {
    const history = state.history[id]
    if (history && !history.permanent) {
      consider(history.lastActivityAt + GROUP_IDLE_MS)
    }
  }
  for (const row of state.grants) {
    consider(row.expiresAt)
  }
  for (const row of state.requests) {
    consider(row.expires)
  }
  return next
}

export function activeDynamicGroup(state: State, chatId: string, now: number) {
  const history = state.history[chatId]
  return Boolean(
    history &&
    !history.manuallyDisabled &&
    (history.permanent ||
      history.lastActivityAt + GROUP_IDLE_MS > now ||
      state.grants.some((grant) => grant.chatId === chatId && grant.expiresAt > now) ||
      state.requests.some((row) => row.chatId === chatId && !row.approved && row.expires > now))
  )
}

export function compact(state: State, now: number): State {
  const enabledGroups = state.enabledGroups.filter((id) => activeDynamicGroup(state, id, now))
  const grants = state.grants.filter((grant) => grant.expiresAt > now)
  const liveGrants = new Set(grants.map(({ chatId, userId }) => `${chatId}:${userId}`))
  const requests = state.requests.filter(
    (row) =>
      row.expires > now ||
      (row.approved && row.replayPending && liveGrants.has(`${row.chatId}:${row.userId}`))
  )
  if (
    enabledGroups.length === state.enabledGroups.length &&
    grants.length === state.grants.length &&
    requests.length === state.requests.length
  ) {
    return state
  }
  return { ...state, enabledGroups, grants, requests }
}

export function adoptLegacyGroups(state: State, ids: readonly string[], now: number): State {
  if (!ids.length || state.legacyGroupsAdopted) {
    return state
  }
  const history = { ...state.history }
  for (const id of ids) {
    history[id] = { users: history[id]?.users ?? [], lastActivityAt: now, permanent: true }
  }
  return {
    ...state,
    legacyGroupsAdopted: true,
    enabledGroups: [...new Set([...state.enabledGroups, ...ids])],
    history
  }
}
