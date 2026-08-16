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
  } = { open: false, path: '', content: '', loading: false, error: '', rendered: true }
  const listeners = new Set<() => void>()
  const emit = (): void => { for (const fn of [...listeners]) fn() }
  const subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }

  /** Open the frame's right details column (embedded rail). */
  function openRail(): void {
    if (layout?.openDetails) layout.openDetails()
    else if (layout?.setDetails) layout.setDetails(440)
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
      const res = await connection.rpc.call('/mdp', 'read', { path, root: '' })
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
          const res = await connection.rpc.call('/mdp', 'probe', { paths: [...files] })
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
    } else if (!store.open || store.content === '') {
      body = React.createElement('div', { className: 'mdp-empty' }, '点击消息下方的「预览」chips 查看文件')
    } else if (store.rendered) {
      body = React.createElement('div', { className: 'mdp-rendered' }, renderBlocks(store.content))
    } else {
      body = React.createElement('pre', { className: 'mdp-content' }, store.content)
    }
    return React.createElement(
      'div', { className: 'mdp-rail' },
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

  // ---- registrations ----
  slots.inject('conversation.chat.turnTail', () => slots.register(
    { name: 'conversation.chat.turnTail', select: selectChips },
    (props) => React.createElement(ChipRow, props as TailOwner & { matched: ChipMatch }),
  ))
  // The frame's right details column: priority -1 shadows ui-conversation's
  // tool-details panel (default priority 0) — lowest priority renders.
  slots.inject('details', () => slots.register(
    { name: 'details', priority: -1 },
    () => React.createElement(PreviewRail),
  ))

  // Own stylesheet: a plugin-owned <style data-plugin> tag, removed on teardown.
  ctx.effect(() => {
    const tag = document.createElement('style')
    tag.dataset.plugin = 'dsh-md-preview'
    tag.textContent = styles
    document.head.appendChild(tag)
    return () => { tag.remove() }
  }, 'dsh-md-preview: styles')
}
