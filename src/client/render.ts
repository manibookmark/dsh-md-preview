/**
 * Minimal Markdown renderer (no third-party dependency).
 *
 * Block level: headings, fenced code, horizontal rules, block quotes,
 * unordered/ordered lists, simple pipe tables, paragraphs.
 * Inline level: `code`, [text](url), **strong**, *emphasis*.
 * Anything unrecognised falls through to plain text (React escapes it).
 */
import * as React from 'react'

type Node = React.ReactNode

/**
 * Reject link targets that could execute script. Only http(s) and mailto: are
 * allowed; anything else (javascript:, data:, vbscript:, or a bare protocol)
 * is treated as unsafe so the renderer falls back to plain text.
 */
function safeHref(url: string): string | null {
  const u = url.trim()
  if (u === '') return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) {
    return /^(https?:|mailto:)$/i.test(u.slice(0, u.indexOf(':') + 1)) ? u : null
  }
  return u // scheme-less (e.g. a relative path or anchor) is safe
}

/** Inline tokeniser over one line of text. */
export function renderInline(text: string): Node[] {
  const out: Node[] = []
  let i = 0
  while (i < text.length) {
    const rest = text.slice(i)
    let m = rest.match(/^`([^`]+)`/)
    if (m) { out.push(React.createElement('code', { key: out.length }, m[1])); i += m[0].length; continue }
    m = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/)
    if (m) {
      const href = safeHref(m[2])
      if (href) {
        out.push(React.createElement('a', { key: out.length, href, target: '_blank', rel: 'noreferrer' }, m[1]))
        i += m[0].length
        continue
      }
      // Unsafe URL: emit the raw token as plain text instead of a link.
      out.push(m[0]); i += m[0].length; continue
    }
    m = rest.match(/^\*\*([^*]+)\*\*/)
    if (m) { out.push(React.createElement('strong', { key: out.length }, m[1])); i += m[0].length; continue }
    m = rest.match(/^\*([^*\n]+)\*/)
    if (m) { out.push(React.createElement('em', { key: out.length }, m[1])); i += m[0].length; continue }
    out.push(rest[0])
    i += 1
  }
  return out
}

const HR_RE = /^(\s*([-*_])\s*){3,}$/
const STOP_RE = /^```|^#{1,6}\s|^\s*[-*+]\s+|^\s*\d+[.)]\s+|^>\s?/

function isStop(line: string): boolean {
  return /^\s*$/.test(line) || STOP_RE.test(line) || HR_RE.test(line)
}

/** Block-level renderer over a whole document. */
export function renderBlocks(content: string): Node[] {
  const lines = String(content ?? '').replace(/\r\n/g, '\n').split('\n')
  const els: Node[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (/^\s*$/.test(line)) { i += 1; continue }

    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
      const buf: string[] = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i])) { buf.push(lines[i]); i += 1 }
      i += 1
      els.push(React.createElement('pre', { key: els.length, className: 'mdp-code' },
        React.createElement('code', null, buf.join('\n'))))
      continue
    }

    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) { els.push(React.createElement(`h${h[1].length}`, { key: els.length }, renderInline(h[2]))); i += 1; continue }

    if (HR_RE.test(line)) { els.push(React.createElement('hr', { key: els.length })); i += 1; continue }

    if (/^>\s?/.test(line)) {
      const buf: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i += 1 }
      els.push(React.createElement('blockquote', { key: els.length }, React.createElement('p', null, renderInline(buf.join(' ')))))
      continue
    }

    const ul = line.match(/^\s*[-*+]\s+(.*)$/)
    if (ul) {
      const items: Node[] = []
      while (i < lines.length) {
        const m = lines[i].match(/^\s*[-*+]\s+(.*)$/)
        if (!m) break
        items.push(React.createElement('li', { key: items.length }, renderInline(m[1])))
        i += 1
      }
      els.push(React.createElement('ul', { key: els.length }, items))
      continue
    }

    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
    if (ol) {
      const items: Node[] = []
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\d+[.)]\s+(.*)$/)
        if (!m) break
        items.push(React.createElement('li', { key: items.length }, renderInline(m[1])))
        i += 1
      }
      els.push(React.createElement('ol', { key: els.length }, items))
      continue
    }

    if (line.includes('|') && i + 1 < lines.length
      && lines[i + 1].includes('-')
      && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      const headCells = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((s) => s.trim())
      i += 2
      const rows: Node[] = []
      while (i < lines.length && lines[i].includes('|') && !/^\s*$/.test(lines[i])) {
        const cells = lines[i].replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((s) => s.trim())
        rows.push(React.createElement('tr', { key: rows.length },
          cells.map((c, ci) => React.createElement('td', { key: ci }, renderInline(c)))))
        i += 1
      }
      els.push(React.createElement('table', { key: els.length },
        React.createElement('thead', null, React.createElement('tr', null,
          headCells.map((c, ci) => React.createElement('th', { key: ci }, renderInline(c))))),
        React.createElement('tbody', null, rows)))
      continue
    }

    const buf = [line]
    i += 1
    while (i < lines.length && !isStop(lines[i])) { buf.push(lines[i]); i += 1 }
    els.push(React.createElement('p', { key: els.length }, renderInline(buf.join(' '))))
  }
  return els
}
