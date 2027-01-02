/**
 * User-facing switch for the plugins-registry `defaultInstalled` pass.
 * Stored in the `notification_settings` setting alongside the plugin update
 * preferences. Defaults to true (install the default plugins on first start).
 */
export const PLUGIN_DEFAULT_INSTALL_ENABLED_KEY = 'pluginDefaultInstallEnabled'

export function parsePluginDefaultInstallEnabled(raw: string | null): boolean {
  if (!raw) return true
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const value = parsed[PLUGIN_DEFAULT_INSTALL_ENABLED_KEY]
    return typeof value === 'boolean' ? value : true
  } catch {
    return true
  }
}
