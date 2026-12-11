import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ConnectorHostOptions } from '../connector-cloud/connector-host-install'

export function installFeishuHost({
  runtime,
  store,
  userDataPath,
  isFenced
}: Pick<ConnectorHostOptions, 'runtime' | 'store' | 'userDataPath' | 'isFenced'>): () => void {
  let stopped = false
  const hosts: { repliesFilled: () => void; stop: () => void }[] = []
  const aggregate = { repliesFilled: () => hosts.forEach((host) => host.repliesFilled()) }
  const stopHosts = () => {
    for (const host of hosts.splice(0)) {
      host.stop()
    }
    if (runtime.feishuHost === aggregate) {
      runtime.feishuHost = null
    }
  }
  const file = join(userDataPath, 'feishu-bot.json')
  void readFile(file, 'utf8')
    .then(async (raw) => {
      const { loadFeishuBindings } = await import('./feishu-config')
      const bindings = await loadFeishuBindings(raw, file).catch((error: Error) => {
        console.warn('[feishu] invalid configuration:', error.message)
        return null
      })
      if (!bindings?.length || stopped || isFenced()) {
        return
      }
      const { startFeishuHost } = await import('./feishu-host')
      const { FeishuAuthorizationStore } = await import('./feishu-authorization-store')
      const { feishuAuthorizationFile } = await import('./feishu-authorization-state')
      const authorizations = await Promise.all(
        bindings.map(async (binding) =>
          FeishuAuthorizationStore.open(
            await feishuAuthorizationFile(userDataPath, binding),
            binding
          )
        )
      )
      if (stopped || isFenced()) {
        return
      }
      for (const [index, binding] of bindings.entries()) {
        const host = startFeishuHost(
          runtime,
          () => store.getBots(),
          binding,
          isFenced,
          authorizations[index]
        )
        if (host) {
          hosts.push(host)
        }
      }
      if (hosts.length) {
        runtime.feishuHost = aggregate
      }
    })
    .catch((error: NodeJS.ErrnoException) => {
      stopHosts()
      if (error.code !== 'ENOENT') {
        console.warn(
          '[feishu] could not load connector:',
          file,
          error.code ?? 'initialization failed'
        )
      }
    })
  return () => {
    stopped = true
    stopHosts()
  }
}
