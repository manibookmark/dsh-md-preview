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
import { renderBlocks } from './render.ts'
import { filesOf, assistantTextOf, filterToWorkspace } from './extract.ts'

/** Structural stand-in for the connection handle (type-only in practice). */
interface ConnectionHandle {
  rpc: {
    call(channel: string, endpoint: string, payload: unknown): Promise<RpcResult<unknown>>
  }
}

type RpcResult<T> = { ok: true; value: T } | { ok: false; error: { message?: string } }

/** Structural stand-in for the frame layout service (details column). */
interface LayoutHandle {
  openDetails?(): void
  closeDetails?(): void
  setDetails?(px: number): void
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

/** Selector match passed to the chip row as `matched`. */
interface ChipMatch {
  files: readonly string[]
}


/** Structural stand-in for the sessions service (current session cwd). */
interface SessionsHandle {
  list?: {
    getSnapshot(): { current?: string; byId?: Record<string, { cwd?: string }> } | undefined
  }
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
export const inject = ['slots', 'connection', 'layout', 'sessions']

/** Client plugin body. */
export function apply(ctx: ClientCtx): void {
  const connection = ctx.get('connection') as ConnectionHandle
  const slots = ctx.get('slots') as {
    inject(key: string, cb: () => unknown): () => void
    register(opts: Record<string, unknown>, render: (props: unknown) => unknown): () => void
  } | undefined
  const layout = ctx.get('layout') as LayoutHandle | undefined
  const sessions = ctx.get('sessions') as SessionsHandle | undefined
  if (!connection || !slots) return

  // ---- shared preview store ----
  const store: {
    open: boolean
    path: string
    content: string
    loading: boolean
    error: string
    rendered: boolean
    /** Width of the details column in px; user-adjustable via the drag handle. */
    width: number
  } = { open: false, path: '', content: '', loading: false, error: '', rendered: true, width: 440 }
  const listeners = new Set<() => void>()
  const emit = (): void => { for (const fn of [...listeners]) fn() }
  const subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }

  /** Apply a new column width (clamped) and push it to the layout service. */
  function setWidth(px: number): void {
    const next = Math.max(280, Math.min(900, Math.round(px)))
    store.width = next
    if (layout?.setDetails) layout.setDetails(next)
  }

  /** Open the frame's right details column (embedded rail). */
  function openRail(): void {
    if (layout?.openDetails) layout.openDetails()
    if (layout?.setDetails) layout.setDetails(store.width)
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

  // ---- turn-tail chip selector (chain contract: return null to decline) ----
  function selectChips(owner: TailOwner): ChipMatch | null {
    const files = filterToWorkspace(filesOf(assistantTextOf(owner.turn)), currentWorkspaceRoot(sessions))
    return files.length === 0 ? null : { files }
  }

  // ---- turn-tail chips (async existence probe removes dead references) ----
  function ChipRow(props: TailOwner & { matched: ChipMatch }): React.ReactElement | null {
    const files = props.matched?.files ?? []
    const [existing, setExisting] = React.useState<readonly string[] | null>(null)
    const key = files.join('\u0000')
    React.useEffect(() => {
      let alive = true
      setExisting(null)
      void (async () => {
        try {
          const res = await connection.rpc.call('/mdp', 'probe', { paths: [...files], root: currentWorkspaceRoot(sessions) })
          if (alive && res.ok && res.value !== null && typeof res.value === 'object') {
            const list = (res.value as { existing?: unknown }).existing
            if (Array.isArray(list)) setExisting(list.filter((x): x is string => typeof x === 'string'))
          }
        } catch {
          // Probe failure keeps every chip (the click-time error stays honest).
        }
      })()
      return () => { alive = false }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key])
    const shown = existing === null ? files : files.filter((f) => existing.includes(f))
    if (shown.length === 0) return null
    return React.createElement(
      'div', { className: 'mdp-tail' },
      React.createElement('span', { className: 'mdp-tail-label' }, '预览'),
      shown.map((p) => React.createElement('button', {
        key: p,
        className: 'mdp-chip',
        title: `点击预览：${p}`,
        onClick: () => { void previewFile(p); openRail() },
      }, p)),
    )
  }
  // ---- embedded right-column preview rail (frame details column) ----
  function PreviewRail(): React.ReactElement | null {
    const [, force] = React.useState(0)
    React.useEffect(() => subscribe(() => force((x) => x + 1)), [])
    let body: React.ReactNode
    if (store.loading) {
      body = React.createElement('div', { className: 'mdp-status' }, '读取中…')
    } else if (store.error) {
      body = React.createElement('div', { className: 'mdp-error' }, store.error)
    } else if (!store.open) {
      body = React.createElement('div', { className: 'mdp-empty' }, '点击消息下方的「预览」chips 查看文件')
    } else if (store.rendered) {
      body = React.createElement('div', { className: 'mdp-rendered' }, renderBlocks(store.content))
    } else {
      body = React.createElement(RawEditor)
    }
    return React.createElement(
      'div', { className: 'mdp-rail' },
      React.createElement('div', { className: 'mdp-resizer', title: '拖动调节预览宽度', onPointerDown: onResizeStart }),
      React.createElement(
        'div', { className: 'mdp-head' },
        React.createElement('span', { className: 'mdp-title', title: store.path || '预览' }, store.path || '预览'),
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
        React.createElement('button', { className: 'mdp-close', title: '折叠', onClick: closeRail }, '»'),
      ),
      body,
    )
  }

  /** Drag handle on the rail's left edge: adjusts the details-column width. */
  function onResizeStart(e: React.PointerEvent): void {
    e.preventDefault()
    const startX = e.clientX
    const startW = store.width
    const onMove = (ev: PointerEvent): void => {
      setWidth(startW + (startX - ev.clientX))
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.userSelect = ''
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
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
      { name: 'conversation.chat.turnTail', select: selectChips },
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
