# 仓库变更记录

技能自身的逐版本细节见 [skills/miaoda-build-assistant/CHANGELOG.md](skills/miaoda-build-assistant/CHANGELOG.md)。这里只记仓库级变动。

## 0.4.0 — 2026-11-11

- 技能替换：移除 `miaoda-delivery`（0.3.0），改用 `miaoda-build-assistant`（0.4.0）。旧技能以「本地 push + 编辑器原生 Pull」为同步主线，实测在沙箱内不可执行（无远端、无凭证）。
- 删除旧发布包 `miaoda-delivery-0.2.1.zip` / `0.3.0.zip`，避免继续被下载。
- 删除旧技能自带的 `identity` 端点、`channel.json`、自动归档 CLI、`agents/openai.yaml`、`examples/html-proxy-case.json`。
- 新增 `references/judgement.md`（判据强度）与 `references/deprecated-claims.md`（被推翻结论清单）。
- `schemas/experience.schema.json` 重写：去掉与旧技能耦合的 `provenance` 常量，`step` 改为贴合现行链路的枚举。
- `tests/` 重写为技能完整性与防回潮检查，`node --test` 可跑，无第三方依赖。
- README 重写：核心结论、部署路径对照、0.4.0 删除清单与依据。

## 0.3.0 及更早

历史版本（技能 `miaoda-delivery` 0.1–0.3）保留在 Git 历史中，不再维护。
