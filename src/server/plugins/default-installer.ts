import { join } from 'node:path'
import { getSetting, setSetting } from '../db/settings.js'
import { parsePluginDefaultInstallEnabled } from '../../shared/plugin-default-settings.js'
import type { HookLogger } from './hooks.js'
import { defaultPlugins, type PluginCatalogEntry } from './catalog.js'
import { parseGithubUrl } from './install.js'
import { readPluginManifest } from './loader.js'

export const DEFAULTS_APPLIED_KEY = 'plugin.defaultsApplied'
const DISABLED_KEY = 'plugin.disabled'

export interface DefaultPluginInstallResult {
  installed: string[]
  skipped: string[]
  failed: string[]
}

export interface DefaultPluginInstallDeps {
  pluginsDir: string
  logger: HookLogger
  installedPackageNames: () => string[]
  installFromGithub: (githubUrl: string) => Promise<unknown>
  readApplied: () => string[]
  writeApplied: (names: string[]) => void
  readDisabled: () => string[]
  catalog?: () => Promise<PluginCatalogEntry[]>
  /** True when the directory holds a loadable OpenFox plugin (manifest readable). */
  hasPluginOnDisk?: (path: string) => Promise<boolean>
}

function readJsonList(key: string): string[] {
  const raw = getSetting(key)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []
  } catch {
    return []
  }
}

async function directoryHasPlugin(path: string): Promise<boolean> {
  return (await readPluginManifest(path)) !== undefined
}

function repoDirName(githubUrl: string): string | undefined {
  try {
    return parseGithubUrl(githubUrl).repo
  } catch {
    return undefined
  }
}

/**
 * Install the plugins flagged `defaultInstalled` in plugins-registry.json.
 * Additive only: a plugin that is already installed (or explicitly disabled by
 * the user) is never touched, and each plugin is processed once — a failure is
 * not recorded, so the next startup retries it.
 */
export async function installDefaultPlugins(deps: DefaultPluginInstallDeps): Promise<DefaultPluginInstallResult> {
  const result: DefaultPluginInstallResult = { installed: [], skipped: [], failed: [] }
  const applied = new Set(deps.readApplied())
  const disabled = new Set(deps.readDisabled())
  const installedPackages = new Set(deps.installedPackageNames())
  const hasPluginOnDisk = deps.hasPluginOnDisk ?? directoryHasPlugin
  const entries = await (deps.catalog ?? defaultPlugins)()

  for (const entry of entries) {
    if (entry.defaultInstalled !== true) continue
    if (applied.has(entry.name)) continue
    if (disabled.has(entry.name)) {
      result.skipped.push(entry.name)
      applied.add(entry.name)
      continue
    }
    const repo = repoDirName(entry.githubUrl)
    if (installedPackages.has(entry.name) || (repo && (await hasPluginOnDisk(join(deps.pluginsDir, repo))))) {
      result.skipped.push(entry.name)
      applied.add(entry.name)
      continue
    }
    try {
      await deps.installFromGithub(entry.githubUrl)
      applied.add(entry.name)
      result.installed.push(entry.name)
      deps.logger.info('Installed default plugin', { pluginId: entry.name })
    } catch (error) {
      result.failed.push(entry.name)
      deps.logger.warn('Failed to install default plugin', {
        pluginId: entry.name,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (applied.size > 0) deps.writeApplied([...applied])
  return result
}

export interface DefaultPluginsStartupOptions {
  configDirectory: string
  mode: 'production' | 'development' | 'test'
  logger: HookLogger
  installedPackageNames: () => string[]
  installFromGithub: (githubUrl: string) => Promise<unknown>
  isEnabled?: () => boolean
}

const EMPTY_RESULT: DefaultPluginInstallResult = { installed: [], skipped: [], failed: [] }

export function startDefaultPluginInstalls(options: DefaultPluginsStartupOptions): Promise<DefaultPluginInstallResult> {
  if (options.mode !== 'production') return Promise.resolve(EMPTY_RESULT)
  const enabled = options.isEnabled ?? (() => parsePluginDefaultInstallEnabled(getSetting('notification_settings')))
  if (!enabled()) return Promise.resolve(EMPTY_RESULT)
  return installDefaultPlugins({
    pluginsDir: join(options.configDirectory, 'plugins'),
    logger: options.logger,
    installedPackageNames: options.installedPackageNames,
    installFromGithub: options.installFromGithub,
    readApplied: () => readJsonList(DEFAULTS_APPLIED_KEY),
    writeApplied: (names) => setSetting(DEFAULTS_APPLIED_KEY, JSON.stringify(names)),
    readDisabled: () => readJsonList(DISABLED_KEY),
  })
}
