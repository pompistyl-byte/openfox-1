import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const mockRealSpawnSync = vi.hoisted(() => ({
  current: undefined as unknown as typeof spawnSync,
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  mockRealSpawnSync.current = actual.spawnSync
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) }
})

function respond(command: string, args: string[]) {
  return {
    error: undefined,
    status: 0,
    stdout: '',
    stderr: '',
    ...(command === 'id' && args[0] === '-un' ? { stdout: 'testuser\n' } : {}),
    ...(command === 'id' && args[0] === '-Gn' ? { stdout: 'testuser staff\n' } : {}),
    ...(command === 'getent' ? { stdout: 'staff:x:20:testuser\n' } : {}),
  }
}

describe('permissions', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = join(tmpdir(), `openfox-perm-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    await mkdir(testDir, { recursive: true })
    vi.mocked(spawnSync).mockImplementation(((command: string, args: string[]) => respond(command, args)) as never)
  })

  afterEach(async () => {
    vi.mocked(spawnSync).mockImplementation(mockRealSpawnSync.current as never)
    await rm(testDir, { recursive: true, force: true })
  })

  it('reports the directory group and sudo availability', async () => {
    const mod = await import('./permissions.js')
    const result = await mod.checkPermissions(testDir)

    expect(result.success).toBe(true)
    expect(result.groupName).toBe('staff')
    expect(result.sudoAvailable).toBe(true)
    expect(spawnSync).toHaveBeenCalledWith('id', ['-un'], expect.anything())
    expect(spawnSync).toHaveBeenCalledWith('id', ['-Gn', 'testuser'], expect.anything())
    expect(spawnSync).toHaveBeenCalledWith('sudo', ['-n', 'true'], expect.anything())
  })

  it('extends group write permission with an argument array', async () => {
    const mod = await import('./permissions.js')
    const result = await mod.fixPermissions(testDir, 'group')

    expect(result.success).toBe(true)
    expect(spawnSync).toHaveBeenCalledWith('sudo', ['chmod', 'g+w', '--', testDir], expect.anything())
  })

  it('joins the group without a shell', async () => {
    const mod = await import('./permissions.js')
    const result = await mod.fixPermissions(testDir, 'join_group')

    expect(result.success).toBe(true)
    expect(spawnSync).toHaveBeenCalledWith('sudo', ['usermod', '-aG', 'staff', 'testuser'], expect.anything())
  })

  it('hands ownership over with chown -R --', async () => {
    const mod = await import('./permissions.js')
    const result = await mod.fixPermissions(testDir, 'ownership')

    expect(result.success).toBe(true)
    expect(spawnSync).toHaveBeenCalledWith('sudo', ['chown', '-R', '--', 'testuser', testDir], expect.anything())
  })

  it('tolerates a group name with characters the old shell guard rejected', async () => {
    vi.mocked(spawnSync).mockImplementation(((command: string, args: string[]) => ({
      ...respond(command, args),
      ...(command === 'getent' ? { stdout: 'my group:x:20:testuser\n' } : {}),
    })) as never)
    const mod = await import('./permissions.js')
    const result = await mod.checkPermissions(testDir)

    expect(result.success).toBe(true)
    expect(result.groupName).toBe('my group')
  })
})
