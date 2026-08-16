# dsh-md-preview

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 的页内 Markdown 文件预览插件。

对话里每条完成的回复底部，会自动生成该回复提到的文件 chips（`.md`、`.txt`、`.py`、`.json` 等文本文件）；点击 chip，页面右侧的嵌入式详情列直接预览文件内容（对话列自动收缩，随时可折叠/展开）——支持**渲染模式**（自带迷你 Markdown 渲染器：标题/粗斜体/代码块/列表/引用/表格/链接）与**原文模式**切换。

## 功能

- 回复尾部自动提取文件引用并生成可点击 chips（每次最多 24 个，去重）
- 嵌入式右侧预览列（复用框架 details 列）：渲染/原文切换、路径标题、错误提示、超限保护（>40 万字拒绝），可随时折叠
- Host 端统一走 DSH Connection RPC（`/api` 通道 `mdp/read` 端点），文件解析支持多基准回退（客户端工作区根优先）
- 信任策略：`loopback` authority，仅本机回环页面可调用读取
- 不依赖第三方 Markdown 库，渲染器为自写最小实现

## 安装（在 DSH 部署中）

插件包需要同时挂载 Host 半（Cordis 插件）与 Client 半（Web 插件）。

1. 安装包到部署目录：

   ```bash
   cd <your-deepseek-harness-deployment>
   pnpm add dsh-md-preview
   ```

2. 在部署的 Host 组合（`cordis.yml`）中添加一行插件引用，例如：

   ```yaml
   plugins:
     dsh-md-preview: {}
   ```

3. 重新构建 Web 产物（或按部署的 client 插件扫描机制触发重建），刷新页面。

4. 确认：部署的 `dsh.client` 扫描会拾取带 `"dsh": { "client": {...} }` 清单的包；本包已声明。

> 依赖约束：需 DSH Web 运行时支持 `window.__ModuleLoader__` 插件协议与 `@deepseek-ai/dsh-client-*` 系列包（`0.0.1-rc.5` / `0.1.0-rc.5` / `0.1.0-rc.6` 均兼容，代码按 rc.5 运行时的链槽契约编写）。

## 开发

```bash
pnpm install
pnpm build        # 产出 lib/index.js（Host）+ lib/client.js（Client）
```

产物 `lib/client.js` 以 DSH 模块加载协议打包（`window.__ModuleLoader__.load({ id, factory })`），平台模块（react、@deepseek-ai/cordis、slots 等）保持 external，由运行时模块表提供。

## 工作原理

- **Client**（`src/client/index.ts`）：注入 `slots`/`connection`；在 `conversation.chat.turnTail` 链槽注册 chips（从会话快照按 `seq` 提取消息文本，正则识别带路径的文本文件引用）；在 `shell.overlay` 注册预览面板；样式以插件属主 `<style data-plugin>` 注入并在卸载时移除。
- **Host**（`src/index.ts`）：通过 `ctx.inject(['connection'])` 在 `/api` 通道拦截 `mdp/read` 端点，经 `fs` 服务读取文件（扩展名白名单、大小上限），返回 `RpcResult`。
- **工作区解析**：Client 用 `useSession`/`useWorkspaces` 计算当前工作区根，拼绝对路径下发；Host 侧另有默认基准、`sandboxPolicy.workspaceRoot`、`workspaceRegistry` 等回退。

## 隐私与信任

预览只在当前部署内读取工作区文件，读取端点以 `loopback` authority 注册；插件不含任何网络上报。

## License

[MIT](./LICENSE)

> 非 DeepSeek 官方项目，与 DeepSeek 无隶属关系。
