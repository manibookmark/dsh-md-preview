/**
 * dsh-md-preview — Host half.
 *
 * A Cordis plugin that answers one logical RPC endpoint over the DSH
 * connection transport:
 *
 *   GET endpoint `mdp/read` on the shared `/api` channel
 *   payload: { path: string, root?: string }
 *   result:  { ok: true, value: { path, content } }
 *         |  { ok: false, error: { code: 'internal', message } }
 *
 * The client half computes the workspace root and sends either an absolute
 * path or a root-relative path; the handler tries several resolution bases in
 * order so relative references still work when the client could not resolve a
 * workspace.
 */

/** Text-file extensions accepted by the preview endpoint. */
export const TEXT_EXTS = [
  'md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'py', 'js', 'jsx', 'ts',
  'tsx', 'css', 'html', 'htm', 'csv', 'log', 'ini', 'toml', 'xml', 'svg',
  'sh', 'ps1', 'bat',
] as const

/** Maximum preview size in characters (about 400k). */
export const MAX_PREVIEW_CHARS = 400_000

/** Structural stand-in for the Host connection face (kept local on purpose). */
interface HostConnection {
  rpc: {
    intercept(
      channel: string,
      matches: (endpoint: string) => boolean,
      handler: (endpoint: string, payload: unknown) => Promise<RpcResult<unknown>>,
      options: { authority: 'trusted-host' | 'loopback' },
    ): () => Promise<void>
  }
}

/** Structural stand-in for the RPC result shape. */
type RpcResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string; details?: unknown } }

interface FileSystem {
  resolve(path: string, opts?: { cwd?: string }): Promise<unknown>
  stat(target: unknown): Promise<{ size?: number } | undefined>
  readText(target: unknown): Promise<string>
  processPath?(target: unknown): string
}

function readFile(fs: FileSystem, path: string, cwd?: string): Promise<string | null> {
  return fs.resolve(path, cwd === undefined ? undefined : { cwd })
    .then(async (target) => {
      const info = await fs.stat(target)
      if (info === undefined) return null
      return fs.readText(target)
    })
    .catch(() => null)
}

/** Structural stand-in for the Host context face (services via ctx.get). */
interface HostCtx {
  get(name: string): unknown
  inject(deps: readonly string[], cb: (ctx: HostCtx) => unknown): unknown
}

interface ConnectionCtx extends HostCtx {
  connection: HostConnection
}

/** Cordis plugin entry. */
export function apply(ctx: HostCtx): void {
  // `connection` is a hard dependency; the composition declares it via inject.
  ctx.inject(['connection'], (connectionCtx) => {
    const connection = (connectionCtx as ConnectionCtx).connection
    return connection.rpc.intercept(
        '/api',
        (endpoint) => endpoint === 'mdp/read',
        async (_endpoint, payload) => {
          const raw = (payload as { path?: unknown } | undefined)?.path
          const path = typeof raw === 'string' ? raw.trim() : ''
          if (path === '') return { ok: false as const, error: { code: 'internal', message: '空路径', details: {} } }

          const extMatch = path.match(/\.([A-Za-z0-9]+)$/)
          const ext = extMatch ? extMatch[1].toLowerCase() : ''
          if (!TEXT_EXTS.includes(ext as (typeof TEXT_EXTS)[number])) {
            return { ok: false as const, error: { code: 'internal', message: `不支持预览的格式：.${ext || '?'}`, details: {} } }
          }

          const fs = ctx.get('fs') as FileSystem | undefined
          if (fs === undefined) {
            return { ok: false as const, error: { code: 'internal', message: '文件服务不可用', details: {} } }
          }

          // Candidate resolution bases: client-provided workspace root first,
          // then the provider default, then policy/registry roots.
          const cwds: string[] = []
          const root = (payload as { root?: unknown } | undefined)?.root
          if (typeof root === 'string' && root !== '') cwds.push(root)
          try {
            const policy = ctx.get('sandboxPolicy') as { workspaceRoot?: string } | undefined
            if (policy?.workspaceRoot) cwds.push(policy.workspaceRoot)
          } catch { /* ignore */ }
          try {
            const registry = ctx.get('workspaceRegistry') as { list?: () => Promise<Array<{ path?: string; cwd?: string }>> } | undefined
            const all = registry?.list ? await registry.list() : []
            for (const w of all) {
              const p = w.path || w.cwd
              if (p) cwds.push(p)
            }
          } catch { /* ignore */ }

          const uniq = cwds.filter((v, i, a) => a.indexOf(v) === i)
          const attempts: Array<string | undefined> = [undefined, ...uniq]
          const tried: string[] = []
          for (const cwd of attempts) {
            const label = cwd ?? '(默认基准)'
            const content = await readFile(fs, path, cwd)
            if (content === null) {
              tried.push(`${label}→文件不存在`)
              continue
            }
            if (content.length > MAX_PREVIEW_CHARS) {
              return { ok: false as const, error: { code: 'internal', message: '文件过大（超过 40 万字），拒绝预览', details: {} } }
            }
            return { ok: true as const, value: { path, content } }
          }
          return { ok: false as const, error: { code: 'internal', message: `文件不存在：${path}（尝试过：${tried.join('；')}）`, details: {} } }
        },
        { authority: 'loopback' },
      )
    },
  )
}
