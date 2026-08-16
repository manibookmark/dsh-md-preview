/**
 * dsh-md-preview — Client half (browser), rc.5-compatible.
 *
 * - Registers a `conversation.chat.turnTail` chain entry: the selector reads
 *   the closed turn's assistant text from the engine-published step data
 *   (rc.5 owner shape: { turn, seq, openFile }) and offers clickable chips
 *   for the text-file references found in it.
 * - Clicking a chip reads the file through the Host RPC endpoint `mdp/read`
 *   and shows it in a floating panel (`shell.overlay`) with a rendered/raw
 *   toggle.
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
import { filesOf, assistantTextOf } from './extract.ts'

/** Structural stand-in for the connection handle (type-only in practice). */
interface ConnectionHandle {
  rpc: {
    call(channel: string, endpoint: string, payload: unknown): Promise<RpcResult<unknown>>
  }
}

type RpcResult<T> = { ok: true; value: T } | { ok: false; error: { message?: string } }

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

/** Minimal client context face (services are obtained through ctx.get). */
interface ClientCtx {
  get(name: string): unknown
  effect(fn: () => unknown, label?: string): unknown
}

/** Required client services (declared in the `dsh.client` manifest too). */
export const inject = ['slots', 'connection']

/** Client plugin body. */
export function apply(ctx: ClientCtx): void {
  const connection = ctx.get('connection') as ConnectionHandle
  const slots = ctx.get('slots') as {
    inject(key: string, cb: () => unknown): () => void
    register(opts: Record<string, unknown>, render: (props: unknown) => unknown): () => void
  } | undefined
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
    const files = filesOf(assistantTextOf(owner.turn))
    return files.length === 0 ? null : { files }
  }

  // ---- turn-tail chips ----
  function ChipRow(props: TailOwner & { matched: ChipMatch }): React.ReactElement | null {
    const files = props.matched?.files ?? []
    if (files.length === 0) return null
    return React.createElement(
      'div', { className: 'mdp-tail' },
      React.createElement('span', { className: 'mdp-tail-label' }, '预览'),
      files.map((p) => React.createElement('button', {
        key: p,
        className: 'mdp-chip',
        title: `点击预览：${p}`,
        onClick: () => { void previewFile(p) },
      }, p)),
    )
  }

  // ---- floating preview panel ----
  function PreviewPanel(): React.ReactElement | null {
    const [, force] = React.useState(0)
    React.useEffect(() => subscribe(() => force((x) => x + 1)), [])
    if (!store.open) return null
    let body: React.ReactNode
    if (store.loading) {
      body = React.createElement('div', { className: 'mdp-status' }, '读取中…')
    } else if (store.error) {
      body = React.createElement('div', { className: 'mdp-error' }, store.error)
    } else if (store.rendered) {
      body = React.createElement('div', { className: 'mdp-rendered' }, renderBlocks(store.content))
    } else {
      body = React.createElement('pre', { className: 'mdp-content' }, store.content)
    }
    return React.createElement(
      'div', { className: 'mdp-overlay' },
      React.createElement(
        'div', { className: 'mdp-panel' },
        React.createElement(
          'div', { className: 'mdp-head' },
          React.createElement('span', { className: 'mdp-title', title: store.path }, store.path),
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
          React.createElement('button', { className: 'mdp-close', onClick: closePreview }, '✕'),
        ),
        body,
      ),
    )
  }

  // ---- registrations ----
  slots.inject('conversation.chat.turnTail', () => slots.register(
    { name: 'conversation.chat.turnTail', select: selectChips },
    (props) => React.createElement(ChipRow, props as TailOwner & { matched: ChipMatch }),
  ))
  slots.inject('shell.overlay', () => slots.register(
    { name: 'shell.overlay', id: 'md-preview' },
    () => React.createElement(PreviewPanel),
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
