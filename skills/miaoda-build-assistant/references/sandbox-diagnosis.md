# 沙箱诊断与版本核对

## 症状 → 结论对照表

| 现象 | 最可能的原因 | 处置 |
|------|------------|------|
| 接口 403 `csrf token not found in header` | 只带了 cookie，没带 `x-suda-csrf-token` | 从 cookie 读 `suda-csrf-token` 塞进请求头 |
| 接口 404 | `DevSyncModule` 没注册，或沙箱里还是旧构建 | 检查 `app.module.ts`；必要时冷启动一次 |
| 返回 `ErrorSandboxNotRunning` / `biz_status:toStart` | 沙箱休眠了 | CLI 与脚本都唤不醒，人工在妙搭编辑器点「重启/预览」 |
| `write-files` 201 但 `written` 为空 | 路径不在白名单 / 扩展名不合法 / 缺 `content` | 看响应里的 `skipped[].reason` |
| `write-files` 201、`written` 有内容，页面没变 | HMR 未生效或页面没重新挂载 | `probe.cjs` 验证模块内容；再 `goto` 刷新 |
| `probe.cjs` 报「标记不可用」 | 标记在被探文件里根本不存在（选错标记/选错文件） | 换成该文件真实存在的标识符；别把它当版本结论 |
| 宿主提示「已有宿主机在运行（pid N）」 | 单实例锁生效，旧宿主还在 | 复用该宿主；确需重启先 `taskkill /PID N /F` |
| `send.cjs` 报 `Target page, context or browser has been closed` | 两个宿主抢同一份 jsonl，命令被重复消费 | 确认只有一个宿主；0.3.0 起由锁拦住 |
| 改 `server/**` 后接口 503 | `nest --watch` 正在重启 | 等 8–10s 重试，不是错误 |
| 页面能开但列表 0 条 / 分组 0 | 沙箱刚冷启动，后端还在拉外部数据 | 等 20–30s，别急着改代码 |
| `git fetch` 报 `could not read Username` | 沙箱无凭证 | 放弃 git 路线，改用 `write-files` |
| `git fetch` 报 `'origin' does not appear to be a git repository` | 沙箱工作区没有远端（实测 `remotes: []`） | 补远端也没用（无凭证），只是让报错更清楚 |

## 诊断命令

全部在预览页上下文里执行（浏览器宿主已就位时最省事）：

```bash
# 只读快照
node scripts/send.cjs s1 eval <(echo '
(async () => {
  const ck = (document.cookie.match(/suda-csrf-token=([^;]+)/) || [])[1] || "";
  const r = await fetch("/app/<app_id>/api/dev/sync-status", { headers: { "x-suda-csrf-token": ck } });
  return JSON.stringify({ status: r.status, body: await r.text() });
})()')
```

典型返回：

```json
{ "branch": "sprint/default",
  "head": "65870e9c32bdc4d592c33754701738b55794662e",
  "subject": "合并远端分支并修复启动失败",
  "dirty": 15, "cwd": "/home/gem/workspace/code", "remotes": [] }
```

- `subject` 是 `git log -1 --pretty=%s` 的原文，**与「是否平台合并」无关**，不要从它推断来源（旧版此处结论已被推翻，见 `deprecated-claims.md` 第 2 条）。
- `dirty` 是你验证落盘的计数器。**推送前记一次基线**，再比较推送后的值；基线不保证是 0（上面这份 2026-11-11 的实测基线就是 15）。
- `remotes: []` → 沙箱没有远端（默认状态）。`sync-code` 会自动补 `origin`，但补了也拉不动。

## git 路线为什么走不通（证据链）

1. `git remote` 为空 → 沙箱 clone 时没留远端。
2. 补 `git remote add origin <miaoda-git 地址>` 后 `git fetch` 报：
   ```
   fatal: could not read Username for 'https://miaoda-git.feishu.cn': terminal prompts disabled
   ```
   （`GIT_TERMINAL_PROMPT=0` 是我们故意设的，为了让失败立刻可见而不是卡住）
3. `git config --get credential.helper` 为空 → 沙箱没有任何凭证助手。
4. 环境变量里也没有 `GIT_TOKEN` 一类的东西（`sync-debug` 只列名字，不列值）。
5. 本地能 push，是因为凭证在 **Windows 凭据管理器**（`helper = manager`），`git credential fill` 也取不到明文，无法搬运。

**结论**：不要再花时间在 git 同步上。`sync-code` 接口保留，等平台哪天配好凭证再用。

## 版本核对：线上跑的到底是不是最新代码

三层证据，从强到弱：

### 1. 服务端源码 grep（最强）

```
GET /app/<app_id>/client/src/<任意前端文件>?t=<Date.now()>
```

返回的是 **vite 转换后的模块内容**（不是原始 .tsx 源码），首行形如：

```
import { createHotContext as __vite__createHotContext } from "/app/app_xxx/@vite/client"
```

在里面搜你刚加的**特征字符串**（常量名 / className / 中文字面量）。命中 = 沙箱正服务新代码。
`?t=` 必带，避免命中旧缓存。`probe.cjs` 已封装这一层，并会先在**本地同名文件**里核对标记是否存在：

- 本地也没有这个标记 → 输出「⚠️ 标记不可用」，本次结果**不作版本结论**（这是选错标记，不是旧代码）。
- 本地有、线上没有 → 「❌ 线上可能还是旧代码」。

真实反例：旧文档的自检示例是 `--file client/src/app.tsx --marker createRoot`，但 `createRoot` 写在 `client/src/index.tsx`，
按示例执行永远是「缺失」。**示例里的标记也要先核对文件**。

> 只对 `client/src/**` 有效。服务端文件不会被 vite 服务，没有等价手段，只能靠 `dirty` + 接口行为验证。

### 2. 工作区 dirty 计数

`sync-status.dirty` 相对基线上升，证明文件**真的写到了磁盘**（而不是请求被吞了）。
注意两点：基线可能不是 0（实测 15）；沙箱重启会重新克隆工作区，历史改动一并丢失——所以**重启后必须重新推一遍**。

### 3. 运行时行为

读 `getComputedStyle` / `getBoundingClientRect` / 接口响应体。这是唯一能证明「功能正确」的一层，前两层只证明「代码对了」。

### 不要用模块长度当证据

vite 转换产物里 import 的 URL 带 `?t=<timestamp>`，**同内容重写长度也会变**（实测 8660 → 8764，本地 md5 未变）。
长度只能当「请求确实落地了」的旁证。完整判据强度表见 `judgement.md`。

## 兜底：真的需要冷启动时

以下两种情况绕不过：

- 第一次安装 `dev-sync` 接口（鸡生蛋问题）
- 修改 `dev-sync` 自身（白名单、守卫逻辑）

做法：`git push` 后在妙搭编辑器里手动「重启」。重启后：

1. 等 20–30s（后端在拉外部数据，太早看会得到空列表）
2. 重新执行一次 `push_files.cjs`——**重启会丢掉工作区的未提交改动**

## 一个容易踩的坑：沙箱工作区是「每次都重新 clone」

冷启动 = 重新 clone + `npm install`。这意味着：

- 你没 push 的本地改动不会存在
- 你通过 `write-files` 推进去但没 push 的改动也会消失

所以**永远先 commit + push，再 `push_files`**。push 是「持久化」，`write-files` 是「让它在预览里立刻生效」。
