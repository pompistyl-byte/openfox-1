import { isVersionNewerThan } from './versionTracking'

/**
 * Extract all `## X.Y.Z` sections strictly newer than `current` (and up to `latest`).
 * Returns an empty string if no matching version headers are found.
 */
export function extractChangelogRange(markdown: string, current: string, latest: string): string {
  const sections = markdown.split(/^(?=##\s+\d+\.\d+\.\d+)/m)
  const kept: string[] = []
  for (const section of sections) {
    const match = section.match(/^##\s+(\d+\.\d+\.\d+)/)
    if (!match) continue
    const version = match[1]!
    if (isVersionNewerThan(version, current) && !isVersionNewerThan(version, latest)) {
      kept.push(section.trim())
    }
  }
  return kept.join('\n\n')
}

async function fetchRawChangelog(ref: string, filename: string): Promise<string | null> {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/JamesDAdams/openfox/${ref}/${filename}`)
    return res.ok ? await res.text() : null
  } catch {
    return null
  }
}

/** Fetch the release notes between `current` and `latest` directly from GitHub. */
export async function fetchPendingChangelog(current: string, latest: string, locale: string): Promise<string | null> {
  const cleanCurrent = current.replace(/-dev$/, '')
  const cleanLatest = latest.replace(/-dev$/, '')
  const preferredFile = locale === 'fr' ? 'CHANGELOG-FR.md' : 'CHANGELOG.md'
  const raw =
    (await fetchRawChangelog(`v${cleanLatest}`, preferredFile)) ??
    (await fetchRawChangelog(`v${cleanLatest}`, 'CHANGELOG.md')) ??
    (await fetchRawChangelog('master', preferredFile)) ??
    (await fetchRawChangelog('master', 'CHANGELOG.md'))
  if (!raw) return null
  const trimmed = extractChangelogRange(raw, cleanCurrent, cleanLatest)
  return trimmed || null
}
