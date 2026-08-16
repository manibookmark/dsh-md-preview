/**
 * File-reference extraction and workspace-path helpers (client side).
 *
 * Snapshot shapes are intentionally read defensively: the conversation and
 * workspace snapshots are plain data, so a full enumerable walk finds the
 * assistant message text regardless of where blocks live.
 */

/** Text files we offer chips for. */
export const CHIP_EXTS = [
  'md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'py', 'js', 'jsx', 'ts',
  'tsx', 'css', 'html', 'htm', 'csv', 'log', 'ini', 'toml', 'xml', 'svg',
]

const FILE_RE = new RegExp(
  `([^\\s` + '`' + `"“”（）()[\\],;：:，。、！？]*\\.(?:${CHIP_EXTS.join('|')}))(?![\\w])`,
  'gi',
)

const PATHISH = /[/\\]/u

/** Recursively flatten a plain-data node into text (cycle-safe, depth-capped). */
export function walk(node: unknown, depth: number, seen: Set<unknown>): string {
  if (node == null || depth > 14) return ''
  if (typeof node === 'string') return node
  if (typeof node === 'number' || typeof node === 'boolean') return String(node)
  if (Array.isArray(node)) {
    if (seen.has(node)) return ''
    seen.add(node)
    let out = ''
    for (const n of node) out += `\n${walk(n, depth + 1, seen)}`
    return out
  }
  if (typeof node === 'object') {
    if (seen.has(node)) return ''
    seen.add(node)
    let out = ''
    for (const key of Object.keys(node as Record<string, unknown>)) {
      const v = (node as Record<string, unknown>)[key]
      if (typeof v === 'function') continue
      if (v != null) out += `\n${walk(v, depth + 1, seen)}`
    }
    return out
  }
  return ''
}

/** Unique, path-shaped file references found in a text blob (max 24). */
export function filesOf(text: string): string[] {
  if (!text) return []
  const found: string[] = []
  const seen = new Set<string>()
  const matches = text.match(FILE_RE) ?? []
  for (const raw of matches) {
    const norm = raw.trim()
    if (!norm || seen.has(norm)) continue
    if (!PATHISH.test(norm) && !/^[A-Za-z]:/u.test(norm)) continue
    seen.add(norm)
    found.push(norm)
    if (found.length >= 24) break
  }
  return found
}

/** Normalise snapshot container shapes: array or {workspaces|items|list}. */
export function pickArray(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  if (v != null && typeof v === 'object') {
    const o = v as Record<string, unknown>
    for (const key of ['workspaces', 'items', 'list']) {
      if (Array.isArray(o[key])) return o[key]
    }
  }
  return []
}

/** Workspace root for the current session, or ''. */
export function workspaceRoot(session: unknown, wsState: unknown): string {
  const s = session as Record<string, unknown> | null | undefined
  const wsId = (s?.workspaceId ?? (s?.meta as Record<string, unknown> | undefined)?.workspaceId) as string | undefined
  if (!wsId) return ''
  const arr = pickArray(wsState)
  const ws = arr.find((w) => {
    const o = w as Record<string, unknown>
    return o.id === wsId || o.workspaceId === wsId
  }) as Record<string, unknown> | undefined
  return typeof ws?.path === 'string' ? ws.path
    : typeof ws?.cwd === 'string' ? ws.cwd
    : typeof ws?.root === 'string' ? ws.root
    : ''
}

/** Join a relative reference against the session workspace root. */
export function toAbs(rel: string, session: unknown, wsState: unknown): string {
  if (/^[A-Za-z]:[\\/]/u.test(rel) || rel.startsWith('/') || rel.startsWith('\\')) return rel
  const root = workspaceRoot(session, wsState)
  if (!root) return rel
  return `${root.replace(/[\\/]+$/, '')}/${rel.replace(/\\/g, '/')}`
}

/** The message whose seq matches the turn tail's closing anchor. */
export function messageAtSeq(session: unknown, seq: number | undefined): unknown {
  const arr = pickArray((session as Record<string, unknown> | null | undefined)?.messages)
  if (arr.length === 0) return null
  const bySeq = arr.find((m) => {
    const o = m as Record<string, unknown>
    return o.seq === seq || o.index === seq
  })
  return bySeq ?? arr[arr.length - 1] ?? null
}
