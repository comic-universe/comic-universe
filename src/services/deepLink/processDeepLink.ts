import { parsePluginInstallLink } from './pluginInstall'
import type { DeepLinkProcessResult } from './types'

/** Links only ask for things; anything that changes the app waits for the user to confirm. */
export const processDeepLinkUrl = (raw: string): DeepLinkProcessResult | null => {
  const link = parsePluginInstallLink(raw)
  return link ? { kind: 'plugin-install', ...link } : null
}
