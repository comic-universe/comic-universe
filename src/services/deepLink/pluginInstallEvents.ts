type PluginInstalledListener = (endpoint: string) => void

const listeners = new Set<PluginInstalledListener>()
// A cold start can process the install link before anything that shows it has mounted.
let pendingEndpoint: string | null = null

export const notifyPluginInstalled = (endpoint: string) => {
  if (listeners.size === 0) {
    pendingEndpoint = endpoint
    return
  }
  listeners.forEach((listener) => listener(endpoint))
}

export const onPluginInstalled = (listener: PluginInstalledListener) => {
  listeners.add(listener)
  if (pendingEndpoint) {
    const endpoint = pendingEndpoint
    pendingEndpoint = null
    listener(endpoint)
  }
  return () => {
    listeners.delete(listener)
  }
}
