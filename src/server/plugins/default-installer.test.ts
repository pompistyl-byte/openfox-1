import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDefaultPlugins, startDefaultPluginInstalls } from './default-installer.js'
import { defaultPlugins, readPluginCatalog, type PluginCatalogEntry } from './catalog.js'
import { parsePluginDefaultInstallEnabled } from '../../shared/plugin-default-settings.js'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const EXPECTED_DEFAULTS = [
  'openfox-github-copilot',
  'openfox-headroom',
  'openfox-quota',
  'openfox-model-pricing',
  'openfox-rtk',
  'openfox-codebase-memory',
  'openfox-pareto-line',
  'openfox-multirepo-plugin',
  'openfox-relay',
  'openfox-open-artifacts',
]

function entry(name: string, defaultInstalled: boolean): PluginCatalogEntry {
  return {
    name,
    displayName: name,
    description: '',
    githubUrl: `https://github.com/JamesDAdams/${name}`,
    defaultInstalled,
  }
}

describe('plugins-registry.json catalog', () => {
  it('only spells out defaultInstalled when it is true', async () => {
    const catalog = await readPluginCatalog()
    expect(catalog.length).toBeGreaterThan(0)
    for (const item of catalog) {
      if ('defaultInstalled' in item) expect(item.defaultInstalled).toBe(true)
    }
  })

  it('marks exactly the expected plugins as defaultInstalled', async () => {
    const names = (await defaultPlugins()).map((item) => item.name).sort()
    expect(names).toEqual([...EXPECTED_DEFAULTS].sort())
  })
})

describe('installDefaultPlugins', () => {
  let pluginsDir: string

  beforeEach(async () => {
    pluginsDir = await mkdtemp(join(tmpdir(), 'openfox-defaults-'))
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await rm(pluginsDir, { recursive: true, force: true })
  })

  function deps() {
    const state = { applied: [] as string[], disabled: [] as string[], installed: [] as string[] }
    return {
      state,
      call: (extra: Partial<Parameters<typeof installDefaultPlugins>[0]> = {}) =>
        installDefaultPlugins({
          pluginsDir,
          logger,
          installedPackageNames: () => state.installed,
          installFromGithub: vi.fn(async (url: string) => {
            state.installed.push(url.split('/').pop() ?? url)
          }),
          readApplied: () => state.applied,
          writeApplied: (names) => {
            state.applied = names
          },
          readDisabled: () => state.disabled,
          catalog: async () => [entry('openfox-quota', true), entry('openfox-telegram', false)],
          ...extra,
        }),
    }
  }

  it('installs only the defaultInstalled entries and records them', async () => {
    const { state, call } = deps()
    const installFromGithub = vi.fn(async () => {})
    const result = await call({ installFromGithub })

    expect(installFromGithub).toHaveBeenCalledWith('https://github.com/JamesDAdams/openfox-quota')
    expect(installFromGithub).toHaveBeenCalledTimes(1)
    expect(result.installed).toEqual(['openfox-quota'])
    expect(state.applied).toEqual(['openfox-quota'])
  })

  it('skips a plugin that is already installed without touching the disk', async () => {
    const { state, call } = deps()
    state.installed = ['openfox-quota']
    const installFromGithub = vi.fn(async () => {})
    const result = await call({ installFromGithub })

    expect(installFromGithub).not.toHaveBeenCalled()
    expect(result.skipped).toEqual(['openfox-quota'])
    expect(state.applied).toEqual(['openfox-quota'])
  })

  it('skips a plugin already present on disk under its repo directory', async () => {
    const { state, call } = deps()
    const dir = join(pluginsDir, 'openfox-quota')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'openfox-quota', version: '1.0.0', openfox: { apiVersion: 2, entry: 'index.js' } }),
    )
    const installFromGithub = vi.fn(async () => {})
    const result = await call({ installFromGithub })

    expect(installFromGithub).not.toHaveBeenCalled()
    expect(result.skipped).toEqual(['openfox-quota'])
    expect(state.applied).toEqual(['openfox-quota'])
  })

  it('retries a left-over directory that holds no loadable plugin', async () => {
    const { state, call } = deps()
    await mkdir(join(pluginsDir, 'openfox-quota'), { recursive: true })
    const installFromGithub = vi.fn(async () => {})
    const result = await call({ installFromGithub })

    expect(installFromGithub).toHaveBeenCalledTimes(1)
    expect(result.installed).toEqual(['openfox-quota'])
    expect(state.applied).toEqual(['openfox-quota'])
  })

  it('does not reinstall a plugin the user explicitly disabled', async () => {
    const { state, call } = deps()
    state.disabled = ['openfox-quota']
    const installFromGithub = vi.fn(async () => {})
    const result = await call({ installFromGithub })

    expect(installFromGithub).not.toHaveBeenCalled()
    expect(result.skipped).toEqual(['openfox-quota'])
    expect(state.applied).toEqual(['openfox-quota'])
  })

  it('is idempotent across runs', async () => {
    const { state, call } = deps()
    const installFromGithub = vi.fn(async () => {})
    await call({ installFromGithub })
    await call({ installFromGithub })

    expect(installFromGithub).toHaveBeenCalledTimes(1)
    expect(state.applied).toEqual(['openfox-quota'])
  })

  it('does not record a failed install so the next run retries it', async () => {
    const { state, call } = deps()
    const failing = vi.fn(async () => {
      throw new Error('network down')
    })
    const first = await call({ installFromGithub: failing })
    expect(first.failed).toEqual(['openfox-quota'])
    expect(state.applied).toEqual([])

    const retry = vi.fn(async () => {})
    const second = await call({ installFromGithub: retry })
    expect(retry).toHaveBeenCalledTimes(1)
    expect(second.installed).toEqual(['openfox-quota'])
    expect(state.applied).toEqual(['openfox-quota'])
  })

  it('does nothing outside production mode', async () => {
    const installFromGithub = vi.fn(async () => {})
    const result = await startDefaultPluginInstalls({
      configDirectory: pluginsDir,
      mode: 'test',
      logger,
      installedPackageNames: () => [],
      installFromGithub,
    })
    expect(installFromGithub).not.toHaveBeenCalled()
    expect(result).toEqual({ installed: [], skipped: [], failed: [] })
  })

  it('does nothing when the user turned the default installs off', async () => {
    const installFromGithub = vi.fn(async () => {})
    const result = await startDefaultPluginInstalls({
      configDirectory: pluginsDir,
      mode: 'production',
      logger,
      installedPackageNames: () => [],
      installFromGithub,
      isEnabled: () => false,
    })
    expect(installFromGithub).not.toHaveBeenCalled()
    expect(result).toEqual({ installed: [], skipped: [], failed: [] })
  })

  it('parses the opt-out switch, defaulting to enabled', () => {
    expect(parsePluginDefaultInstallEnabled(null)).toBe(true)
    expect(parsePluginDefaultInstallEnabled('{}')).toBe(true)
    expect(parsePluginDefaultInstallEnabled(JSON.stringify({ pluginDefaultInstallEnabled: false }))).toBe(false)
    expect(parsePluginDefaultInstallEnabled('not json')).toBe(true)
  })
})
