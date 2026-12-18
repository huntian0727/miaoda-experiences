# 验证与排障

## 判据强度

每个信号都在「看起来成功」，证明力差得很远。按这张表选证据。

| 判据 | 能证明 | 不能证明 | 什么时候失效 |
|---|---|---|---|
| HTTP 201 + `written[]` 非空 | 服务端收下请求、文件已写盘 | 页面已更新、代码已生效 | 写的是未被引用的文件或生成物 |
| `dirty` 相对基线上升 | 磁盘上确实多了改动 | 改的是你要的那份、内容正确 | 基线不为 0；平台预置改动也计入 |
| 模块长度变化 | 请求落地的旁证 | 内容真的变了 | **同内容重写也可能变、也可能不变**（实测 8660 → 8764；另一次 8764 → 8764） |
| 模块内 grep 到特征字符串 | 沙箱在服务含该标识符的代码 | 业务逻辑对、后端也更新了 | 标记选错 → 假阴性；标记是通用词 → 恒真 |
| DOM / `getComputedStyle` | 用户真能看到这个效果 | 后端数据对 | 浏览器停在 JSON 页；页面没重新挂载 |
| 截图 | 版式看起来对 | 颜色、尺寸、数据准确 | 肉眼、缩放、缓存 |
| 接口响应体 | 后端行为对 | 前端渲染对 | 前端缓存、打到旧版本 |

结论：**证明代码生效用标记命中；证明功能正确要读接口响应体 + DOM 计算样式；截图只当存档。**

## 标记怎么选

1. 取被改文件里**真实存在**的标识符：新加的常量名、className、中文字面量，比通用词好。
2. 一次探两个：一个改前没有（证明换新了）、一个一直有（证明探的是同一个文件）。
3. `probe.cjs` 会先核对本地文件，缺标记时输出「⚠️ 标记不可用」，不会误报成旧代码。
4. 反例：`client/src/app.tsx` 里搜 `createRoot` 永远不命中，它在 `client/src/index.tsx`。

## 症状对照表

| 现象 | 原因 | 处置 |
|---|---|---|
| 403 `csrf token not found in header` | 只带 cookie，没带 `x-suda-csrf-token` | 从 cookie 读 token 塞进请求头 |
| 200 但为 HTML | 站点壳或登录页 | 核对域名、路径与重定向，使用完整预览 URL |
| 404 | `DevSyncModule` 没注册，或沙箱里还是旧构建 | 检查 `app.module.ts`；必要时冷启动一次 |
| `ErrorSandboxNotRunning` / `biz_status:toStart` | 沙箱休眠 | 脚本唤不醒，人工在妙搭编辑器点「重启/预览」 |
| 201 但 `written` 为空 | 路径不在白名单 / 扩展名不合规 / 缺 `content` | 看 `skipped[].reason` |
| 201、`written` 有内容，页面没变 | HMR 没生效或页面没重新挂载 | `probe.cjs` 查标记；再 `goto` 强刷 |
| 标记全部缺失，但本地也没有 | 选错标记 | 换真实标识符；不要当版本结论 |
| 改 `server/**` 后接口 503 | `nest --watch` 正在重启 | 等 8–10s，不是故障 |
| 页面能开但列表 0 条 | 冷启动后后端还在拉外部数据 | 等 20–30s 再看 |
| 宿主提示「已有宿主在运行（pid N）」 | 单实例锁生效 | 复用该宿主；重启先 `kill N` |
| `Target page, context or browser has been closed` | 两个宿主抢同一份 jsonl | 确认只有一个宿主 |
| `git fetch` 报 `could not read Username` | 沙箱无凭证 | 放弃 git 路线 |

## 版本核对的原理

```
GET /app/<app_id>/client/src/<file>?t=<Date.now()>
```

返回的是 **vite 转换后的模块**（首行含 `__vite__createHotContext`），不是原始源码。
在里面搜特征字符串，命中即说明沙箱正在服务这份代码。`?t=` 必带，否则可能命中缓存。

只对 `client/src/**` 有效：服务端文件不经 vite，没有等价手段。

## 冷启动的两种必要场景

- 第一次安装 `dev-sync`（鸡生蛋）
- 修改 `dev-sync` 自身（实现、白名单、守卫）

重启前确认入口代码已进入工作区，重启后检查状态 JSON 与模块标记。若仍是旧版，核对源和写入回执。不要依赖重启自动拉取，也不要无条件覆盖工作区。

## 浏览器宿主

从 1.0.0 升级时先停止旧宿主，再启动新版。默认目录从系统临时目录改到用户主目录，避免 IDE 与终端使用不同的 TMP/TEMP。自定义目录请在两个进程使用同一绝对路径。宿主日志中的 runtime 应与超时提示一致。命令队列包含代码，目录仅供当前用户使用，勿提交或分享。

每次投递自动附加唯一编号，调用方可复用显示编号。超时不代表未执行，写操作重试前先查结果。登录失效时重新登录。

| 环境变量 | 默认 | 作用 |
|---|---|---|
| `MIAODA_AUTO_DIR` | `~/.miaoda-auto` | 命令、结果、日志、截图 |
| `MIAODA_CHROME_PROFILE` | `~/.miaoda-auto-chrome` | 登录态目录 |
| `MIAODA_PAGE_MATCH` | `miaoda.feishu.cn,aiforce.run` | 选页优先级 |
| `PLAYWRIGHT_MODULE` | 自动探测 | playwright 安装位置 |

投递命令：

```bash
node scripts/send.cjs <id> eval /tmp/probe.js     # eval 必须传文件路径
node scripts/send.cjs <id> shot screenshot-name   # 截图落到运行时目录
```

坑：

- 必须 `channel: 'chrome'`。playwright 自带 chromium 常常没下载，本机 Chrome 反而稳。
- `eval` 的返回值必须可 JSON 序列化；统一 `JSON.stringify` 成字符串。
- `goto` 的 `load` 只保证 load 事件，SPA 数据是异步的：要么 `wait 3000`，要么在 eval 里轮询。
- HMR 不等于重新挂载。验证数据层要 `goto` 强刷，`useEffect` 里的拉取才会重跑。
- `getComputedStyle().color` 可能返回 `oklch(...)`，别写死 `rgb` 比较。
- 多标签页同域时选页可能选错，用 `goto` 强制到目标页。
