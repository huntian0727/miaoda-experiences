# 变更记录

仓库从这一版开始只维护一条线：`skills/miaoda-build-assistant/` + `experiences/`。更早的 0.x（`miaoda-delivery` 系列）已移除，历史见 Git。

## 未发布

**经验库**

- 新增 `2026-12-02-env-injected-proxy-bypass`：平台注入的 `HTTP(S)_PROXY` 在线上没有对应进程，导致全站出站 `ECONNREFUSED 127.0.0.1:12388`；含 `proxy:false` 为何不生效、最小复现命令与线上验证判据。

## 1.0.0 — 2026-11-11

重做，不是叠加。上一版把「云端同步」当成 git 操作，实测在沙箱内不可执行；这一版把整条链路换成可验证的形式，并把每个结论的证据搬进 `experiences/`。

**技能**

- 目录精简：7 篇 reference → 3 篇（`deploy` / `verify` / `platform`），去掉与现行链路不符的 git 交割、CLI 自更新安装器、自建 identity 端点、自动归档 CLI。
- `SKILL.md` 只留当前有效内容：5 条沙箱事实、3 步流程、3 种探测结论、6 条「别再试」、4 条红线。
- 脚本重排为 `host` / `send` / `push` / `probe` / `install`，新增 `lib.cjs` 承载可单测的纯函数。
- `push.cjs` 投递后自动回原页面（`--no-restore` 关闭）；此前会把浏览器留在 `/api/dev/sync-status`，后续读 DOM 得到空结果且不报错。
- `probe.cjs` 先核对标记在本地文件里是否存在，缺标记时判「标记不可用」而不是「线上是旧代码」。
- 修正：`write-files` 成功是 201；`dirty` 基线可能是 15，用差值；模块长度不能证明内容变更。

**经验库**

- 新增 5 条带证据的条目，含原始报错、实测数字、适用边界与复核命令。
- 新增投稿模板与状态定义（已验证 / 本地验证 / 待复核 / 推测）。

**工程**

- `tests/` 改为真实检查：`lib.cjs` 单测 + 仓库完整性（链接可达、版本一致、包哈希与 `SHA256SUMS` 一致、无内部标识）。
- 发布包 `packages/miaoda-build-assistant-1.0.0.zip` 附 SHA256。
