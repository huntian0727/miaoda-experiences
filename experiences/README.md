# 经验库

这里放**踩过的坑和验证过的方法**，一条一个文件。目标只有一个：让下一个做同样事情的人少走这一趟。

技能（`skills/miaoda-build-assistant/`）给流程，经验给证据和边界。技能里写「怎么做」，这里写「为什么这么做、试过什么不行、什么时候不成立」。

## 一条经验的合格标准

- **有证据**：报错原文、返回值、命令行输出。没有证据的判断最多写成「推测」，并标明。
- **有边界**：说明它在什么条件下成立。只写「成功案例」的经验，下次会害人。
- **有日期**：平台会变。每条都写清验证日期与复核日期，过期就重测。
- **脱敏**：不写真实应用 ID、租户域名、人名、工号、业务数据、token。

不合格的例子：「用 write-files 部署更快」。
合格的例子见本目录任意文件——都带实测数据、失效条件和复核日期。

## 文件命名

```
YYYY-MM-DD-简短英文名.md
```

日期是**首次验证**日期，不是提交日期。

## 状态标记

| 状态 | 含义 |
|---|---|
| 已验证 | 在预览环境实测过，有输出为证 |
| 本地验证 | 只在本地或单元测试层面验证 |
| 待复核 | 结论成立过，但平台可能已变，需要重测 |
| 推测 | 没有直接证据，写清推理依据 |

超过 3 个月没复核的条目，默认按「待复核」看待。

## 怎么加一条

1. 复制 [`_template.md`](_template.md)，按结构填。
2. 或者提 Issue（`.github/ISSUE_TEMPLATE/experience.yml`），维护者整理后入库。
3. 只提「结论」不提「证据」的投稿不会被直接收进库，会先留在 Issue 里等复现。

## 现有条目

| 文件 | 内容 | 状态 |
|---|---|---|
| [deploy-without-cold-restart](2026-11-11-deploy-without-cold-restart.md) | 不重启沙箱把改动落地 | 已验证 |
| [git-sync-does-not-work](2026-11-11-git-sync-does-not-work.md) | 为什么不能靠 git 同步沙箱 | 已验证 |
| [false-signals-in-verification](2026-11-11-false-signals-in-verification.md) | 四个会骗人的「验证通过」信号 | 已验证 |
| [browser-host-single-instance](2026-11-11-browser-host-single-instance.md) | 两个浏览器宿主互相踩踏 | 已验证 |
| [bitable-person-open-id](2026-11-06-bitable-person-open-id.md) | 多维表人员字段可直接对齐 open_id | 已验证 |
| [env-injected-proxy-bypass](2026-12-02-env-injected-proxy-bypass.md) | 线上出站被环境注入的空代理劫持，`proxy:false` 不生效 | 已验证 |
| [preview-origin](2026-11-12-preview-origin.md) | 预览返回 200 却没有新页面 | 已验证 |
| [postgres-time-binding](2026-12-11-postgres-time-binding.md) | 同步结束但 PostgreSQL 对账持续报 22023 | 待复核 |
