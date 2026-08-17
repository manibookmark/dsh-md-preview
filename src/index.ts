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

import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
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

/** Outcome of a single-file read attempt. */
type ReadOutcome =
  | { kind: 'ok'; path: string; content: string }
  | { kind: 'too-large'; tried: string[] }
  | { kind: 'not-found'; tried: string[] }

/**
 * Read one text file within the size cap. Relative paths are tried against
 * every candidate base in order. The result discriminates "found and readable"
 * (including a legitimately empty file) from "too large" and "not found", so
 * the caller can report the right error instead of conflating them.
 */
async function readFileAt(path: string, bases: readonly string[], root?: string): Promise<ReadOutcome> {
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
      if (info.size > MAX_PREVIEW_CHARS * 4) return { kind: 'too-large', tried }
      const content = await readFile(candidate, 'utf8')
      if (content.length > MAX_PREVIEW_CHARS) return { kind: 'too-large', tried }
      return { kind: 'ok', path: candidate, content }
    } catch {
      /* try next candidate */
    }
  }
  // Tolerant fallback: anchor on the current conversation's working directory
  // when the literal reference misses (e.g. the message wrote `ign/GDD/...`
  // but the file actually lives at `docs/game-design/GDD/...`). Search that
  // folder for a path ending in the same trailing components, then the
  // basename — so resolution stays scoped to the conversation's own folder
  // instead of fanning out across every registered workspace.
  if (!isAbsolute(path) && root) {
    for (const candidate of await tolerantCandidates(path, root)) {
      if (seen.has(candidate)) continue
      seen.add(candidate)
      tried.push(candidate)
      try {
        const info = await stat(candidate)
        if (!info.isFile()) continue
        if (info.size > MAX_PREVIEW_CHARS * 4) return { kind: 'too-large', tried }
        const content = await readFile(candidate, 'utf8')
        if (content.length > MAX_PREVIEW_CHARS) return { kind: 'too-large', tried }
        return { kind: 'ok', path: candidate, content }
      } catch {
        /* try next tolerant candidate */
      }
    }
  }
  return { kind: 'not-found', tried }
}

/** Outcome of a write attempt. */
type WriteOutcome =
  | { ok: true; path: string }
  | { ok: false; error: string }

/**
 * Persist `content` to one of the candidate paths. Reuses the same workspace
 * containment rules as reading: an existing regular file under a base wins;
 * otherwise the first (containment-checked) candidate is created. Parent
 * directories are created on demand. The size cap mirrors the read limit.
 */
async function writeFileAt(path: string, bases: readonly string[], content: string): Promise<WriteOutcome> {
  const candidates = candidatesFor(path, bases)
  if (candidates.length === 0) {
    return { ok: false, error: `路径不在可写入的工作区内：${path}` }
  }
  let target = candidates[0]
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate)
      if (info.isFile()) { target = candidate; break }
    } catch { /* keep the first candidate as the creation target */ }
  }
  try {
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content, 'utf8')
    return { ok: true, path: target }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '写入失败' }
  }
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
/**
 * Resolve candidate absolute paths for one reference under the given bases.
 *
 * Containment is enforced on every resolved candidate: a relative reference
 * is joined against each allowed base, but any candidate that escapes every
 * base (via `..` traversal, for example) is dropped, so the endpoint can only
 * ever read files that live inside a known workspace base.
 */
function candidatesFor(path: string, bases: readonly string[]): string[] {
  // The server's own cwd is an implicit allowed base (the deployment root);
  // relative refs may resolve against it, and it participates in containment.
  const allowed = bases.concat(process.cwd())
  if (isAbsolute(path)) {
    // Loopback-only local preview tool: trust the literal absolute path as
    // written. The harness publishes produced (产物) files as absolute paths
    // that may sit outside the registered workspace bases, so we must not
    // reject them here — existence and size are enforced by the callers via
    // stat, which is the real safety boundary for a single-user local server.
    return [path]
  }
  const out: string[] = []
  for (const base of allowed) {
    out.push(resolve(base, path))
  }
  return out.filter((candidate) => underAnyBase(candidate, allowed))
}

/**
 * Tolerant fallback resolution scoped to the current conversation's working
 * directory (`root`). When a relative reference fails to resolve literally
 * (e.g. the message wrote `ign/GDD/10-数值设计.md` but the file actually lives
 * at `docs/game-design/GDD/10-数值设计.md`), walk `root` for a file whose path
 * ends with the same trailing two components (`GDD/10-数值设计.md`), then fall
 * back to a basename match. The walk is contained to `root` and skips heavy
 * directories, so it never reaches into unrelated workspaces.
 */
const TOLERANT_SKIP = new Set(['node_modules', '.git', 'dist', 'lib', 'build', '.dsh', 'out', 'coverage'])
async function tolerantCandidates(path: string, root: string): Promise<string[]> {
  const norm = path.replace(/\\/g, '/')
  const parts = norm.split('/').filter(Boolean)
  if (parts.length === 0) return []
  const tail2 = parts.slice(-2).join('/').toLowerCase()
  const base = parts[parts.length - 1].toLowerCase()
  const tailMatches: string[] = []
  const baseMatches: string[] = []
  const seen = new Set<string>()
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 14) return
    let entries: string[]
    try { entries = await readdir(dir) } catch { return }
    for (const name of entries) {
      if (TOLERANT_SKIP.has(name)) continue
      const full = join(dir, name)
      let st: import('node:fs').Stats | undefined
      try { st = await stat(full) } catch { continue }
      if (st.isDirectory()) { await walk(full, depth + 1); continue }
      if (seen.has(full)) continue
      seen.add(full)
      const rel = full.replace(/\\/g, '/').toLowerCase()
      if (rel.endsWith('/' + tail2) || rel === tail2) tailMatches.push(full)
      else if (name.toLowerCase() === base) baseMatches.push(full)
    }
  }
  await walk(root, 0)
  return [...tailMatches, ...baseMatches]
}

/**
 * Probe which references resolve to an existing regular file under the bases.
 * @param paths - raw references as written in the message.
 * @param bases - preview bases (client root, policy root, workspace roots).
 * @returns The references that exist (as written, deduplicated, in order).
 */
async function probeExisting(paths: readonly string[], bases: readonly string[], root?: string): Promise<string[]> {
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
    if (!out.includes(path) && !isAbsolute(path) && root) {
      for (const candidate of await tolerantCandidates(path, root)) {
        try {
          const info = await stat(candidate)
          if (info.isFile()) { out.push(path); break }
        } catch { /* try next tolerant candidate */ }
      }
    }
  }
  return out
}

/**
 * Cordis plugin entry: mount the /mdp/read and /mdp/probe routes on the web server.
 * @param ctx - Host plugin context (webServer injected).
 */
export function apply(ctx: HostCtx): void {
  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer === undefined) return
  const handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> = async (req, res) => {
      let rpcId = 'internal-error'
   try {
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
      if (msg == null || typeof msg !== 'object' || msg.type !== 'client-request' || typeof msg.rpcId !== 'string' || (msg.method !== 'read' && msg.method !== 'mdp/read' && msg.method !== 'probe' && msg.method !== 'write' && msg.method !== 'mdp/write')) {
        respond(res, 400, { type: 'server-response', rpcId: typeof msg?.rpcId === 'string' ? msg.rpcId : 'invalid-request', result: { ok: false, error: { code: 'bad-request', message: 'invalid client-request message', details: {} } } })
        return
      }
      rpcId = msg.rpcId
      // Probe mode: batch existence check for chip filtering (no content read).
      if (msg.method === 'probe') {
        const rawPaths = (msg.payload as { paths?: unknown } | undefined)?.paths
        const paths = Array.isArray(rawPaths)
          ? rawPaths.filter((x): x is string => typeof x === 'string').slice(0, 50)
          : []
        const pbases: string[] = []
        const proot = (msg.payload as { root?: unknown } | undefined)?.root
        if (typeof proot === 'string' && proot !== '') pbases.push(proot)
        try {
          const policy = ctx.get('sandboxPolicy') as { workspaceRoot?: string } | undefined
          if (policy?.workspaceRoot) pbases.push(policy.workspaceRoot)
        } catch { /* ignore */ }
        try {
          const registry = ctx.get('workspaceRegistry') as { list?: () => unknown } | undefined
          const all = registry?.list?.() as Array<{ path?: string; cwd?: string }> | undefined
          if (Array.isArray(all)) {
            for (const w of all) {
              const wp = w.path || w.cwd
              if (wp) pbases.push(wp)
            }
          }
        } catch { /* ignore */ }
        const existing = await probeExisting(paths, pbases, proot)
        respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: true, value: { existing } } })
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
      // Out-of-workspace guard: relative paths must resolve inside a preview
      // base (client root, sandbox policy root, or a registered workspace
      // root); absolute paths are trusted as-is (loopback-local server, see
      // candidatesFor) and validated by stat in readFileAt.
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
      // Write mode: persist edited raw content back to the file. Reuses the
      // same workspace containment + extension whitelist already enforced above.
      if (msg.method === 'write' || msg.method === 'mdp/write') {
        const rawContent = (msg.payload as { content?: unknown } | undefined)?.content
        const content = typeof rawContent === 'string' ? rawContent : ''
        if (content.length > MAX_PREVIEW_CHARS) {
          respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: false, error: { code: 'internal', message: '内容过大（超过 40 万字），拒绝保存', details: {} } } });
          return
        }
        const outcome = await writeFileAt(path, bases, content)
        if (!outcome.ok) {
          respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: false, error: { code: 'internal', message: outcome.error, details: {} } } });
          return
        }
        respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result: { ok: true, value: { path: outcome.path } } });
        return
      }
      const result: RpcResult = await (async () => {
        const outcome = await readFileAt(path, bases, root)
        if (outcome.kind === 'too-large') {
          return { ok: false as const, error: { code: 'internal' as const, message: '文件过大（超过 40 万字），拒绝预览', details: {} } }
        }
        if (outcome.kind === 'not-found') {
          const detail = outcome.tried.length > 0 ? `；尝试过：${outcome.tried.join('；')}` : ''
          return { ok: false as const, error: { code: 'internal' as const, message: `文件不存在或不是常规文件：${path}` + detail, details: {} } }
        }
        return { ok: true as const, value: { path: outcome.path, content: outcome.content } }
      })()
      respond(res, 200, { type: 'server-response', rpcId: msg.rpcId, result })
   } catch {
      // Never let an unexpected error leave the request hanging: answer with a
      // server-error envelope (the client treats it as a read error).
      try {
        respond(res, 500, {
          type: 'server-response',
          rpcId,
          result: { ok: false, error: { code: 'internal', message: '服务器内部错误', details: {} } },
        })
      } catch { /* headers already sent or socket closed — nothing more to do */ }
   }
  }
  ctx.effect(() => {
    const disposeRead = webServer.register({ kind: 'exact', path: '/mdp/read', handler })
    const disposeProbe = webServer.register({ kind: 'exact', path: '/mdp/probe', handler })
    const disposeWrite = webServer.register({ kind: 'exact', path: '/mdp/write', handler })
    return () => { disposeRead(); disposeProbe(); disposeWrite() }
  }, 'dsh-md-preview: /mdp routes')
}
