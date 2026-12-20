import { parsePluginInstallDeepLink } from './pluginInstall'
import type { DeepLinkProcessResult } from './types'

/** Links only ask for things; anything that changes the app waits for the user to confirm. */
export const processDeepLinkUrl = (raw: string): DeepLinkProcessResult | null => {
  const address = parsePluginInstallDeepLink(raw)
  return address ? { kind: 'plugin-install', address } : null
}
