import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { writeEncryptedCredential } from '../credentials/integration-credential-file'
import type { FeishuConfigEntry } from './lark-config'
import type { FeishuBinding } from './lark-routing'

export function feishuConnectionCredentials(file: string, entries: () => FeishuConfigEntry[]) {
  async function saveCredential(
    entry: FeishuConfigEntry,
    secret: string,
    publish: (entry: FeishuConfigEntry, binding: FeishuBinding) => Promise<void>
  ) {
    const { feishuCredentialPath, loadFeishuBinding } = await import('./lark-config')
    const ref = randomUUID()
    const path = feishuCredentialPath(file, ref)
    const next = { ...entry, credential_ref: ref }
    delete next.app_secret
    delete next.appSecret
    delete next.credentials
    try {
      await writeEncryptedCredential('Feishu', path, secret)
      const binding = await loadFeishuBinding(JSON.stringify(next), file)
      if (binding.appSecret !== secret) {
        throw new Error('credential_readback_failed')
      }
      await publish(next, binding)
    } catch (error) {
      await rm(path, { force: true }).catch(() => {})
      throw error
    }
    await removeCredential(entry.credential_ref)
  }

  async function removeCredential(ref?: string) {
    if (!ref || entries().some((entry) => entry.credential_ref === ref)) {
      return
    }
    const { feishuCredentialPath } = await import('./lark-config')
    await rm(feishuCredentialPath(file, ref), { force: true }).catch(() => {
      console.warn('[feishu] could not remove unused credential file')
    })
  }

  return { saveCredential, removeCredential }
}
