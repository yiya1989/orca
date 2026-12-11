// Compare before atomically replacing configuration; resolve native secrets only from their sealed store.
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { defaultLarkCredentialStorePath, LarkCredentialStore } from './lark-credential-store'
import { loadFeishuBindings, parseFeishuConfig, type FeishuConfigEntry } from './lark-config'

export function feishuConfigFile(file: string, active: () => boolean) {
  let configText: string | null = null
  const readRaw = () =>
    readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
  async function read() {
    const raw = await readRaw()
    const { bots } = parseFeishuConfig(raw ?? '{"bots":[]}')
    const apps = bots.some((entry) => entry.native)
      ? await new LarkCredentialStore(defaultLarkCredentialStorePath(dirname(file))).listApps()
      : []
    const kept = bots.filter(
      (entry) =>
        !entry.native ||
        apps.some(
          (app) =>
            app.appId === entry.app_id &&
            app.botId === entry.botId &&
            app.ownerOpenId &&
            app.ownerConfirmed !== false
        )
    )
    const bindings = await loadFeishuBindings(JSON.stringify({ bots: kept }), file)
    return { raw, bots: kept, bindings }
  }
  async function persist(entries: FeishuConfigEntry[]) {
    const body = `${JSON.stringify({ bots: entries }, null, 4)}\n`
    await loadFeishuBindings(body, file)
    if ((await readRaw()) !== configText) {
      throw new Error('config_changed_on_disk')
    }
    if (!active()) {
      throw new Error('host_unavailable')
    }
    const temp = `${file}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, body, { flag: 'wx', mode: 0o600 })
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true }).catch(() => {})
    }
    configText = body
  }
  return {
    read,
    persist,
    accept: (raw: string | null) => {
      configText = raw
    },
    matches: (raw: string | null) => raw === configText
  }
}
