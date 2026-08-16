/**
 * dsh-md-preview — Host half (rc.5-compatible).
 *
 * Answers one logical RPC endpoint over its own HTTP route:
 *
 *   POST /mdp/read   (client-request envelope, same shape as /api)
 *   payload: { path: string, root?: string }
 *   result:  { ok: true, value: { path, content } }
 *         |  { ok: false, error: { code: 'internal', message } }
 *
 * rc.5 note: the shared `/api` channel accepts exactly ONE interceptor,
 * and the api-gateway owns it — a second `connection.rpc.intercept('/api')`
 * throws "already has an interceptor". This plugin therefore registers a
 * dedicated exact route on the webServer instead, guarded by a loopback
 * trust fence, and reads files with node:fs directly (extension whitelist
 * plus size cap).
 */

import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

/** Text-file extensions accepted by the preview endpoint. */
export const TEXT_EXTS = [
  'md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'py', 'js', 'jsx', 'ts',
  'tsx', 'css', 'html', 'htm', 'csv', 'log', 'ini', 'toml', 'xml', 'svg',
  'sh', 'ps1', 'bat',
] as const

/** Maximum preview size in characters (about 400k). */
export const MAX_PREVIEW_CHARS = 400_000

/** Services this plugin needs before activating. */
export const inject = ['webServer']

/** Structural webServer face (route registration only). */
interface WebServerLike {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

/** Structural Host context face. */
interface HostCtx {
  get(name: string): unknown
  effect(fn: () => unknown, label?: string): unknown
}

interface RpcErrorBody { code: string; message: string; details: Record<string, unknown> }
type RpcResult = { ok: true; value: { path: string; content: string } }
  | { ok: false; error: RpcErrorBody }

/** Loopback trust fence: the preview route only answers loopback callers. */
function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (typeof hostHeader !== 'string' || hostHeader === '') return false
  const host = hostHeader.split(':')[0].toLowerCase()
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
}

/** Collect the request body as UTF-8 text. */
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

function respond(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

/**
 * Read one text file within the size cap. Absolute paths are used as-is;
 * relative paths are tried against every candidate base in order.
 * @returns null when the file does not exist under any base.
 */
async function readFileAt(path: string, bases: readonly string[]): Promise<{ path: string; content: string; tried: string[] } | null> {
  const candidates = candidatesFor(path, bases)
  const seen = new Set<string>()
  const tried: string[] = []
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue
    seen.add(candidate)
    tried.push(candidate)
    try {
      const info = await stat(candidate)
      if (!info.isFile()) continue
      if (info.size > MAX_PREVIEW_CHARS * 4) return null
      const content = await readFile(candidate, 'utf8')
      if (content.length > MAX_PREVIEW_CHARS) return null
      return { path: candidate, content, tried }
    } catch {
      /* try next candidate */
    }
  }
  return { path: '', content: '', tried }
}


/** Case-insensitive containment test (both slash directions normalised). */
function underAnyBase(target: string, bases: readonly string[]): boolean {
  const norm = target.replace(/\\/g, '/').toLowerCase()
  for (const base of bases) {
    if (!base) continue
    const b = base.replace(/\\/g, '/').replace(/[\/]+$/, '').toLowerCase()
    if (norm === b || norm.startsWith(b + '/')) return true
  }
  return false
}
/** Resolve candidate absolute paths for one reference under the given bases. */
function candidatesFor(path: string, bases: readonly string[]): string[] {
  if (isAbsolute(path)) {
    return underAnyBase(path, bases) ? [path] : []
  }
  const out: string[] = []
  for (const base of bases) {
    if (base) out.push(resolve(base, path))
  }
  out.push(resolve(process.cwd(), path))
  return out
}

/**
 * Probe which references resolve to an existing regular file under the bases.
 * @param paths - raw references as written in the message.
 * @param bases - preview bases (client root, policy root, workspace roots).
 * @returns The references that exist (as written, deduplicated, in order).
 */
async function probeExisting(paths: readonly string[], bases: readonly string[]): Promise<string[]> {
  const out: string[] = []
  const seen = new Set<string>()
  for (const path of paths) {
    if (seen.has(path)) continue
    seen.add(path)
    for (const candidate of candidatesFor(path, bases)) {
      try {
        const info = await stat(candidate)
        if (info.isFile()) {
          out.push(path)
          break
        }
      } catch { /* try next candidate */ }
    }
  }
  return out
}

/**
 * Cordis plugin entry: mount the /mdp/read route on the web server.
 * @param ctx - Host plugin context (webServer injected).
 */
export function apply(ctx: HostCtx): void {
  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer === undefined) return
  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/mdp/read',
    handler: async (req, res) => {
      if (!isLoopbackHost(req.headers?.host)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { 'content-type': 'text/plain' })
        res.end('method not allowed')
        return
      }
      let envelope: unknown
      try {
        envelope = JSON.parse(await readBody(req))
      } catch {
        respond(res, 400, { type: 'server-response', rpcId: 'invalid-request', result: { ok: false, error: { code: 'bad-request', message: 'body is not JSON', details: {} } } })
        return
      }
      const msg = envelope as { type?: unknown; rpcId?: unknown; method?: unknown; payload?: unknown } | null
            if (msg == null || typeof msg !== 'object' || msg.type !== 'client-request' || typeof msg.rpcId !== 'string' || (msg.method !== 'read' && msg.method !== 'mdp/read' && msg.method !== 'probe')) {
        respond(res, 400, { type: 'server-response', rpcId: typeof msg?.rpcId === 'string' ? msg.rpcId : 'invalid-request', result: { ok: false, error: { code: 'bad-request', message: 'invalid client-request message', details: {} } } })
        return
      }
      const raw = (msg.payload as { path?: unknown; root?: unknown } | undefined)?.path
      const path = typeof raw === 'string' ? raw.trim() : ''
      if (path === '') {
        respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: false, error: { code: 'internal', message: '空路径', details: {} } } })
        return
      }
      const extMatch = path.match(/\.([A-Za-z0-9]+)$/)
      const ext = extMatch ? extMatch[1].toLowerCase() : ''
      if (!TEXT_EXTS.includes(ext as (typeof TEXT_EXTS)[number])) {
        respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: false, error: { code: 'internal', message: `不支持预览的格式：.${ext || '?'}`, details: {} } } })
        return
      }
      // Out-of-workspace guard: absolute paths must live under a preview base
      // (client root, sandbox policy root, or a registered workspace root).
      const bases: string[] = [];
      const root = (msg.payload as { root?: unknown } | undefined)?.root;
      if (typeof root === 'string' && root !== '') bases.push(root);
      try {
        const policy = ctx.get('sandboxPolicy') as { workspaceRoot?: string } | undefined;
        if (policy?.workspaceRoot) bases.push(policy.workspaceRoot);
      } catch { /* ignore */ }
      try {
        const registry = ctx.get('workspaceRegistry') as { list?: () => unknown } | undefined;
        const all = registry?.list?.() as Array<{ path?: string; cwd?: string }> | undefined;
        if (Array.isArray(all)) {
          for (const w of all) {
            const wp = w.path || w.cwd;
            if (wp) bases.push(wp);
          }
        }
      } catch { /* ignore */ }
      if (isAbsolute(path) && !underAnyBase(path, bases)) {
        respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: false, error: { code: 'internal', message: `路径不在可预览的工作区内：${path}`, details: {} } } });
        return;
      }
      // Probe mode: batch existence check for chip filtering (no content read).
      if (msg.method === 'probe') {
        const rawPaths = (msg.payload as { paths?: unknown } | undefined)?.paths
        const paths = Array.isArray(rawPaths)
          ? rawPaths.filter((x): x is string => typeof x === 'string').slice(0, 50)
          : []
        const existing = await probeExisting(paths, bases)
        respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: true, value: { existing } } })
        return
      }
      const result: RpcResult = await (async () => {
        const hit = await readFileAt(path, bases)
        if (hit === null || hit.content === '') {
          const tried = hit?.tried ?? []
          const detail = tried.length > 0 ? `；尝试过：${tried.join('；')}` : ''
          return { ok: false as const, error: { code: 'internal' as const, message: `文件不存在或不是常规文件：${path}` + detail, details: {} } }
        }
        if (hit.content.length > MAX_PREVIEW_CHARS) {
          return { ok: false as const, error: { code: 'internal' as const, message: '文件过大（超过 40 万字），拒绝预览', details: {} } }
        }
        return { ok: true as const, value: { path: hit.path, content: hit.content } }
      })()
      respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result })
    },
  }), 'dsh-md-preview: /mdp/read route')
}
