/** Stylesheet injected into the page as a `<style data-plugin>` tag. */
export const styles = `
.mdp-tail{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 0}
.mdp-tail-label{font-size:12px;opacity:.7}
.mdp-chip{font-family:ui-monospace,Consolas,monospace;font-size:12px;padding:3px 10px;border:1px solid currentColor;border-radius:999px;background:transparent;cursor:pointer;opacity:.85;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mdp-chip:hover{opacity:1;text-decoration:underline}
/* Embedded right details column (the frame owns the column track and border).
   position+z-index lift the preview above sibling plugins (e.g. the outline)
   that share the details column — kept below the frame's resize handle (z:2). */
.mdp-rail{position:relative;z-index:1;display:flex;flex-direction:column;min-width:0;height:100%;background:transparent;font-family:system-ui,sans-serif}
/* Drag handle on the rail's left edge: grab to resize the details column. */
.mdp-resizer{position:absolute;top:0;left:0;width:6px;height:100%;cursor:ew-resize;z-index:2;background:transparent}
.mdp-resizer:hover{background:rgba(255,255,255,.18)}
.mdp-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.04);flex:0 0 auto}
.mdp-title{font-family:ui-monospace,Consolas,monospace;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
.mdp-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.mdp-modes{display:flex;gap:4px}
.mdp-mode{background:none;border:1px solid rgba(255,255,255,.2);color:inherit;cursor:pointer;font-size:11px;padding:2px 8px;border-radius:6px}
.mdp-mode.on{background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.4)}
.mdp-btn{background:none;border:1px solid rgba(255,255,255,.2);color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:3px 7px;border-radius:6px;opacity:.85}
.mdp-btn:hover{opacity:1;border-color:rgba(255,255,255,.45)}
.mdp-close{background:none;border:none;color:inherit;cursor:pointer;font-size:14px;padding:2px 6px;opacity:.8}
.mdp-close:hover{opacity:1}
/* Full-viewport overlay mode: the rail escapes the details column entirely
   (the frame has no transform containing block, so position:fixed is unclipped). */
.mdp-rail.mdp-fullscreen{position:fixed;inset:0;z-index:1000;background:#1e1e22;min-width:0}
/* Floating comment input — anchored to the text selection (viewport-fixed). */
.mdp-popup{position:fixed;z-index:1100;width:280px;max-width:90vw;padding:10px;background:#23232a;border:1px solid rgba(255,255,255,.25);border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.5)}
.mdp-popup-sel{font-size:11.5px;opacity:.8;margin-bottom:6px;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,Consolas,monospace}
.mdp-popup-input{width:100%;box-sizing:border-box;min-height:48px;resize:vertical;margin:0;padding:7px 9px;font-family:ui-monospace,Consolas,"Microsoft YaHei",monospace;font-size:12.5px;line-height:1.6;color:inherit;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.15);border-radius:6px;outline:none}
.mdp-toast{padding:8px 12px;font-size:12px;color:#ffe08a;background:rgba(0,0,0,.4);border-bottom:1px solid rgba(255,255,255,.08);flex:0 0 auto}
.mdp-empty,.mdp-status{padding:16px;font-size:13px;opacity:.75}
.mdp-progress{position:sticky;top:0;z-index:1;padding:4px 12px;font-size:11px;opacity:.7;background:rgba(0,0,0,.35);border-bottom:1px solid rgba(255,255,255,.08)}
.mdp-content{flex:1;overflow:auto;margin:0;padding:12px 14px;font-family:ui-monospace,Consolas,"Microsoft YaHei",monospace;font-size:12.5px;line-height:1.7;white-space:pre-wrap;word-break:break-word}
.mdp-rendered{flex:1;overflow:auto;padding:14px 18px;font-size:13.5px;line-height:1.8}
.mdp-rendered h1,.mdp-rendered h2,.mdp-rendered h3,.mdp-rendered h4,.mdp-rendered h5,.mdp-rendered h6{margin:14px 0 8px;color:#fff;line-height:1.4}
.mdp-rendered h1{font-size:20px}
.mdp-rendered h2{font-size:17px}
.mdp-rendered h3{font-size:15px}
.mdp-rendered h4,.mdp-rendered h5,.mdp-rendered h6{font-size:13.5px}
.mdp-rendered p{margin:8px 0}
.mdp-rendered code{background:rgba(255,255,255,.12);padding:1px 5px;border-radius:4px;font-family:ui-monospace,Consolas,monospace;font-size:12px}
.mdp-rendered pre{background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:10px 12px;overflow:auto}
.mdp-rendered pre code{background:none;padding:0}
.mdp-rendered a{color:#7fb2ff}
.mdp-rendered blockquote{border-left:3px solid rgba(255,255,255,.3);margin:8px 0;padding:2px 12px;color:rgba(255,255,255,.75)}
.mdp-rendered ul,.mdp-rendered ol{margin:8px 0;padding-left:22px}
.mdp-rendered li{margin:3px 0}
.mdp-rendered hr{border:none;border-top:1px solid rgba(255,255,255,.2);margin:14px 0}
.mdp-rendered table{border-collapse:collapse;margin:10px 0;font-size:12.5px}
.mdp-rendered th,.mdp-rendered td{border:1px solid rgba(255,255,255,.2);padding:5px 10px;text-align:left}
.mdp-rendered th{background:rgba(255,255,255,.08)}
.mdp-error{flex:1;overflow:auto;padding:16px;font-size:13px;color:#ff8f8f}
.mdp-raw-actions{display:flex;gap:6px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.1);flex:0 0 auto}
.mdp-edit{flex:1;width:100%;resize:none;margin:0;padding:12px 14px;box-sizing:border-box;font-family:ui-monospace,Consolas,"Microsoft YaHei",monospace;font-size:12.5px;line-height:1.7;color:inherit;background:rgba(0,0,0,.25);border:none;outline:none;white-space:pre-wrap;word-break:break-word}
`
