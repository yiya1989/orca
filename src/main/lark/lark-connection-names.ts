import type { Client } from '@larksuiteoapi/node-sdk'
import {
  readFeishuCollaboratorName,
  readFeishuGrantUserName,
  readFeishuGroupName,
  readFeishuRequestUserName,
  type FeishuGrantNameSource,
  type FeishuRequestNameSource
} from './lark-display-names'
import { createFeishuNameCache } from './lark-name-cache'

export function feishuConnectionNames(api: Client) {
  const groupNames = createFeishuNameCache()
  const grantUserNames = createFeishuNameCache()
  const requestUserNames = createFeishuNameCache()
  const allowedUserNames = createFeishuNameCache()
  return {
    allowedUserNames: (ids: readonly string[], chatIds: readonly string[]) =>
      allowedUserNames.snapshot(ids, (id) => readFeishuCollaboratorName(api, id, chatIds)),
    groupNames: (chatIds: readonly string[]) =>
      groupNames.snapshot(chatIds, (id) => readFeishuGroupName(api, id)),
    grantUserNames: (grants: readonly FeishuGrantNameSource[]) => {
      const byUser = new Map<string, FeishuGrantNameSource[]>()
      for (const grant of grants) {
        const relatedGrants = byUser.get(grant.userId)
        if (relatedGrants) {
          relatedGrants.push(grant)
        } else {
          byUser.set(grant.userId, [grant])
        }
      }
      return grantUserNames.snapshot([...byUser.keys()], (userId) =>
        readFeishuGrantUserName(api, userId, byUser.get(userId) ?? [])
      )
    },
    requestUserNames: (requests: readonly FeishuRequestNameSource[]) => {
      const byUser = new Map<string, string[]>()
      for (const { userId, messageId } of requests) {
        if (!byUser.has(userId)) {
          byUser.set(userId, [])
        }
        if (messageId) {
          byUser.get(userId)?.push(messageId)
        }
      }
      return requestUserNames.snapshot([...byUser.keys()], (userId) =>
        readFeishuRequestUserName(api, userId, byUser.get(userId) ?? [])
      )
    },
    stopNames: () => {
      groupNames.stop()
      grantUserNames.stop()
      requestUserNames.stop()
      allowedUserNames.stop()
    }
  }
}
