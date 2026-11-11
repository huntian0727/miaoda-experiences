---
name: miaoda-build-assistant
description: 妙搭（Miaoda / aiforce.run）平台上搭建应用的全流程助手。核心能力是把代码改动真正落到预览沙箱并证明生效：代码已 push 但页面没变化、不想冷启动重启沙箱、需要确认线上跑的是不是最新版本、需要从飞书多维表取业务数据、需要自动化操作已登录的妙搭或预览页面、需要判断哪些事不能做。触发词：妙搭搭建助手, 妙搭, miaoda, miaoda-build-assistant, miaoda-cli, lark-cli apps, aiforce.run, 预览环境, 沙箱, sandbox, 冷启动, 部署, 部署不生效, 代码没更新, 改了没反应, HMR, write-files, dev-sync, sync-status, sync-debug, 多维表, bitable, open_id, 浏览器自动化, baas。
description_en: End-to-end assistant for building apps on Miaoda (aiforce.run). Core capability is landing code changes in the preview sandbox and proving they took effect without cold-restarting it (git push does not trigger a pull and the sandbox has no git credentials). Also covers sandbox diagnosis, Feishu Bitable access, browser automation of an already-logged-in session, and the platform's hard rules.
metadata:
  version: 0.4.0
agent_created: true
---

# 妙搭搭建助手

## 它管什么

| 场景 | 去哪一节 |
|------|---------|
| 改了代码，预览页没反应 | Step 1 落地 + Step 3 排障 |
| 不想每次冷启动重启沙箱 | 全文核心：免冷启动部署链路 |
| 不确定线上跑的是不是最新代码 | Step 2 验证 + `judgement.md` 判据强度表 |
| 要从飞书多维表取数、做人员对齐 | `references/platform-rules.md` |
| 需要操作已登录的妙搭/预览页面 | `references/browser-harness.md` |
| 判断什么不能碰 | 红线 |
| 怀疑某条经验已过时 | `references/deprecated-claims.md`（被推翻的结论清单） |

新踩的坑按 `references/iterate-this-skill.md` 沉淀回来。

## 一句话结论

妙搭沙箱**不会自动拉代码**，且沙箱内**没有 git 凭证**。所以 `git push` 之后预览页不会自己更新，`git fetch` 也拉不动。
在预览环境落地改动的最短路径是：**本地写好文件 → 借预览页自身的登录/CSRF 会话 POST 到 `/api/dev/write-files` → vite HMR / nest --watch 自动生效**，全程不重启沙箱、不需要人工干预。

## 环境事实（先读完这 7 条，能省掉一整天）

| # | 事实 | 后果 / 应对 |
|---|------|------------|
| 1 | 云端沙箱**不会**因 `git push` 而重新拉代码。`sync-status.head` 只是工作区当前 HEAD，`subject` 是最后一次提交的原文（可能是平台合并，也可能是普通业务提交），**不能用来判断来源** | 必须自己把文件内容送进去（见 `references/deploy-write-files.md`） |
| 2 | 沙箱 `git remote` 为空（实测 `remotes: []`）、无 `credential.helper`、无凭证文件；补上远端后 `git fetch` 报 `could not read Username ... terminal prompts disabled` | **彻底放弃靠 git 同步**，不要在这上面反复试 |
| 3 | 沙箱内有 `SANDBOX_ID`；预览环境 `NODE_ENV !== 'production'` | 可据此给运维接口做环境守卫（生产自动禁用） |
| 4 | 预览服务是 vite dev server + `nest --watch` | 改 `client/src/**` 秒级 HMR；改 `server/**` 或 `shared/**` 会自动重启，接口可能短暂 503（等 8–10s） |
| 5 | 预览页同源接口需要 `x-suda-csrf-token` 头（值取自 cookie `suda-csrf-token`），只带 cookie 会 403 | 所有 fetch 都要带这个头；见脚本实现 |
| 6 | `miaoda-cli`（app get/sync/pack/deploy）和 `lark-cli apps` 都**没有**重启或唤醒沙箱的能力；沙箱休眠时返回 `ErrorSandboxNotRunning` | CLI 与脚本都无法唤醒，只能人工在妙搭编辑器点一次「重启/预览」 |
| 7 | 沙箱工作区的 `dirty` 计数**不保证从 0 开始**（实测基线可能是 15） | 用「推送前后差值」判断，不要假设 0；`dirty` 只证明落盘，不证明内容 |

## 主流程

### Step 0 · 首次引导（只做一次，需要一次冷启动）

`/api/dev/write-files` 这个接口本身必须先进到沙箱里，所以**第一次**绕不过冷启动：

1. 把 `references/deploy-write-files.md` 里的 `DevSyncController` 落到 `server/modules/dev-sync/`，并注册到 `server/app.module.ts`（放在兜底路由模块之前）。
2. `git add -A && git commit -m "feat: add dev-sync" && git push origin sprint/default`。
3. 在妙搭编辑器里**手动重启一次沙箱**（这是唯一一次）。
4. 启动后 `GET /app/<app_id>/api/dev/sync-status` 返回 200 即装好。

之后所有改动都走 Step 1，不再需要冷启动。**唯一例外**：修改 `dev-sync` 接口自身（改接口实现、改白名单）时还得再冷启动一次。

### Step 1 · 落地改动

```bash
SKILL=".agents/skills/miaoda-build-assistant"   # 或本机安装路径

# 1) 在独立终端里常驻运行浏览器宿主（agent 用后台任务启动，别用 & 挂到当前 shell 上）
node "$SKILL/scripts/chrome_host.cjs"

# 2) 推送改动（自动切页、写完等 HMR、结束回原页面）
node "$SKILL/scripts/push_files.cjs" \
  --base app_xxx --root . \
  client/src/pages/foo/Foo.tsx
```

- `--base` 接受三种写法：完整 URL、路径（`/app/app_xxx`）、或**只给 `app_id`**。
  在 Git Bash / MSYS 下**推荐直接给 `app_id`**——以 `/` 开头的参数会被 shell 转成 Windows 路径（`/app/x` → `C:/Program Files/.../app/x`），脚本会直接报错提醒。
- 成功时接口返回 **HTTP 201**（不是 200），响应体 `written[]` 非空、`skipped[]` 为空。
- 脚本会先把页面切到同源 JSON 页（`/api/dev/sync-status`）再投递，避免写文件触发的整页 reload 打断 `page.evaluate`；**结束后自动回到原页面**（`--no-restore` 可关闭）。
- **推送前必须**：本地文件已经 `git commit`。`write-files` 只让改动在预览里生效，不持久化；沙箱重启会重新 clone，未 push 的内容会丢。

### Step 2 · 验证（不要只看截图，要看数据）

三层验证，从便宜到贵：

1. **`sync-status`**：`dirty` 相对推送前上升，证明文件真的落到了工作区磁盘。**先记基线**，基线可能是 15 而不是 0。
2. **模块内容探测**：`GET /app/<app_id>/client/src/<file>?t=<ts>` 返回 **vite 转换后的模块代码**（不是原始源码），在里面 grep 你新加的标识符（class 名、常量名、中文字面量）。命中 = 沙箱正在服务新代码。脚本 `probe.cjs` 已封装，并会先核对「这个标记在本地文件里到底存不存在」。
3. **DOM/计算样式**：`send.cjs <id> eval <js>` 读 `getComputedStyle`、`getBoundingClientRect`，验证真实渲染效果。

> 截图只能证明「看起来对」；标记命中才能证明「代码真的换了」。**模块长度变化不能当证据**，判据强度见 `references/judgement.md`。

### Step 3 · 排障顺序

按这个顺序查，不要跳步：

1. 接口 403 → 忘了 `x-suda-csrf-token` 头。
2. 接口 404 → 控制器没注册进 `app.module.ts`，或 `dev-sync` 版本还是旧的（需冷启动）。
3. 接口 201 但页面没变 → 页面没重新挂载（HMR 对某些模块热更新失败），强制 `goto` 刷新再看。
4. 提示沙箱休眠（`ErrorSandboxNotRunning`）→ 只能人工在妙搭编辑器点「重启/预览」。
5. 页面数据为空 / 列表 0 条 → 沙箱刚重启，后端还在拉外部数据，等 20–30s 再看。
6. 改了 `server/**` 立刻请求 → 503 是重启中的正常现象，等 10s。

更多诊断手段见 `references/sandbox-diagnosis.md`。

## 红线

- **不要启用妙搭自带的 AI 能力**（如平台内置模型调用、AI 生成页面），一律用外部 API。
- **不要调用 `apps +release-create` 之类上线命令**。预览环境和生产是两条线，上线必须由人显式批准。
- 运维接口**必须在生产环境自动禁用**（`NODE_ENV === 'production'` 直接 403），且限制可写目录与扩展名。
- 只改本应用的 `client/src/`、`server/`、`shared/`，不碰 `node_modules`、`.env`、平台生成物。

细节见 `references/platform-rules.md`。

## 脚本清单

| 脚本 | 作用 | 关键点 |
|------|------|--------|
| `scripts/chrome_host.cjs` | 常驻浏览器宿主，通过 CDP 附着已登录的 Chrome，轮询 `cmds.jsonl` 执行命令 | 持久化 profile 保存登录态；`channel: 'chrome'`；**单实例锁** |
| `scripts/send.cjs` | 向宿主投递一条命令并等结果（`goto`/`eval`/`click`/`text`/`shot` …） | 命令与结果都走 jsonl 文件，跨进程通信 |
| `scripts/push_files.cjs` | 读本地文件 → POST `/api/dev/write-files` → 等 HMR → 回原页面 | 主力部署工具；`--no-restore` 关闭回退 |
| `scripts/probe.cjs` | 只读探测：`sync-status` + 模块标记 grep + 本地标记预检 | 判断「线上是不是新版本」 |
| `scripts/install.cjs` | 把技能同步到目标 skills 目录（默认 `~/.workbuddy/skills`） | 装完需重开会话才进技能列表 |

运行时目录默认 `%TMP%/miaoda-auto`，可用 `MIAODA_AUTO_DIR` 覆盖。

## 安装

本仓库的 `skills/miaoda-build-assistant/` 是唯一真相，三种用法：

1. **随项目走**（推荐）：复制到目标妙搭项目的 `.agents/skills/miaoda-build-assistant/`，任何在该项目里工作的 agent 都能发现。
2. **装成本机用户级**：`node skills/miaoda-build-assistant/scripts/install.cjs`（默认 `~/.workbuddy/skills`）。
3. **用发布包**：解压 `packages/miaoda-build-assistant-<version>.zip` 到对应 skills 目录。

技能自包含（仅依赖 Node ≥22、Git 与 playwright），无 npm 依赖。

## 经验投稿

异常、成功方法与改进讨论走本仓库 Issues（公开可读，普通 GitHub 账号即可提交），结构化字段见 `schemas/experience.schema.json`。
技能侧不内置自动归档：记录由人或 agent 起草后经人确认提交；未经审查的记录一律按待验证参考处理。

## 已知局限

- 服务端文件（`server/**`）没有等价的「取模块内容」校验手段，只能靠 `dirty` + 接口行为验证。
- `write-files` 只能写/改，**不能删除文件**；靠它清理临时文件行不通。
- 首次安装 `dev-sync` 仍需要一次冷启动（鸡生蛋问题）。
- 沙箱休眠时脚本与 CLI 都无法唤醒，必须人工在妙搭编辑器操作。
- 只在单项目、单预览域名下长期验证过；多项目并发选页、真实 git 冲突、断网场景未验证。

## 参考文档

- `references/deploy-write-files.md` — `write-files` 接口契约 + 服务端参考实现（含路径/扩展名白名单与生产守卫）
- `references/sandbox-diagnosis.md` — git 为什么不通、诊断接口、版本核对技巧、常见现象对照表
- `references/judgement.md` — 各判据的证据强度与失效场景（谁能证明什么）
- `references/deprecated-claims.md` — 已被实测推翻的结论，避免旧经验回潮
- `references/browser-harness.md` — 浏览器自动化宿主的用法与踩坑
- `references/platform-rules.md` — 平台约定与红线
- `references/iterate-this-skill.md` — 本技能自身的迭代方式
