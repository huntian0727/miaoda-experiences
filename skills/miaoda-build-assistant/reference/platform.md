# 平台环境与约束

## 预览 vs 生产

| | 预览 | 生产 |
|---|---|---|
| 分支 | `sprint/default` | `main`（发布快照） |
| 构建 | vite dev + `nest --watch` | 打包产物 |
| 热更新 | 有 | 无 |
| `api/dev/write-files` | 可用 | 403 |
| 数据 | 可与生产隔离 | 真实数据 |

判断当前环境：服务端看 `process.env.NODE_ENV` 与 `process.env.SANDBOX_ID`；浏览器看 URL（`*.aiforce.run` 且路径含 `/app/<app_id>` 是预览）。

## 应用标识

预览页 URL：

```
https://<tenant>-<app_id>-<随机数>.aiforce.run/app/<app_id>/<route>
```

`app_id` 形如 `app_1a2b3c4d`。平台同源接口都在 `/app/<app_id>/api/...` 之下。前端运行时自行推断，不要硬编码域名。

## 红线

| 红线 | 原因 |
|---|---|
| 不用妙搭自带 AI 能力 | 平台内置模型调用 / AI 生成页不可控，需要模型就接外部 API |
| 不执行上线命令 | `apps +release-create` 之类会直接影响生产，必须由人显式批准 |
| 运维接口生产必须 403 | `api/dev/*` 是调试后门，只能活在预览环境 |
| 不越界写文件 | 只写 `client/src/`、`server/`、`shared/`；不碰 `node_modules`、`.env`、`dist`、`client/src/api/gen` |
| 密钥不进前端 | token 只放服务端环境变量，前端只拿代理接口的响应 |

## 飞书多维表取数

```
GET https://open.feishu.cn/open-apis/bitable/v1/apps/{app_token}/tables/{table_id}/records?page_size=500
Authorization: Bearer <tenant_access_token>
```

实测字段形态：

| 字段类型 | 返回 |
|---|---|
| 文本 | 字符串，或富文本数组 `[{ type: 'text', text: '...' }]` |
| 人员 | `[{ id: 'ou_xxx', name: '张三' }]` |
| 日期 | 毫秒时间戳 |
| 单选 | 字符串 |
| 多选 | 字符串数组 |
| 关联 | `{ link_record_ids: [...] }` 或 `[{ text, record_id }]` |

**关键点**：人员字段的 `id` 就是应用维度的 `open_id`，可以直接和登录用户对齐，不必再查通讯录。
姓名匹配只能兜底，且**重名必须排除**——同名不同人会把数据算错。

分页用 `page_token` + `has_more`，别只取第一页。应用需要是该多维表的协作者，否则 403 / `permission denied`。

## 平台自带技能

目标项目的 `.agents/skills/` 里通常已有平台技能，别重复造轮子：

| 技能 | 什么时候看 |
|---|---|
| `coding-guide` | 代码规范、目录约定、日志与日期约定 |
| `code-fix` | 报错排查、导入错误、PG 连接串过期 |
| `authz-guide` | 权限、角色、管理页规范 |
| `openapi-guide` | 接口定义与 DTO |
| `user-identity` | 当前登录用户、open_id 获取 |
| `mcp-guide` / `plugin-guide` / `trigger-guide` | 平台扩展能力 |

## 交付前自检

- [ ] 改动已 `git commit` + `git push`
- [ ] 推送前记过 `dirty` 基线，推送后确认上升
- [ ] `push.cjs` 返回 201，`written` 非空、`skipped` 为空
- [ ] `probe.cjs` 的标记在本地存在且线上命中
- [ ] 真实渲染 / 接口行为已验证（不是只看截图，也不是看模块长度）
- [ ] 没有调用任何发布命令
- [ ] 新加的运维接口有生产守卫
