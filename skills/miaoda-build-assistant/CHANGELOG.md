# CHANGELOG

## 0.4.0 — 2026-11-11

并入公开仓库，同时清掉三条被实测推翻的判据。

- **新增 `references/judgement.md`**：把「接口 201 / `dirty` / 模块长度 / 标记命中 / DOM / 截图」按证明力排序，
  写明每个信号「能证明什么、不能证明什么、在什么情况下失效」。
- **新增 `references/deprecated-claims.md`**：被推翻结论的清单（git 同步、`subject` 推断、`dirty` 归零、
  长度比对、自建 identity 端点、自动归档 CLI、推送后直接 DOM 验证），防止旧经验回潮。
- **`probe.cjs` 增加本地标记预检**：先读本地同名文件核对标记是否存在，缺失时判「标记不可用」而不是
  「线上是旧代码」。触发原因：旧文档自检示例 `--file client/src/app.tsx --marker createRoot` 本身是错的
  （`createRoot` 在 `client/src/index.tsx`），按示例执行永远得到假阴性。实测三种结论都正确输出：
  不可用 / ✅ 全命中 / ❌ 缺失。
- **`push_files.cjs` 投递后自动回原页面**（`--no-restore` 关闭）。此前脚本把页面留在
  `/api/dev/sync-status`，后续 `send.cjs eval` 读 DOM 会拿到空结果且**不报错**。
  实测：推送 `client/src/index.tsx` 后自动回到 `/app/app_xxx/dept-ops`。
- **模块长度比对降级为「旁证」**：实测把 `client/src/index.tsx` 原样重写（本地 md5 未变、沙箱 `dirty` 不变），
  模块长度仍从 8660 变成 8764——vite 转换产物里 import 的 URL 带 `?t=` 时间戳，长度必然漂移。
  现在脚本只打印长度并明确标注「不能作为内容变更证据」。
- **文档修正**：`write-files` 成功状态是 **HTTP 201**（原文写 200）；`dirty` 基线可能是 15 而非 0，
  改为「记录基线取差值」；`sync-status.subject` 不能用来推断是否平台合并（实测值为普通业务提交说明）。
- **移除**旧版的 git 同步主线与默认技能名 `miaoda-delivery`；本仓库以 `skills/miaoda-build-assistant/` 为唯一真相。

## 0.3.0 — 2026-11-11

三个「假故障」的根治（都来自一个内部生产应用的一次连续部署）：

- **`chrome_host.cjs` 加单实例锁**（`$MIAODA_AUTO_DIR/chrome_host.lock` 存 pid）。
  以前重复启动多个宿主会共写 `cmds.jsonl` / `results.jsonl`，同一条命令被两边各取一次：
  一个回 `OK`、一个回 `ERR: browserContext.newPage: Target page... closed`，`send.cjs` 随机拿到失败结果，
  表现为「宿主机可能没在跑」。现在第二个宿主直接退出并打印持锁 pid 与 kill 命令；进程异常退出留下的野锁会被接管。
- **`push_files.cjs` 投递前自动切页**：先 `url` 取当前页，再 `goto` 同源 `${base}/api/dev/sync-status` 再 eval。
  业务页里 eval 长任务时，写文件触发的 vite HMR / nest 重启会整页 reload，
  `page.evaluate` 报 `Execution context was destroyed, most likely because of a navigation`。
  同源 JSON 响应页没有 vite client，cookie 照样能读，eval 不再被打断。
- **`push_files.cjs` 识别沙箱休眠**：返回 `ErrorSandboxNotRunning` / `biz_status:toStart` 时不再打印成
  「宿主机可能没在跑」，而是明确提示「沙箱休眠，CLI 与脚本都无法唤醒，需在妙搭编辑器点一次重启/预览」。

验证：锁文件被第二个进程正确拒绝（`已有宿主机在运行（pid 30004）`）；自动切页后投递日志出现
`已切到同源 JSON 页再投递`；休眠场景提示语正确输出。

## 0.2.1 — 2026-11-06

- `name` 改回英文 **`miaoda-build-assistant`**（与目录名一致），中文只保留在 `description` 触发词里。
  原因：`package_skill.py` 的校验器强制 hyphen-case，中文名打包直接被拒；英文名省事。
- 同步恢复 `package_skill.py` 作为标准打包方式（0.2.0 里换成的 `Compress-Archive` 只作备选）。
- `references/iterate-this-skill.md` 的「命名约定」改为记录这次反复的结论，而不是某个单点选择。
- 安装后端到端核对（零配置，不设任何环境变量）：
  - `~/.workbuddy/skills/miaoda-build-assistant` 12 个文件，与源 `diff -r` 完全一致
  - playwright 自动解析到 `%APPDATA%/npm/node_modules/@playwright/cli/node_modules/playwright`
  - `chrome_host.cjs` 用默认 profile 启动成功，原妙搭登录态保留（`csrf: present`）
  - `probe.cjs --base app_xxx` 返回 `syncStatus` 200 且特征字符串命中，结论行正确
- 本机做过一次路径迁移（不属于技能内容）：旧 profile `%LOCALAPPDATA%/MiaodaAutoChrome` →
  `~/.miaoda-auto-chrome`，使其等于 `chrome_host.cjs` 的默认值，省掉每次设 `MIAODA_CHROME_PROFILE`。

## 0.2.0 — 2026-11-06

- 技能更名为 **妙搭搭建助手**（frontmatter `name: 妙搭搭建助手`），目录保持 ASCII `miaoda-build-assistant`。
  采用平台内置技能的同一写法（`sites` 目录 → `name: 发布为应用`）：目录 ASCII 便于 shell 与跨平台复制，`name` 才是展示名。
- 定位从「预览环境部署闭环」扩展为「妙搭上搭建应用的全流程助手」，SKILL.md 顶部增加场景索引表 + `description_en`。
- 新增 `references/iterate-this-skill.md` 的「命名约定」小节，说明为何**不能**用 `package_skill.py` 打包
  （其校验器强制 hyphen-case，遇中文 `name` 必然失败），改用 `Compress-Archive`。
- 文档内路径统一改为 `miaoda-build-assistant`；命令示例先设 `SKILL=` 变量再引用。

## 0.1.0 — 2026-11-06

首个版本。沉淀自一个内部生产应用（`app_xxx`）的一轮完整踩坑：

- **免冷启动部署链路**：确认沙箱不会因 `git push` 重新拉代码，且沙箱内无 git 凭证
  （`could not read Username for 'https://miaoda-git.feishu.cn': terminal prompts disabled`），
  改为 `POST /api/dev/write-files` 直写工作区，靠 vite HMR / `nest --watch` 生效。
  端到端验证：写入 23084 bytes 后不刷新页面，5s 内 computed color 变化；`git status` dirty 0→1。
- **CSRF 约束**：同源接口必须带 `x-suda-csrf-token`（取自 cookie `suda-csrf-token`），仅带 cookie 返回 403。
- **版本核对手段**：`GET /app/<app_id>/client/src/<file>?t=` 返回 vite 转换后的模块，可 grep 特征字符串。
- **服务端守卫**：`NODE_ENV === 'production'` 或缺少 `SANDBOX_ID` 时接口 403。
- **浏览器宿主**：持久化 profile + `channel: 'chrome'`，避开「chromium 二进制未下载」与「新实例无登录态」两个坑。
- **多维表要点**：人员字段 `[{ id, name }]` 的 `id` 即本应用维度 `open_id`；重名必须排除。

已知局限：

- 服务端文件（`server/**`）没有等价于「取模块内容」的验证手段，只能靠 `dirty` + 接口行为。
- `write-files` 只能写/改，不能删除文件。
- 首次安装本接口仍需一次冷启动（鸡生蛋）。

## 0.1.1 — 2026-11-06

脚本落地后的实测修正：

- `--base` 增加「只给 app_id」的写法。Git Bash/MSYS 会把 `/app/app_xxx` 这种 `/` 开头的参数转成
  `C:/Program Files/Git/app/app_xxx`，导致请求打到错误地址且不报错。现在脚本会显式拦截并提示。
- `push_files.cjs` 增加写前/写后模块长度比对。实测链路：
  - 内容未变 → `· 未变化` `{"status":200,"len":101440}` → `{"status":200,"len":101440}`
  - 改一行注释 → `✓ 已变化` `101440 → 101499`
  - 还原后再推 → `✓ 已变化` `101499 → 101440`，本地 `git status` 干净
  > **0.4.0 复测推翻**：换一个含 import 的文件做同内容重写，长度仍会漂移（8660 → 8764），
  > 原因是 vite 给 import 的 URL 加了带时间戳的查询串。此处「未变化」只是那次样本的偶然结果，
  > 不能作为判据。现按旁证处理，详见 `references/deprecated-claims.md` 第 4 条。
- `probe.cjs` 实测：`sync-status` 返回 `branch=sprint/default`、`dirty=1`、`remotes=["origin"]`；
  模块探测命中 `USAGE_LEGEND`、`闲置`，未命中人为编造的字符串（说明判定不是恒真）。
- 新增 `scripts/install.cjs`（把技能同步到 `~/.workbuddy/skills/`），并已验证安装到
  `~/.workbuddy/skills/miaoda-build-assistant`（12 个文件）。
  > 教训：首版用 `fs.cpSync` 实现，在这个目录上会让 Node 进程**静默死亡**（exit 127，无异常无堆栈），
  > 当时误判成「sandbox 拦截工作区外写入」。实际同一个目录用 `writeFileSync` / shell `cp -r` 都正常，
  > 换成手写 readdir 递归复制后不带提权也能装。**遇到 exit 127 先怀疑 cpSync，别急着怪沙箱。**
- `package_skill.py` 校验通过，产物 `dist/miaoda-preview-loop.zip`。
