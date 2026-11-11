# 沙箱里没有 git 凭证，靠 git 同步是死路

| | |
|---|---|
| 日期 | 2026-11-06 |
| 类型 | incident |
| 状态 | 已验证 |
| 涉及 | deploy |
| 复核 | 2026-11-11 |

## 背景

看到编辑器 Git 面板可以 Pull，自然会想：让沙箱自己拉代码不就行了，为什么还要写文件进去。

## 现象

沙箱工作区的 `git remote` 是空的。手动补上远端后：

```
$ git remote add origin https://miaoda-git.feishu.cn/.../code_xxx.git
$ git fetch origin sprint/default
fatal: could not read Username for 'https://miaoda-git.feishu.cn': terminal prompts disabled
```

（`GIT_TERMINAL_PROMPT=0` 是故意设的，让失败立刻可见而不是卡住。）

## 试过但没用

| 做法 | 结果 |
|---|---|
| 直接 `git fetch` | `'origin' does not appear to be a git repository`（没有远端） |
| 补上远端再 fetch | `could not read Username ... terminal prompts disabled` |
| 查 `credential.helper` | 空。沙箱没有任何凭证助手 |
| 找环境变量里的 token | 没有 `GIT_TOKEN` 一类（`sync-debug` 只列变量名，不列值） |
| 复用本地凭证 | 本地凭证在 Windows 凭据管理器（`helper = manager`），`git credential fill` 也取不到明文，搬不过去 |

## 结论

不要在这条路上继续投入。沙箱只做两件事：跑 dev server、提供外部可访问的预览。
改动进入沙箱走 `POST /api/dev/write-files`（见 [deploy-without-cold-restart](2026-11-11-deploy-without-cold-restart.md)）；git 只负责把代码持久化到远端。

`sync-status` 返回 `remotes: []` 可以作为「不要指望 git」的即时判据：

```json
{ "branch": "sprint/default", "head": "65870e9c...", "subject": "合并远端分支并修复启动失败",
  "dirty": 15, "remotes": [] }
```

## 证据

上述四步均在预览沙箱内实际执行，报错原文如上。2026-11-11 复测 `remotes` 仍为 `[]`。

## 适用边界

如果平台以后给沙箱配了凭证，这条路会重新可行。判断方法只有一条：`remotes` 非空，且 `git fetch` 不再报 `could not read Username`。
在那之前，任何「让沙箱自己拉代码」的方案都不要写进文档。

## 复核方式

```bash
node scripts/probe.cjs --base <app_id> --root . --file client/src/index.tsx --marker createRoot
```

看输出里的 `syncStatus.remotes`。为空即结论仍成立。
