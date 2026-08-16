/** Stylesheet injected into the page as a `<style data-plugin>` tag. */
export const styles = `
.mdp-tail{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 0}
.mdp-tail-label{font-size:12px;opacity:.7}
.mdp-chip{font-family:ui-monospace,Consolas,monospace;font-size:12px;padding:3px 10px;border:1px solid currentColor;border-radius:999px;background:transparent;cursor:pointer;opacity:.85;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mdp-chip:hover{opacity:1;text-decoration:underline}
.mdp-overlay{position:fixed;right:14px;top:70px;bottom:40px;width:620px;max-width:calc(100vw - 28px);display:flex;flex-direction:column;z-index:9999;pointer-events:auto;font-family:system-ui,sans-serif}
.mdp-panel{display:flex;flex-direction:column;min-height:0;flex:1;background:#1e2127;color:#d8dce2;border:1px solid rgba(255,255,255,.12);border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.45);overflow:hidden}
.mdp-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.04)}
.mdp-title{font-family:ui-monospace,Consolas,monospace;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
.mdp-modes{display:flex;gap:4px}
.mdp-mode{background:none;border:1px solid rgba(255,255,255,.2);color:inherit;cursor:pointer;font-size:11px;padding:2px 8px;border-radius:6px}
.mdp-mode.on{background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.4)}
.mdp-close{background:none;border:none;color:inherit;cursor:pointer;font-size:14px;padding:2px 6px}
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
.mdp-status,.mdp-error{padding:16px;font-size:13px}
.mdp-error{color:#ff8f8f}
`
