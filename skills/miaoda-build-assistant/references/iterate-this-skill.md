# 迭代这个技能

这个技能的价值全在「踩过的坑」上。踩坑会持续发生，所以它必须能低成本地长。

## 什么该写进来

判断标准只有一条：**一个没做过这件事的 agent，靠读文档能不能避免踩这个坑？**

该写：

- 平台的**反直觉行为**（沙箱不拉代码、grep 不到凭证、重启丢工作区）
- **准确的报错原文**（`could not read Username for 'https://...': terminal prompts disabled`）—— 下次才能一眼匹配
- **验证手段**（怎么证明改动真的生效了）
- **接口契约**（请求/响应/错误码）
- 脚本的参数与副作用

不该写：

- 本项目的业务逻辑（额度分组怎么算、页面长什么样）
- 一次性任务的临时结论（"这次 21 个人"）
- 通用编程知识（React 怎么写、Nest 怎么用）—— 那是 `coding-guide` 的事
- 客户/同事姓名、真实 token、真实工号

## 更新流程

1. **先改脚本，再改文档**。脚本能跑通，文档才不是纸上谈兵。
2. 结论必须带证据。每条新的「环境事实」后面写清楚**怎么验证的**（命令 + 关键输出），否则半年后没人敢信。
3. 只往一个地方写。同一件事不要 SKILL.md 和 references 各写一份，SKILL.md 只留结论和指针。
4. 在 `CHANGELOG.md` 加一行，写清「为什么改」而不是「改了什么」。

## 各文件职责

| 文件 | 职责 | 改它的时机 |
|------|------|-----------|
| `SKILL.md` | 路由 + 主流程 + 红线 | 流程变了、红线变了、新增 reference/脚本 |
| `references/deploy-write-files.md` | 部署链路与接口契约 | 接口字段变了、白名单变了 |
| `references/sandbox-diagnosis.md` | 症状表与排障 | 遇到新症状、旧结论被推翻 |
| `references/judgement.md` | 判据强度表 | 发现某个信号会假阳性/假阴性 |
| `references/deprecated-claims.md` | 被推翻的结论 | 任何结论被实测推翻时**先写进这里** |
| `references/browser-harness.md` | 自动化宿主用法 | 新增 op、遇到新坑 |
| `references/platform-rules.md` | 平台约定与红线 | 平台策略变化、发现新边界 |
| `scripts/*` | 可执行实现 | 参数、等待时间、错误处理变化 |

## 脚本改动后的自检

```bash
# 1) 语法过一遍（不会真的跑）
node --check scripts/chrome_host.cjs
node --check scripts/send.cjs
node --check scripts/push_files.cjs
node --check scripts/probe.cjs

# 2) 只读链路能跑通（不写任何文件）
node scripts/probe.cjs --base <app_id> --root <本地项目根> \
  --file client/src/index.tsx --marker createRoot
```

**不要**为了测 `push_files.cjs` 而随便改生产用的页面文件，也不要新建临时文件——`write-files` 只能写/改，没有删除能力，留下的文件清不掉。
稳妥做法是**把已有文件按原内容重写一次**：返回 201、`written` 非空、`dirty` 基线不变，能验证整条链路又不改变行为。

> 自检示例里的标记必须先在本地文件核对。旧版本文写 `--file client/src/app.tsx --marker createRoot`，
> 但 `createRoot` 在 `client/src/index.tsx` 里——按示例执行永远「缺失」，会被误读成「线上是旧代码」。
> 现在 `probe.cjs` 会先查本地，缺标记时直接判「标记不可用」。

## 常见需要迭代的信号

- 平台升级后 `write-files` 报 404 → 沙箱里接口被覆盖了，需要重新引导
- 冷启动后 `dirty` 立刻不为 0 → 平台开始预置改动，`dirty` 作为判据要换
- vite 不再返回模块源码（返回 404）→ 版本核对手段要换，改读 `import.meta` 或加一个 `/api/dev/version` 自省接口
- 出现第二个预览域名形态 → 更新 `MIAODA_PAGE_MATCH` 默认值

## 分发

技能目录是自包含的（文档 + 脚本，除 playwright 外无外部依赖）。三种用法：

1. **随项目走**（推荐）：把技能目录复制进目标妙搭项目的 `.agents/skills/miaoda-build-assistant/`，任何在该项目里工作的 agent 都能发现它。
2. **装成本机用户级**：`node scripts/install.cjs`（默认复制到 `~/.workbuddy/skills/miaoda-build-assistant`），之后本机所有工作区都能用。装完重开一个会话才会出现在技能列表里。
   > ⚠️ 脚本里**不要用 `fs.cpSync`**：在 Windows + Node 22 上复制这个目录会让进程无声无息死掉（exit 127，没有异常、没有堆栈）。
   > 现在是手写 readdir 递归复制，每一步都能被 try/catch 捕获。
3. **发布包**：在仓库根执行打包，产物放 `packages/`，并更新 `packages/SHA256SUMS`：

```bash
python "C:/Program Files/WorkBuddy/resources/app.asar.unpacked/resources/plugins/workbuddy-builtin/skills/skill-creator/scripts/package_skill.py" \
  skills/miaoda-build-assistant ./packages
```

校验会检查 `name` 是否为 hyphen-case、`description` 是否完整、`references`/`scripts` 是否对得上。
发布包入库（`packages/*.zip`），因为下载入口指向它；旧的 zip 在新版本发布时删除，避免有人下到过期结论。

两种安装位置互不干扰：妙搭平台的 agent 读 `.agents/skills/`，WorkBuddy 读 `.workbuddy/skills/` 和 `~/.workbuddy/skills/`，同一份技能放在这两处不会重复加载。
**公开仓库 `skills/miaoda-build-assistant/` 是唯一真相**，项目内副本与用户级副本都靠 `install.cjs` / 手工复制单向同步。

## 命名约定

- **`name` 用 hyphen-case 英文**，且与目录名一致（`miaoda-build-assistant`）。
  试过中文名 `妙搭搭建助手`：运行时能识别（内置 `sites` 技能就是 `name: 发布为应用`），
  但 `package_skill.py` 的校验器强制 hyphen-case，会直接拒绝打包。**英文名省事，就用它。**
- 中文留在 `description` 的触发词里（「妙搭搭建助手」「妙搭」…），用户口语照样能命中。
- 改 `name` 时同步改 `description` 的触发词，否则模型听不到用户怎么称呼它。
