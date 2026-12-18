---
name: miaoda-build-assistant
description: 妙搭（Miaoda / aiforce.run）上搭建与调试应用。核心能力是把本地改动真正落到预览沙箱并证明生效：代码 push 了但页面没变化、不想冷启动重启沙箱、要确认线上跑的是不是最新代码、要从飞书多维表取数、要操作已登录的妙搭页面、要判断哪些事不能做。也用于排查预览错源、通知误发、托管 PostgreSQL 对账失败和看板缓存串数据。触发词：妙搭, 妙搭搭建助手, miaoda, miaoda-build-assistant, aiforce.run, 预览环境, 沙箱, sandbox, 冷启动, 部署不生效, 代码没更新, 改了没反应, HMR, write-files, dev-sync, sync-status, 多维表, bitable, open_id, 浏览器自动化, baas。
metadata:
  description_en: Build and debug apps on Miaoda (aiforce.run). Lands local changes in the preview sandbox and proves they took effect without restarting it, because git push does not trigger a pull and the sandbox has no git credentials. Also covers sandbox diagnosis, Feishu Bitable access, browser automation of a logged-in session, and the platform's hard rules.
  version: 1.1.0
---

# 妙搭搭建助手

先分清目标是预览工作区还是已发布应用。Git 提交、沙箱写入、浏览器实际加载、生产发布是四个独立结果。只报告有证据的部分。

## 什么时候用

| 你遇到的情况 | 看这里 |
|---|---|
| 改了代码，预览页没反应 | Step 2 + Step 3 |
| 每次都要重启沙箱才能看到改动 | Step 1（装一次，之后不用再重启） |
| 不确定线上跑的是不是最新代码 | Step 3 |
| 要从飞书多维表取数、按人/部门对齐 | `reference/platform.md` |
| 需要操作已登录的妙搭或预览页面 | `scripts/host.cjs` + `reference/verify.md` |
| 版本不同步、对账异常、缓存失效、通知实发 | [构建与验收清单](reference/engineering.md) |
| 判断什么不能碰 | 红线 |

## 已观察到的沙箱行为（平台变更后复核）

1. **`git push` 不会让沙箱拉代码。** HEAD 是平台侧合并出来的，`sync-status.subject` 只是最后一次提交的说明，不能用来推断来源。
2. **沙箱里没有 git 凭证。** `git remote` 为空，补上远端后 `fetch` 报 `could not read Username ... terminal prompts disabled`。别再花时间在这条路上。
3. **预览是 `vite dev server` + `nest --watch`。** 改 `client/src/**` 是秒级 HMR；改 `server/**` 或 `shared/**` 会重启，接口短暂 503，等 8–10s。
4. **同源接口要 CSRF 头。** `x-suda-csrf-token`，值取自 cookie `suda-csrf-token`；只带 cookie 会 403。
5. **唤醒沙箱只能靠人。** `miaoda-cli` 与 `lark-cli` 都没有重启/唤醒能力，脚本也没有；沙箱休眠时接口返回 `ErrorSandboxNotRunning`。

## Step 1 · 首次安装（只做一次，需要一次冷启动）

这套能力要在沙箱里先存在一个接口，所以第一次绕不过冷启动：

1. 把 `reference/deploy.md` 里的 `DevSyncController` 放到 `server/modules/dev-sync/`，注册进 `server/app.module.ts`（放在兜底路由模块之前）。
2. 按项目授权流程提交相关文件并同步到预览工作区。仅推 Git 或重启都不能证明沙箱拿到了新文件。
3. 确认工作区已有代码后按需冷启动。读取 `GET /app/<app_id>/api/dev/sync-status`，核对 JSON 的 branch、head；登录页也可能返回 200。生产必须拒绝开发接口。

## Step 2 · 落地改动

```bash
SKILL=".agents/skills/miaoda-build-assistant"   # 或用户级安装路径

# PREVIEW_URL 设为编辑器实际打开的完整预览 URL。另开终端执行推送。
# 1) 常驻浏览器宿主（用已登录的 Chrome；agent 请用后台任务启动）
node "$SKILL/scripts/host.cjs"

# 2) 推送（自动切页、等生效、回原页面）
node "$SKILL/scripts/push.cjs" --base "$PREVIEW_URL" --root . client/src/pages/foo/Foo.tsx
```

- 推荐完整 HTTPS 预览 URL，可包含业务路由。只传 app_id 时，宿主必须已在该应用。多标签页先核对 `send.cjs check url`，必要时用 MIAODA_PAGE_MATCH 指定目标域名。
- 先用 `--dry-run` 检查本地文件清单。正式投递切到同源状态页，结束回到业务页（跨源时回目标入口）。路径不符、跳过或缺少文件均视为失败。部分文件可能已经写入，按回执核对后再补推。
- 写入工作区不更新 Git。重启后重新探测标记，不假定一定保留或一定重新克隆。

## Step 3 · 验证

```bash
node "$SKILL/scripts/probe.cjs" --base "$PREVIEW_URL" --root . \
  --file client/src/pages/foo/Foo.tsx --marker <本次新增的标识符>
```

每个文件至少给一个非空标记。错源、重定向、HTML、请求失败都不能判断版本。仅查状态不验证模块。

| 输出 | 含义 |
|---|---|
| ✅ 标记全部命中 | 仅证明被探测的预览模块含该标记 |
| ❌ 标记本地有、线上缺失 | 先排除编译移除标记，再检查预览是否落后 |
| ⚠️ 标记不可用 | 标记在被探文件里根本不存在——选错了，不是版本问题 |

DOM 与样式验证：`node "$SKILL/scripts/send.cjs" <id> eval <js文件>`，读 `getComputedStyle` / `getBoundingClientRect`。
截图只当存档，不能当判据。

## 别再试这些

都是实测排除的，细节与证据见 `experiences/`：

| 做法 | 为什么不行 |
|---|---|
| 沙箱内 `git fetch` / 指望自动 pull | 无凭证、无远端 |
| `miaoda-cli app sync` / `deploy` | 打包上传，不是热更新，会覆盖工作区 |
| 看模块长度判断是否更新 | 同内容重写长度可能变也可能不变，两个方向都不可靠 |
| 看 `dirty` 是否为 0 判断落盘 | 基线可能不是 0，要用差值 |
| 推完直接在业务页读 DOM | 恢复页面失败时可能停在 JSON 页，读到空 DOM 且不报错 |
| 跑两个宿主 | 抢同一份 jsonl，命令被重复消费 |

## 红线

- 不用妙搭自带 AI 能力（内置模型、AI 生成页），需要模型就接外部 API。
- 不执行上线/发布命令（`apps +release-create` 之类）。预览与生产是两条线，上线必须由人批准。
- 任何 `api/dev/*` 接口必须在 `NODE_ENV === 'production'` 时 403，并限制可写目录与扩展名。
- 只写本应用的 `client/src/`、`server/`、`shared/`；不碰 `node_modules`、`.env`、平台生成物。

## 脚本

| 脚本 | 作用 |
|---|---|
| `scripts/host.cjs` | 常驻宿主：本机 Chrome + 持久化 profile，保住登录态；单实例锁 |
| `scripts/send.cjs` | 投递一条命令（`goto`/`eval`/`click`/`text`/`shot`…）并等结果 |
| `scripts/push.cjs` | 写文件进沙箱 → 等生效 → 回原页面 |
| `scripts/probe.cjs` | 只读：沙箱状态 + 标记命中 + 本地标记预检 |
| `scripts/install.cjs` | 同步到目标 skills 目录（默认 `~/.workbuddy/skills`） |
| `scripts/lib.cjs` | 纯函数：base 归一化、标记预检（被单测覆盖） |

## 已知局限

- 服务端文件没有「取模块内容」这种等价校验，只能靠接口行为判断。
- `write-files` 只能写/改，不能删文件。
- 首次安装仍需一次冷启动；沙箱休眠时脚本唤不醒。
- 只在 Windows + 单项目 + 单预览域名下长期验证过；多项目并发、git 冲突、断网未验证。

## 参考

- `reference/deploy.md` — `write-files` 契约、服务端实现、安全守卫
- `reference/verify.md` — 判据强度、排障对照、浏览器宿主细节
- `reference/platform.md` — 环境区分、红线、飞书多维表、平台自带技能
