import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface PluginCatalogEntry {
  name: string
  displayName: string
  description: string
  githubUrl: string
  author?: string
  icon?: string
  logo?: string
  defaultInstalled?: boolean
}

function catalogPath(): string {
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  const candidate = resolve(moduleDir, '../plugins-registry.json')
  if (existsSync(candidate)) return candidate
  return resolve(moduleDir, '../../../plugins-registry.json')
}

export async function readPluginCatalog(): Promise<PluginCatalogEntry[]> {
  const data = JSON.parse(await readFile(catalogPath(), 'utf8')) as unknown
  return Array.isArray(data) ? (data as PluginCatalogEntry[]) : []
}

export async function defaultPlugins(): Promise<PluginCatalogEntry[]> {
  const catalog = await readPluginCatalog()
  return catalog.filter((entry) => entry.defaultInstalled === true)
}
