# 不重启沙箱也能把改动落到预览环境

| | |
|---|---|
| 日期 | 2026-11-06 |
| 类型 | technique |
| 状态 | 已验证 |
| 涉及 | deploy |
| 复核 | 2026-11-11 |

## 背景

妙搭预览环境跑 `vite dev server` + `nest --watch`，两者都监听文件变更。理论上只要文件内容变了就会自动生效，问题只在「怎么把内容写进沙箱」。

## 现象

`git push` 之后预览页没有变化。等几分钟、刷新、重开编辑器都不变。编辑器里手动「重启」才有反应，但每次改动都重启，一轮迭代就散了。

## 试过但没用

| 做法 | 结果 |
|---|---|
| `git push` 后等沙箱自动 pull | 不会发生。HEAD 是平台侧合并出来的，不是沙箱拉的 |
| 沙箱内 `git fetch` | `could not read Username ... terminal prompts disabled`，见 [git-sync-does-not-work](2026-11-11-git-sync-does-not-work.md) |
| `miaoda-cli app sync` / `deploy` | 走打包上传，不是热更新，且会覆盖工作区 |
| 编辑器里手动重启 | 能用，但要人工，且重启后未 commit 的改动全丢 |

## 结论

在应用里加一个只能在预览环境使用的写文件接口，前端借预览页自身的登录态与 CSRF 调用它：

```
本地文件 → POST /api/dev/write-files → 写工作区磁盘 → vite HMR / nest --watch 生效
```

接口契约与服务端实现见 [`reference/deploy.md`](../skills/miaoda-build-assistant/reference/deploy.md)，可直接复制。

调用方用 `scripts/push.cjs`：

```bash
node scripts/push.cjs --base <app_id> --root . client/src/pages/foo/Foo.tsx
```

## 证据

- 写入 23084 bytes 的组件文件后**不刷新页面**，5 秒内该元素的 `getComputedStyle().color` 从旧色变为新色。
- 同一时刻 `git status --porcelain` 从 0 行变为 1 行，证明内容真的落到工作区磁盘。
- 2026-11-11 复测：返回 `HTTP 201`、`written` 1 个、`dirty` 基线不变（同内容重写），浏览器自动回到原页面。

## 适用边界

- 服务端文件（`server/**`、`shared/**`）会触发 `nest --watch` 重启，接口可能短暂 503，等 8–10s；这类改动**没有**等价的「读模块内容」验证手段。
- 接口只能写/改，**不能删**文件。
- 首次安装该接口仍需一次冷启动（鸡生蛋）。
- 只在 Windows + 单项目下长期验证过。

## 复核方式

```bash
node scripts/probe.cjs --base <app_id> --root . --file client/src/index.tsx --marker createRoot
```

能返回 `syncStatus` 与模块内容，说明接口与链路都在；标记命中说明沙箱在服务该文件。
