# 妙搭搭建技能与经验

一个技能 + 一份经验库，解决同一个问题：**在妙搭（aiforce.run）上改代码，怎么让预览环境真的生效，以及怎么证明它生效了。**

当前版本 **1.1.0** · [技能源码](skills/miaoda-build-assistant/SKILL.md) · [发布包](packages/miaoda-build-assistant-1.1.0.zip) · [校验值](packages/SHA256SUMS) · [经验库](experiences/README.md)

## 先说结论

在实测项目中，推送 Git 后仍需单独同步预览工作区。安装 dev-sync 后可按下列路径更新预览。

```
本地文件 → POST /api/dev/write-files → 写沙箱工作区 → vite HMR / nest --watch 自动生效
```

不重启沙箱，不需要人在编辑器里点按钮。首次需要一次冷启动把接口装进去，之后不再需要。

## 从 1.0.0 升级

停止旧宿主，用新版重新启动。默认队列目录改为 `~/.miaoda-auto`，自定义 MIAODA_AUTO_DIR 时保持两端一致。完整预览 URL 支持业务子路由。部分写入和无法验证的模块返回非零退出码。

见[构建与验收清单](skills/miaoda-build-assistant/reference/engineering.md)，按改动检查版本、对账、缓存和通知。

## 快速上手

```bash
# 1) 装技能（WorkBuddy 用户级；也可直接复制到项目的 .agents/skills/）
node skills/miaoda-build-assistant/scripts/install.cjs

# 2) 首次：把 reference/deploy.md 里的 DevSyncController 按项目流程同步到沙箱后冷启动，确认状态接口返回预期 JSON

# 3) 常驻浏览器宿主（复用已登录的 Chrome）
node skills/miaoda-build-assistant/scripts/host.cjs

# 4) 另开终端，设置 PREVIEW_URL 为完整预览地址，PROJECT_ROOT 为业务项目根目录
node skills/miaoda-build-assistant/scripts/push.cjs --base "$PREVIEW_URL" --root "$PROJECT_ROOT" client/src/pages/foo/Foo.tsx

# 5) 检查预览模块标记
node skills/miaoda-build-assistant/scripts/probe.cjs --base "$PREVIEW_URL" --root "$PROJECT_ROOT" \
  --file client/src/pages/foo/Foo.tsx --marker "NewFeatureName"
```

依赖：Node ≥ 22、Git、Playwright（用本机 Chrome）。技能自包含，无 npm 依赖。

## 仓库结构

```text
skills/miaoda-build-assistant/    技能（唯一真相）
  SKILL.md                        流程、环境事实、判据、红线
  reference/
    deploy.md                     write-files 契约 + 服务端实现 + 安全守卫
    engineering.md                版本、对账、缓存与通知验收
    verify.md                     判据强度、排障表、浏览器宿主
    platform.md                   环境区分、红线、多维表取数、平台自带技能
  scripts/                        host / send / push / probe / install / lib
experiences/                      经验库：一条一个有证据的坑
packages/                         发布包 + SHA256
tests/                            node --test（单测 + 仓库完整性）
```

## 技能里有什么

- **两条堵死的替代方案**：git 同步、`miaoda-cli sync/deploy`，经验库里写了证据，省得后人再试一遍。
- **一套判据**：什么能证明代码生效、什么只是看起来成功。模块长度、`dirty`、截图都标了失效条件。
- **可跑的工具**：宿主带单实例锁；推送脚本自动切页、结束回原页面；探测脚本先核对标记是否存在，避免把「标记选错」误报成「线上是旧代码」。
- **硬红线**：不用平台内置 AI、不碰发布命令、运维接口生产必须 403。

## 经验库

[`experiences/`](experiences/README.md) 里每条都是「现象 + 试过什么 + 证据 + 适用边界 + 复核方式」，带日期与状态：

| 条目 | 内容 |
|---|---|
| 不重启沙箱落地改动 | 核心链路与实测数据 |
| 沙箱没有 git 凭证 | 五步证据链，含原始报错 |
| 四个骗人的验证信号 | 长度漂移、`dirty` 基线、JSON 页、截图 |
| 两个宿主互相踩踏 | 随机失败的根因与锁 |
| 环境注入的空代理 | 线上全站出站失败，`proxy:false` 为何不生效 |
| 预览返回 HTML | 核对实际域名和应用路径 |
| PostgreSQL 22023 | 对账时间绑定与跨日边界 |
| 多维表人员字段 | `id` 即 `open_id`，可直连 |

投稿走 [Issue](https://github.com/huntian0727/miaoda-experiences/issues/new/choose)，或复制 [`experiences/_template.md`](experiences/_template.md) 提 PR。
公开仓库：提交前移除凭证、应用标识、租户域名、个人信息与业务数据。没有证据的结论会先留在 Issue 里等复现。

## 验证范围

结论来自真实预览环境（分支 `sprint/default`）。2026-11-11 的沙箱状态：

```json
{ "branch": "sprint/default", "head": "65870e9c...", "subject": "合并远端分支并修复启动失败",
  "dirty": 15, "cwd": "/home/gem/workspace/code", "remotes": [] }
```

- `probe.cjs` 对真实标记命中、对不存在的标记输出「不可用」，判定不恒真也不恒假。
- `push.cjs` 同内容重写返回 **HTTP 201**、`dirty` 基线不变、自动回原页面。
- 同一操作中模块长度 8660 → 8764（本地 md5 未变）；换一轮重做同样操作，长度又 `8764 → 8764` 没变。漂移不确定发生，长度因此被降级为旁证。

未验证：服务端文件的等价校验、多项目并发、git 冲突、断网、macOS/Linux 实机。

## 不做什么

- 不调用妙搭自带 AI 能力，不执行任何发布/上线命令。
- 不把未复现的推测写成结论：技能里每条判据都标了「能证明什么、什么时候失效」。
