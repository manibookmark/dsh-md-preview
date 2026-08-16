/**
 * File-reference extraction and turn-text helpers (client side).
 *
 * rc.5 compatibility: the turn-tail chain owner carries `turn: TurnLocation`
 * (with per-step business data stores) instead of session-snapshot hooks, so
 * assistant text is read from the engine-published `assistant-step` data of
 * the closed turn's steps — the same source rc.5's own turn-tail machinery
 * uses. Shapes are read defensively on purpose.
 */

/** Text files we offer chips for. */
export const CHIP_EXTS = [
  'md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'py', 'js', 'jsx', 'ts',
  'tsx', 'css', 'html', 'htm', 'csv', 'log', 'ini', 'toml', 'xml', 'svg',
]

const FILE_RE = new RegExp(
  `([^\s` + '`' + `"“”（）()[\\],;：:，。、！？]*\.(?:${CHIP_EXTS.join('|')}))(?![\\w])`,
  'gi',
)

const PATHISH = /[/\\]/u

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

/** Structural rc.5 TurnLocation with per-step business-data stores. */
interface TurnLike {
  steps?: ReadonlyArray<{
    data?: { get?(key: string): unknown }
  }>
}

/**
 * Concatenate the text blocks of the closed turn's assistant steps.
 * Reads `assistant-step` from each step's location data store — the same
 * key rc.5's turn-tail definition consumes — and returns '' when the turn
 * shape is not understood (defensive: the chip row then declines).
 */
export function assistantTextOf(turn: unknown): string {
  const t = turn as TurnLike | null | undefined
  const parts: string[] = []
  for (const step of t?.steps ?? []) {
    const data = step.data?.get?.('assistant-step') as
      | { blocks?: ReadonlyArray<{ kind?: string; text?: string }> }
      | undefined
    if (data === undefined) continue
    for (const block of data.blocks ?? []) {
      if (block.kind === 'text' && typeof block.text === 'string' && block.text !== '') {
        parts.push(block.text)
      }
    }
  }
  return parts.join('\n')
}

/**
 * Keep only references that can resolve inside the current workspace.
 * Relative paths stay (the Host resolves them under workspace roots);
 * absolute/rooted paths must live under `root` (case-insensitive prefix,
 * both slash directions normalised). Everything else is noise from prose
 * (paths merely mentioned in messages, outside the session's folder) and is
 * dropped so clicking can never fail on an out-of-workspace file.
 */
export function filterToWorkspace(files: readonly string[], root: string): string[] {
  if (root === '') return [...files]
  const rootNorm = root.replace(/\\/g, '/').replace(/[\/]+$/, '').toLowerCase()
  const out: string[] = []
  for (const f of files) {
    const norm = f.replace(/\\/g, '/')
    if (/^[A-Za-z]:\//.test(norm) || norm.startsWith('/')) {
      if (norm.toLowerCase().startsWith(rootNorm + '/')) out.push(f)
    } else {
      out.push(f)
    }
  }
  return out
}
