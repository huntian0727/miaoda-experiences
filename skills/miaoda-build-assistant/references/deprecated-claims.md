# 已被推翻的结论

本文件只做一件事：**拦住旧经验回潮**。每条都写明「旧说法 → 实测 → 为什么错 → 现在怎么做」。
如果某条后来又被平台改回来了，请把这条移进新章节并附上复现命令，不要直接删。

最后复核：2026-11-11，妙搭预览环境（`app_xxx`，分支 `sprint/default`）。

## 1. 靠 git 同步云端工作区

- **旧说法**：本地 push → 在妙搭编辑器里点原生 Git Pull，云端工作区就同步了；技能里还提供 `cloud-sync` 命令。
- **实测**：沙箱 `git remote` 为空（`remotes: []`），无 `credential.helper`，无凭证文件；补远端后 `git fetch` 直接报
  `fatal: could not read Username for 'https://miaoda-git.feishu.cn': terminal prompts disabled`。
- **为什么错**：把「编辑器 UI 能 Pull」当成了「沙箱内可执行 git」。前者是平台侧行为，后者需要凭证，而凭证只在本地 Windows 凭据管理器里。
- **现在怎么做**：`POST /api/dev/write-files` 直写工作区磁盘。git 只负责**持久化**（push 到远端），`write-files` 负责**即时生效**。

## 2. `sync-status.subject` 以 `Merge branch` 开头可判断来源

- **旧说法**：「`subject` 以 `Merge branch` 开头 → 平台生成的合并提交」。
- **实测**：`subject` 为 `合并远端分支并修复启动失败`（普通业务提交）。
- **为什么错**：`subject` 就是 `git log -1 --pretty=%s` 的原文，取决于最后一次提交写了什么，与平台是否合并无关。
- **现在怎么做**：只用 `branch` / `head` / `dirty` 做状态判断；来源问题不要从 `subject` 推断。

## 3. `dirty` 推送前应为 0

- **旧说法**：「推送前 `dirty` 是 0，推送后 > 0 就证明落盘」。
- **实测**：本地 `git status` 干净（0 条），沙箱 `sync-status.dirty = 15`。
- **为什么错**：沙箱工作区有自己的基线（平台预置、生成物、历史写入），不与本地一致。
- **现在怎么做**：推送前**先读一次基线**，用差值判断；`dirty` 只证明「磁盘多了改动」，不证明内容对。

## 4. 写前写后模块长度比对可证明内容变了

- **旧说法**：「内容未变 → 长度相同；改一行 → 长度变化，所以长度比对能验证推送」。
- **实测**：把 `client/src/index.tsx` **原样重写**（本地 md5 不变、沙箱 `dirty` 不变），模块长度仍从 8660 变成 8764。
- **为什么错**：vite 转换产物里，import 的 URL 带 `?t=<timestamp>`，模块长度每次重写都会漂移。
- **现在怎么做**：长度只当「请求落地的旁证」，不当「内容变更的证据」；要证明生效，用 `probe.cjs` grep 特征字符串。

## 5. 用自建 identity 端点核对版本

- **旧说法**：在项目里装一个 vite 插件，暴露 `/__miaoda_dev_build_identity__` 返回源码哈希，再与本地哈希比对。
- **现状**：能跑，但成本高——要往业务项目注入插件、维护哈希归一化规则（CRLF、隐藏文件、构建产物），而且它只描述**磁盘源码**，不证明浏览器加载的代码。
- **为什么降级**：`GET /app/<app_id>/client/src/<file>?t=` 直接返回 vite 实际服务的模块内容，成本更低、证据更贴近「用户拿到的代码」。
- **现在怎么做**：用模块标记探测；确需「整项目一致性」时才考虑哈希方案，并明确它不覆盖运行时。

## 6. 技能自带自动归档 CLI

- **旧说法**：技能内置 `experience-prepare` / `experience-upload`，自动脱敏并创建 Issue，带 `provenance` 标记。
- **现状**：随 `miaoda-delivery` 技能一起下线的还有这条链路。它依赖旧技能名、旧 schema（`source` 是常量 `miaoda-delivery`），且「自动归档」容易让未复现的记录看起来像已验证结论。
- **现在怎么做**：Issues 人工/agent 起草、人确认后提交；结构化字段见 `schemas/experience.schema.json`，来源标记只是自报分类，不是验证结论。

## 7. `push_files` 推完可以直接做 DOM 验证

- **旧说法**：Step 1 推送、Step 2 直接 `send.cjs eval` 读样式。
- **实测**：脚本为了躲开「写文件触发整页 reload → `Execution context was destroyed`」，会先把页面切到 `/api/dev/sync-status`；不回退的话，后续 `eval` 跑在 JSON 页上，读到的 DOM 全是空的，且**不报错**。
- **现在怎么做**：0.4.0 起脚本自动回退到原页面（`--no-restore` 关闭）；若手工切过页，先 `goto` 回业务页再验证。

## 8. 自检示例拿 `createRoot` 探 `app.tsx`

- **旧说法**：`probe.cjs --file client/src/app.tsx --marker createRoot` 可以当链路自检。
- **实测**：`app.tsx` 里没有 `createRoot`（它写在 `client/src/index.tsx`），按示例执行永远是「缺失」，结论行会打印「线上可能还是旧代码」。
- **为什么错**：示例是迁移时手写的，标记与被探文件不匹配，且当时没有任何环节校验标记是否真实存在。
- **现在怎么做**：`probe.cjs` 先读本地同名文件核对标记，缺失时输出「⚠️ 标记不可用」；示例改为 `client/src/index.tsx`。
