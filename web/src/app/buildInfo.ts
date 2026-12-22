export type BuildInfo = {
  debug: boolean
  profile: string
  dataDir: string
}

type Internals = { invoke: (cmd: string) => Promise<unknown> }

let cached: Promise<BuildInfo | null> | null = null

export function getBuildInfo(): Promise<BuildInfo | null> {
  if (cached) return cached

  const internals = (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__
  if (!internals) return Promise.resolve(null)

  cached = Promise.resolve(internals.invoke('build_info'))
    .then((raw) => {
      const info = (raw ?? {}) as Partial<BuildInfo>
      return {
        debug: Boolean(info.debug),
        profile: typeof info.profile === 'string' ? info.profile : 'unknown',
        dataDir: typeof info.dataDir === 'string' ? info.dataDir : '',
      }
    })
    .catch(() => null)

  return cached
}

export async function isDebugBuild(): Promise<boolean> {
  if (import.meta.env.DEV) return true
  const info = await getBuildInfo()
  return info?.debug === true
}
