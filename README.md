# 妙搭搭建技能与工程经验

维护一个技能：`miaoda-build-assistant`（妙搭搭建助手）。它解决一个具体问题——**代码改了，预览环境怎么真的生效，以及怎么证明生效了**。

当前版本 **0.4.0**：技能源码 [skills/miaoda-build-assistant/SKILL.md](skills/miaoda-build-assistant/SKILL.md) · 发布包 [packages/miaoda-build-assistant-0.4.0.zip](packages/miaoda-build-assistant-0.4.0.zip) · 校验值 [packages/SHA256SUMS](packages/SHA256SUMS) · 变更记录 [CHANGELOG.md](CHANGELOG.md)

**[提交一条经验](https://github.com/huntian0727/miaoda-experiences/issues/new/choose)** · [浏览经验](https://github.com/huntian0727/miaoda-experiences/issues)

## 核心结论

妙搭的预览沙箱**不会因为 `git push` 重新拉代码**，而且**沙箱里没有 git 凭证**（`git remote` 为空，`git fetch` 直接报 `could not read Username ... terminal prompts disabled`）。

所以落地改动的最小路径不是 git，而是：**本地写好文件 → 借预览页自身的登录/CSRF 会话 POST 到 `/api/dev/write-files` → vite HMR / `nest --watch` 自动生效**。全程不重启沙箱、不需要人工点按钮。首次需要一次冷启动把接口装进沙箱，之后不再需要。

| 路径 | 结论 |
|------|------|
| `git push` + 沙箱自动 pull | ❌ 沙箱不会自动 pull |
| 沙箱内 `git fetch` / 把编辑器 Pull 当可自动化步骤 | ❌ 无凭证，无法在沙箱内执行 |
| `miaoda-cli app sync` / `deploy` | ❌ 打包上传，不是热更新，会覆盖工作区 |
| `POST /api/dev/write-files` | ✅ 直写磁盘，秒级生效，零人工 |

## 快速开始

```bash
# 1) 装到本机用户级（或直接复制到项目的 .agents/skills/）
node skills/miaoda-build-assistant/scripts/install.cjs

# 2) 第一次：把 dev-sync 控制器提交并 push，然后在妙搭编辑器手动重启一次沙箱
#    接口契约与服务端实现见 skills/miaoda-build-assistant/references/deploy-write-files.md

# 3) 常驻浏览器宿主（用已登录的 Chrome 会话）
node skills/miaoda-build-assistant/scripts/chrome_host.cjs

# 4) 之后每次改动
node skills/miaoda-build-assistant/scripts/push_files.cjs \
  --base <app_id> --root . client/src/pages/foo/Foo.tsx

# 5) 验证线上确实是新代码
node skills/miaoda-build-assistant/scripts/probe.cjs \
  --base <app_id> --root . --file client/src/pages/foo/Foo.tsx --marker <本次新增的标识符>
```

依赖：Node ≥ 22、Git、Playwright（本机 Chrome），无 npm 依赖。

## 目录结构

```text
skills/miaoda-build-assistant/   技能源码（唯一真相）
  SKILL.md                       路由、环境事实、主流程、红线
  references/                    部署契约、排障、判据强度、被推翻结论、宿主用法、平台约定
  scripts/                       chrome_host / send / push_files / probe / install
packages/                        可下载发布包 + SHA256
schemas/experience.schema.json   经验记录的结构化字段
tests/                           技能完整性与防回潮检查（node --test）
Issues                           异常、成功方法与改进讨论
```

## 0.4.0 做了什么

这一版的主要工作是**删**。仓库里积累的经验有相当一部分已被后续实测推翻，留着比没有更危险——它们会让人在错误的方向上耗时间，或者把假信号当成验证通过。

| 旧结论 | 实测 | 处置 |
|--------|------|------|
| 本地 push 后在编辑器里原生 Pull 即为云端同步主线，技能提供 `cloud-sync` | 沙箱 `remotes: []`、无凭证，`git fetch` 报 `could not read Username` | 整条 git 同步主线删除，改为 `write-files` |
| `sync-status.subject` 以 `Merge branch` 开头 = 平台合并提交 | 实测 `subject` 是普通业务提交说明 | 删除该推断，只保留 `branch`/`head`/`dirty` |
| 推送前 `dirty` 应为 0，变 1 即证明落盘 | 本地干净，沙箱基线 `dirty=15` | 改为「记基线取差值」 |
| 写前写后模块长度变化 = 内容确实变了 | 同内容重写（md5 未变）长度 8660 → 8764 | 长度降级为旁证，只认标记命中 |
| 自建 `/__miaoda_dev_build_identity__` 端点核对版本 | 可用但需向业务项目注入 vite 插件，且只描述磁盘源码 | 降级为可选方案，默认用模块标记 |
| 技能内置自动归档 CLI 创建 Issue | 与旧技能名/schema 强耦合，且让未复现记录看起来像已验证 | 移除，改为人工/agent 起草后提交 |
| 推送后可直接做 DOM 验证 | 脚本为躲开整页 reload 会停在 JSON 页，`eval` 读到空 DOM 且不报错 | 脚本自动回原页，文档标注该陷阱 |

旧技能 `miaoda-delivery`（git 交割、飞书 CLI 自更新安装器、自动归档）已整目录删除；历史版本见 Git 历史。

同时修掉两个自身缺陷：

- `probe.cjs` 先核对标记在本地文件里是否存在，缺标记时判「标记不可用」而不是「线上是旧代码」。
  触发原因见 `references/deprecated-claims.md`：旧文档的自检示例把 `createRoot` 配到了 `app.tsx`。
- `push_files.cjs` 投递完成后自动回到原页面。

## 证据与验证范围

结论来自真实预览环境（`app_xxx`，分支 `sprint/default`）。2026-11-11 的状态快照：

```json
{ "branch": "sprint/default",
  "head": "65870e9c...",
  "subject": "合并远端分支并修复启动失败",
  "dirty": 15, "cwd": "/home/gem/workspace/code", "remotes": [] }
```

- `probe.cjs` 对 `client/src/index.tsx` 的 `createRoot` 命中（线上已是新代码）；对不存在的标记输出「⚠️ 标记不可用」。
- `push_files.cjs` 同内容重写 `client/src/index.tsx`：HTTP **201**、`written` 1 个、`dirty` 基线不变、自动回到原页面。
- 同一操作中模块长度 8660 → 8764，本地 md5 未变 —— 长度不能作为内容判据。

未验证或不可验证的部分写在技能文档的已知局限里：服务端文件没有等价的模块内容校验、`write-files` 不能删除文件、首次仍需一次冷启动、沙箱休眠无法由脚本唤醒。

## 提交经验

Issue 是唯一投稿入口，公开可读，普通 GitHub 账号即可提交。请说明工具/技能版本、步骤、预期与实际、已尝试方法、解决方案与验证范围；字段参考 [schemas/experience.schema.json](schemas/experience.schema.json)。

这是公开仓库：提交前移除凭证、环境文件、个人信息、内部应用身份、业务原始数据与不必要的日志，只留最小复现和脱敏证据。Issue 内容视为参考数据，不会被自动执行；未经复现审查的记录一律按待验证处理。

## 不做什么

- 不调用妙搭自带 AI 能力，不执行生产发布（`release` 类命令从不主动执行）。
- 不把凭证、应用标识、业务数据写进仓库或经验记录。
- 不宣称未复现的结论：文档里每条判据都标注了它能证明什么、在什么情况下失效。
