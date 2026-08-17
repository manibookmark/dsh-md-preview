/**
 * dsh-md-preview — Client half (browser), rc.5-compatible.
 *
 * - Registers a `conversation.chat.turnTail` chain entry: the selector reads
 *   the closed turn's assistant text from the engine-published step data
 *   (rc.5 owner shape: { turn, seq, openFile }) and offers clickable chips
 *   for the text-file references found in it.
 * - Clicking a chip opens the frame's RIGHT DETAILS COLUMN (embedded in the
 *   page layout: the chat column shrinks) and shows the file in an
 *   in-column panel with a rendered/raw toggle and a collapse button.
 *   The column can be collapsed/expanded at any time; the frame's own
 *   details drag pill reveals on hover while collapsed.
 *
 * Communication with the Host uses the DSH connection RPC transport over
 * the plugin's own route:
 *   connection.rpc.call('/mdp', 'read', { path })
 * (rc.5: the shared `/api` channel is gateway-exclusive, so the host half
 * mounts a dedicated `/mdp/read` route instead.) The path travels as
 * written (relative references resolve on the Host against its multi-base
 * fallback: client root, sandbox policy root, registered workspace roots).
 */
import * as React from 'react'
import { styles } from './styles.ts'
import { renderBlocks, chunkContent, type ContentChunk } from './render.ts'
import { filesOf, assistantTextOf, filterToWorkspace, CHIP_EXTS } from './extract.ts'

/** Structural stand-in for the connection handle (type-only in practice). */
interface ConnectionHandle {
  rpc: {
    call(channel: string, endpoint: string, payload: unknown): Promise<RpcResult<unknown>>
  }
}

type RpcResult<T> = { ok: true; value: T } | { ok: false; error: { message?: string } }

/** Structural stand-in for the frame layout service (details column).
 *  The public facade (ILayout) only exposes open/close/toggle — there is no
 *  width setter, so the rail renders at the layout's default details width. */
interface LayoutHandle {
  openDetails?(): void
  closeDetails?(): void
}

/**
 * rc.5 turn-tail chain owner currency: { turn, seq, openFile }.
 * The renderer receives these spread plus the selector's non-null result as
 * `matched` — the framework contract for chain slots.
 */
interface TailOwner {
  turn?: unknown
  seq?: number
  openFile?: (path: string) => void
}

/** Selector match passed to the chip row as `matched`.
 *  `produced` are 产物 files (always previewed in-page); `mentions` are
 *  prose-referenced files (previewed only when their extension is renderable). */
interface ChipMatch {
  produced: readonly string[]
  mentions: readonly string[]
}


/** Structural stand-in for the sessions service (current session cwd). */
interface SessionsHandle {
  list?: {
    getSnapshot(): { current?: string; byId?: Record<string, { cwd?: string }> } | undefined
  }
  scope?: (id: string) => unknown
}

/** Current session workspace root, or '' when unavailable. */
function currentWorkspaceRoot(sessions: SessionsHandle | undefined): string {
  const snap = sessions?.list?.getSnapshot?.()
  const id = snap?.current
  const cwd = id === undefined ? undefined : snap?.byId?.[id]?.cwd
  return typeof cwd === 'string' ? cwd : ''
}

/** Minimal client context face (services are obtained through ctx.get). */
interface ClientCtx {
  get(name: string): unknown
  effect(fn: () => unknown, label?: string): unknown
}

/** Required client services (declared in the `dsh.client` manifest too). */
export const inject = ['slots', 'connection', 'layout', 'sessions', 'conversation']

/** Client plugin body. */
export function apply(ctx: ClientCtx): void {
  const connection = ctx.get('connection') as ConnectionHandle
  const slots = ctx.get('slots') as {
    inject(key: string, cb: () => unknown): () => void
    register(opts: Record<string, unknown>, render: (props: unknown) => unknown): () => void
  } | undefined
  const layout = ctx.get('layout') as LayoutHandle | undefined
  const sessions = ctx.get('sessions') as SessionsHandle | undefined
  // Minimal structural face of the conversation service (only what we use).
  // `for` is a reserved word, so it is accessed via bracket notation below.
  const conversation = ctx.get('conversation') as {
    input: {
      for(actx: unknown): {
        setDraft(text: string): void
        state: { getSnapshot(): { draft?: string } }
      }
    }
  } | undefined
  if (!connection || !slots) return

  /** A live comment popover, anchored to a just-made text selection.
   *  `anchorTop` is the selection's top edge, used to flip the popup above the
   *  selection when there is no room below it. */
  interface CommentDraft {
    sel: string
    l0: number
    l1: number
    top: number
    anchorTop: number
    left: number
  }

  // ---- shared preview store ----
  const store: {
    open: boolean
    path: string
    content: string
    loading: boolean
    error: string
    rendered: boolean
    fullscreen: boolean
    commentDraft: CommentDraft | null
    status: string
  } = {
    open: false, path: '', content: '', loading: false, error: '', rendered: true,
    fullscreen: false, commentDraft: null, status: '',
  }
  const listeners = new Set<() => void>()
  const emit = (): void => { for (const fn of [...listeners]) fn() }
  const subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }

  /** Open the frame's right details column (embedded rail). */
  function openRail(): void {
    if (layout?.openDetails) layout.openDetails()
  }

  /** Collapse the right details column. */
  function closeRail(): void {
    if (layout?.closeDetails) layout.closeDetails()
  }

  async function previewFile(path: string): Promise<void> {
    store.open = true
    store.path = path
    store.loading = true
    store.error = ''
    store.content = ''
    store.rendered = true
    emit()
    try {
      const res = await connection.rpc.call('/mdp', 'read', { path, root: currentWorkspaceRoot(sessions) })
      if (res.ok && typeof res.value === 'object' && res.value !== null) {
        const v = res.value as { path?: unknown; content?: unknown }
        store.path = typeof v.path === 'string' ? v.path : path
        store.content = typeof v.content === 'string' ? v.content : ''
      } else {
        store.error = res.ok ? '读取失败' : (res.error?.message ?? '读取失败')
      }
    } catch (e) {
      store.error = e instanceof Error ? e.message : String(e)
    }
    store.loading = false
    emit()
  }

  function closePreview(): void {
    store.open = false
    store.content = ''
    store.error = ''
    emit()
  }

  let statusTimer: ReturnType<typeof setTimeout> | undefined
  function setStatus(msg: string): void {
    store.status = msg
    emit()
    if (statusTimer) clearTimeout(statusTimer)
    statusTimer = setTimeout(() => { store.status = ''; emit() }, 3500)
  }

  /** Toggle the preview between the embedded details column and a full-viewport
   *  overlay (always on top). The rail simply switches to the `mdp-fullscreen`
   *  class — no portal needed since the frame has no transform containing block. */
  function toggleFullscreen(): void {
    store.fullscreen = !store.fullscreen
    emit()
  }

  /** Insert text into the main chat composer. `append` keeps any existing draft
   *  and adds after it; `replace` overwrites. Uses the conversation service's
   *  input facade (no DOM poking). No-op if the service or session is absent. */
  function insertIntoComposer(text: string, mode: 'replace' | 'append'): void {
    if (!conversation || !sessions) return
    const id = sessions.list?.getSnapshot?.()?.current
    if (typeof id !== 'string') return
    const actx = sessions.scope?.(id)
    if (actx === undefined) return
    const input = conversation.input['for'](actx)
    if (mode === 'append') {
      const cur = input.state.getSnapshot().draft ?? ''
      input.setDraft(cur + text)
    } else {
      input.setDraft(text)
    }
  }

  /** Walk up from a DOM node to the nearest element carrying `data-l0`/`data-l1`
   *  (the source-line range every rendered block is annotated with) and return
   *  that range. Returns null when the node is not inside an annotated block —
   *  i.e. the selection is outside the preview. */
  function sourceLineRangeOf(node: Node | null): { l0: number; l1: number } | null {
    let el: HTMLElement | null = node instanceof HTMLElement ? node : (node?.parentElement ?? null)
    while (el && el !== document.body) {
      const l0 = el.getAttribute('data-l0')
      const l1 = el.getAttribute('data-l1')
      if (l0 && l1) return { l0: Number(l0), l1: Number(l1) }
      el = el.parentElement
    }
    return null
  }

  /** Inspect the current text selection. Returns the selected text plus the
   *  spanning md-SOURCE line range it maps to, but only when the selection is
   *  inside the rendered preview (so the "原文" reference is the md source,
   *  not the rendered output). Returns null otherwise. */
  function selectionSourceRange(): { sel: string; l0: number; l1: number } | null {
    const sel = typeof window !== 'undefined' ? window.getSelection?.() : undefined
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
    const text = sel.toString()
    if (!text.trim()) return null
    let el: HTMLElement | null = sel.anchorNode instanceof HTMLElement
      ? sel.anchorNode
      : (sel.anchorNode?.parentElement ?? null)
    let inside = false
    while (el && el !== document.body) {
      if (el.classList?.contains('mdp-rendered')) { inside = true; break }
      el = el.parentElement
    }
    if (!inside) return null
    const a = sourceLineRangeOf(sel.anchorNode)
    const b = sourceLineRangeOf(sel.focusNode)
    if (!a || !b) return null
    return { sel: text, l0: Math.min(a.l0, b.l0), l1: Math.max(a.l1, b.l1) }
  }

  /** Format the clean, line-numbered reference the user wanted — NO
   *  "评论"/"选中内容" labels. Only the selected text is quoted (not the whole
   *  block), and the comment is wrapped in its own parentheses:
   *  原文第 N 行："选中的文字"（批注）. */
  function formatEntry(sel: string, l0: number, l1: number, comment: string): string {
    const lineRef = l1 > l0 ? `第 ${l0}–${l1} 行` : `第 ${l0} 行`
    return `原文${lineRef}："${sel}"（${comment}）`
  }

  /** Confirm a comment: append a clean line-numbered entry to the composer and
   *  keep a review block in the preview. Multiple annotations accumulate, so one
   *  message can bundle several local edits. The first empty-composer entry adds
   *  a one-line instruction so the AI knows what the list means. */
  function confirmComment(comment: string): void {
    const d = store.commentDraft
    if (!d) return
    const c = comment.trim()
    store.commentDraft = null
    if (!c) { emit(); return }
    const entry = formatEntry(d.sel, d.l0, d.l1, c)
    const id = sessions?.list?.getSnapshot?.()?.current
    const actx = typeof id === 'string' ? sessions?.scope?.(id) : undefined
    const draftEmpty = (conversation && actx)
      ? (conversation.input['for'](actx).state.getSnapshot().draft ?? '').trim() === ''
      : true
    // Ask the AI to enumerate every modified document path in its reply, so the
    // preview can surface a chip for each edited file (the chips are extracted
    // from the assistant's response text, which otherwise only names a subset).
    const block = (draftEmpty
      ? '请按以下批注修改原文；修改完成后请列出本次所有改动过的文档路径：\n\n'
      : '\n') + entry
    insertIntoComposer(block, 'append')
    emit()
    setStatus('已添加到输入框（可继续批注，或直接在输入框发送）')
  }

  /** Open the floating comment input at the selection's screen position. */
  function openCommentAtSelection(): void {
    const info = selectionSourceRange()
    if (!info) { setStatus('请先在预览窗口中选中要修改的内容'); return }
    const rect = typeof window !== 'undefined' && window.getSelection
      ? window.getSelection()?.getRangeAt(0).getBoundingClientRect()
      : null
    if (!rect) return
    store.commentDraft = {
      sel: info.sel, l0: info.l0, l1: info.l1,
      top: rect.bottom, anchorTop: rect.top, left: rect.left,
    }
    emit()
  }

  // ---- produced (产物) files, read from the same engine `deliverables`
  // turn-data that `ui-deliverables` publishes — never from prose. Mirrors
  // `@deepseek-ai/dsh-client-ui-deliverables`'s `producedForClosing` so we
  // stay in sync without a hard dependency. Only mutations settled on or
  // before the closing `seq` count; later tool settlements are excluded.
  /**
   * Produced (产物) files for a turn, read defensively from the turn data
   * store. The harness publishes the deliverables payload under a per-version
   * key (observed both `'deliverables'` and `'entries'`); instead of hard-coding
   * one, scan every entry for a `produced` array so we match regardless of the
   * key the running harness uses.
   */
  function producedFilesOf(turn: unknown, seq: number): string[] {
    const t = turn as { data?: { keys?: () => Iterable<unknown>; get?: (k: string) => unknown } } | null | undefined
    const data = t?.data
    if (!data || typeof data.keys !== 'function' || typeof data.get !== 'function') return []
    const out: string[] = []
    const seen = new Set<string>()
    for (const key of [...data.keys()]) {
      const val = data.get(String(key)) as { produced?: ReadonlyArray<{ seq?: number; path?: string }> } | undefined
      const produced = val?.produced
      if (!Array.isArray(produced)) continue
      for (const p of produced) {
        const pseq = typeof p.seq === 'number' ? p.seq : Number.NEGATIVE_INFINITY
        if (pseq > seq || typeof p.path !== 'string' || seen.has(p.path)) continue
        seen.add(p.path)
        out.push(p.path)
      }
    }
    return out
  }

  /** Whether a path is one our preview can render (text-ish), vs. native-open only. */
  function isPreviewable(path: string): boolean {
    const m = /\.([A-Za-z0-9]+)$/.exec(path)
    if (!m) return false
    return CHIP_EXTS.includes(m[1].toLowerCase())
  }

  // ---- turn-tail chip selector (chain contract: return null to decline) ----
  // Merges two sources into one row, at a priority above ui-deliverables so
  // our single row shadows its produced-files row (no duplicate chips):
  //   • produced (产物) files — always shown; previewable ones open our
  //     in-page preview, the rest fall back to the native opener (openFile).
  //   • prose-mention files that are NOT already a produced file — these are
  //     the "separate" chips the user asked to keep (产物之外的).
  function selectChips(owner: TailOwner): ChipMatch | null {
    const seq = owner.seq ?? Number.POSITIVE_INFINITY
    const produced = producedFilesOf(owner.turn, seq)
    const producedSet = new Set(produced)
    const mentions = filterToWorkspace(
      filesOf(assistantTextOf(owner.turn)),
      currentWorkspaceRoot(sessions),
    ).filter((f) => !producedSet.has(f))
    if (produced.length === 0 && mentions.length === 0) return null
    return { produced, mentions }
  }

  // ---- turn-tail chips (produced + prose mentions, in-page preview) ----
  function ChipRow(props: TailOwner & { matched: ChipMatch }): React.ReactElement | null {
    const produced = props.matched?.produced ?? []
    const mentions = props.matched?.mentions ?? []
    const all = [...produced, ...mentions]
    if (all.length === 0) return null
    // Produced (产物) files always open in-page; mention files preview only
    // when renderable, otherwise fall back to the native opener.
    const previewable = (p: string): boolean => produced.includes(p) || isPreviewable(p)
    return React.createElement(
      'div', { className: 'mdp-tail' },
      React.createElement('span', { className: 'mdp-tail-label' }, '预览'),
      all.map((p) => React.createElement('button', {
        key: p,
        className: 'mdp-chip',
        title: previewable(p) ? `点击预览：${p}` : `点击打开：${p}`,
        onClick: () => {
          if (previewable(p)) { void previewFile(p); openRail() }
          else { props.openFile?.(p) }
        },
      }, p)),
    )
  }
  // ---- progressive markdown: render in chunks so a large file paints
  // immediately and streams in instead of freezing the main thread on one
  // giant synchronous parse. Each chunk is memoised so it is parsed only once.
  const MemoChunk = React.memo(function MemoChunk({ chunk }: { chunk: ContentChunk }): React.ReactElement {
    return React.createElement(React.Fragment, null, ...renderBlocks(chunk.text, chunk.base))
  })
  function ProgressiveMarkdown({ content }: { content: string }): React.ReactElement {
    const chunks = React.useMemo(() => chunkContent(content), [content])
    const [n, setN] = React.useState(0)
    const [done, setDone] = React.useState(false)
    React.useEffect(() => {
      setN(0)
      setDone(false)
      let i = 0
      let cancelled = false
      const raf: (cb: () => void) => number =
        typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
          ? (cb) => window.requestAnimationFrame(() => cb())
          : (cb) => setTimeout(cb, 0) as unknown as number
      const step = (): void => {
        if (cancelled) return
        i = Math.min(i + 1, chunks.length)
        setN(i)
        if (i < chunks.length) raf(step)
        else setDone(true)
      }
      step()
      return () => { cancelled = true }
    }, [chunks])
    const pct = chunks.length > 0 ? Math.round((n / chunks.length) * 100) : 100
    return React.createElement(
      React.Fragment, null,
      !done && React.createElement('div', { className: 'mdp-progress' }, `渲染中… ${pct}%`),
      chunks.slice(0, n).map((c, i) => React.createElement(MemoChunk, { key: i, chunk: c })),
    )
  }

  // ---- floating comment input: appears at the selection on mouseup, Enter
  // confirms. The composer receives a clean, line-numbered "原文…" entry.
  // The popup shows only the selection and the input (no header/source/buttons);
  // Enter confirms, Escape cancels. Its position is clamped to the viewport
  // (and flipped above the selection) so it is never clipped or occluded.
  function CommentPopup(): React.ReactElement | null {
    const [comment, setComment] = React.useState('')
    const ref = React.useRef<HTMLDivElement | null>(null)
    const d = store.commentDraft
    if (!d) return null
    const submit = (): void => confirmComment(comment)
    const [pos, setPos] = React.useState<{ top: number; left: number }>({ top: d.top + 8, left: d.left })
    React.useLayoutEffect(() => {
      const el = ref.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const vw = typeof window !== 'undefined' ? window.innerWidth : 99999
      const vh = typeof window !== 'undefined' ? window.innerHeight : 99999
      const m = 8
      let top = d.top + m
      if (top + r.height > vh - m) top = d.anchorTop - r.height - m // flip above
      if (top < m) top = m
      if (top + r.height > vh - m) top = Math.max(m, vh - r.height - m)
      let left = d.left
      if (left + r.width > vw - m) left = vw - r.width - m
      if (left < m) left = m
      setPos({ top, left })
    }, [d])
    // Close when clicking outside the popup (mousedown anywhere not within it).
    React.useEffect(() => {
      const onDown = (e: MouseEvent): void => {
        if (ref.current && !ref.current.contains(e.target as Node)) {
          store.commentDraft = null
          emit()
        }
      }
      document.addEventListener('mousedown', onDown)
      return () => document.removeEventListener('mousedown', onDown)
    }, [])
    return React.createElement('div', { ref, className: 'mdp-popup', style: { top: pos.top, left: pos.left } },
      React.createElement('div', { className: 'mdp-popup-sel' }, `“${d.sel}”`),
      React.createElement('textarea', {
        className: 'mdp-popup-input',
        placeholder: '输入批注，回车确认…',
        value: comment,
        autoFocus: true,
        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setComment(e.target.value),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
          else if (e.key === 'Escape') { store.commentDraft = null; emit() }
        },
      }),
    )
  }

  // ---- embedded right-column preview rail (frame details column) ----
  function PreviewRail(): React.ReactElement | null {
    const [, force] = React.useState(0)
    React.useEffect(() => subscribe(() => force((x) => x + 1)), [])
    const onClose = (): void => {
      if (store.fullscreen) { store.fullscreen = false; emit() }
      else { closeRail() }
    }
    // On mouseup inside the preview, pop the comment input at the selection.
    const onMouseUp = (): void => { setTimeout(() => openCommentAtSelection(), 0) }
    let body: React.ReactNode
    if (store.loading) {
      body = React.createElement('div', { className: 'mdp-status' }, '读取中…')
    } else if (store.error) {
      body = React.createElement('div', { className: 'mdp-error' }, store.error)
    } else if (!store.open) {
      body = React.createElement('div', { className: 'mdp-empty' }, '点击消息下方的「预览」chips 查看文件')
    } else if (store.rendered) {
      body = React.createElement(
        'div', { className: 'mdp-rendered', onMouseUp },
        React.createElement(ProgressiveMarkdown, { content: store.content }),
      )
    } else {
      body = React.createElement(RawEditor)
    }
    return React.createElement(
      'div', { className: 'mdp-rail' + (store.fullscreen ? ' mdp-fullscreen' : '') },
      React.createElement(
        'div', { className: 'mdp-head' },
        React.createElement('span', { className: 'mdp-title', title: store.path || '预览' }, store.path || '预览'),
        React.createElement(
          'span', { className: 'mdp-actions' },
          React.createElement(
            'span', { className: 'mdp-modes' },
            React.createElement('button', {
              className: store.rendered ? 'mdp-mode on' : 'mdp-mode',
              onClick: () => { store.rendered = true; emit() },
            }, '渲染'),
            React.createElement('button', {
              className: store.rendered ? 'mdp-mode' : 'mdp-mode on',
              onClick: () => { store.rendered = false; emit() },
            }, '原文'),
          ),
          React.createElement('button', {
            className: 'mdp-btn', title: store.fullscreen ? '退出全屏' : '全屏',
            onClick: toggleFullscreen,
          }, store.fullscreen ? '⤡' : '⤢'),
          React.createElement('button', { className: 'mdp-close', title: '折叠', onClick: onClose }, '»'),
        ),
      ),
      store.status && React.createElement('div', { className: 'mdp-toast' }, store.status),
      body,
      store.commentDraft && React.createElement(CommentPopup),
    )
  }

  /** Raw-mode editor: view as text, toggle to edit, then save back via /mdp/write. */
  function RawEditor(): React.ReactElement {
    const [draft, setDraft] = React.useState(store.content)
    const [editing, setEditing] = React.useState(false)
    React.useEffect(() => { setDraft(store.content); setEditing(false) }, [store.content])
    const save = async (): Promise<void> => {
      store.loading = true
      emit()
      try {
        const res = await connection.rpc.call('/mdp', 'write', { path: store.path, content: draft })
        if (res.ok) { store.content = draft; store.error = '' }
        else store.error = res.error?.message ?? '保存失败'
      } catch (err) {
        store.error = err instanceof Error ? err.message : String(err)
      }
      store.loading = false
      setEditing(false)
      emit()
    }
    if (editing) {
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          'div', { className: 'mdp-raw-actions' },
          React.createElement('button', { className: 'mdp-mode on', onClick: () => void save() }, '保存'),
          React.createElement('button', {
            className: 'mdp-mode',
            onClick: () => { setDraft(store.content); setEditing(false) },
          }, '取消'),
        ),
        React.createElement('textarea', {
          className: 'mdp-edit',
          value: draft,
          onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDraft(e.target.value),
        }),
      )
    }
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        'div', { className: 'mdp-raw-actions' },
        React.createElement('button', { className: 'mdp-mode', onClick: () => setEditing(true) }, '编辑'),
      ),
      React.createElement('pre', { className: 'mdp-content' }, store.content),
    )
  }

  // ---- registrations ----
  // Both slots are torn down via ctx.effect so a plugin unload / hot-reload
  // does not leave stale chip or details-column registrations behind.
  ctx.effect(() => {
    const disposeTail = slots.inject('conversation.chat.turnTail', () => slots.register(
      // Chain slots elect the first non-null selector in ASCENDING priority
      // (lower tries first); ui-deliverables' produced-files entry sits at 0,
      // so a NEGATIVE priority makes our merged row (产物 + 原文扫描) run first
      // and win — one row, no duplicate chips, and produced files open in-page
      // instead of via the native opener.
      { name: 'conversation.chat.turnTail', select: selectChips, priority: -10 },
      (props) => React.createElement(ChipRow, props as TailOwner & { matched: ChipMatch }),
    ))
    // The frame's right details column: priority -1 shadows ui-conversation's
    // tool-details panel (default priority 0) — lowest priority renders.
    const disposeDetails = slots.inject('details', () => slots.register(
      { name: 'details', priority: -1 },
      () => React.createElement(PreviewRail),
    ))
    return () => { disposeTail(); disposeDetails() }
  }, 'dsh-md-preview: slots')

  // Own stylesheet: a plugin-owned <style data-plugin> tag, removed on teardown.
  ctx.effect(() => {
    const tag = document.createElement('style')
    tag.dataset.plugin = 'dsh-md-preview'
    tag.textContent = styles
    document.head.appendChild(tag)
    return () => { tag.remove() }
  }, 'dsh-md-preview: styles')
}
