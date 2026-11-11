# 平台约定与红线

## 硬红线

| 红线 | 说明 |
|------|------|
| 不启用妙搭自带 AI 能力 | 平台内置的模型调用 / AI 生成页面 / AI 补全一律不用，需要模型能力就接外部 API |
| 不上线生产 | 只发预览环境。`apps +release-create` 这类命令**从不主动执行**，上线必须由人显式批准 |
| 运维接口生产禁用 | 任何 `api/dev/*` 之类的后门，进入 `NODE_ENV === 'production'` 必须直接 403 |
| 不越界写文件 | 只写本应用的 `client/src/`、`server/`、`shared/`；不碰 `node_modules`、`.env`、`dist`、`client/src/api/gen`（生成物） |
| 不把密钥放前端 | token / 密钥只走服务端环境变量，前端拿到的只能是代理接口的响应 |

## 环境区分

| | 预览 | 生产 |
|---|------|------|
| 分支 | `sprint/default` | `main`（发布快照） |
| 构建 | vite dev + `nest --watch` | 打包产物 |
| 热更新 | 有 | 无 |
| `api/dev/write-files` | 可用 | 403 |
| 数据 | 可与生产隔离 | 真实数据 |

判断当前环境：服务端看 `process.env.NODE_ENV` / `process.env.SANDBOX_ID`；浏览器看 URL（`*.aiforce.run` 且路径含 `/app/<app_id>` 是预览）。

## 应用标识从哪来

预览页 URL 形如：

```
https://<tenant>-<app_id>-<随机数>.aiforce.run/app/<app_id>/<route>
```

`app_id` 形如 `app_1a2b3c4d`。所有平台同源接口都在 `/app/<app_id>/api/...` 之下。
前端在运行时可以从中推出来，不要硬编码域名。

## 飞书多维表（bitable）取数

平台数据经常落在飞书多维表，服务端直接调开放接口：

```
GET https://open.feishu.cn/open-apis/bitable/v1/apps/{app_token}/tables/{table_id}/records
  ?page_size=500
Authorization: Bearer <tenant_access_token>
```

字段返回形态（实测）：

| 字段类型 | 返回形态 |
|---------|---------|
| 文本 | 字符串，或富文本数组 `[{ type: 'text', text: '...' }]` |
| 人员 | `[{ id: 'ou_xxx', name: '张三' }]` |
| 日期 | 毫秒时间戳（数字） |
| 单选 | 字符串 |
| 多选 | 字符串数组 |
| 关联 | `{ link_record_ids: [...] }` 或 `[{ text, record_id }]` |

**关键点**：人员字段里的 `id` 就是本应用维度的 `open_id`，可以直接用来和平台登录用户对齐——不需要再调通讯录接口做姓名匹配。
姓名匹配只能作为兜底，且**重名必须排除**（同名不同人会把额度算错）。

分页：`page_token` + `has_more`，别只取第一页。

权限前提：应用需要被加为该多维表的**协作者**，否则返回 403 / `permission denied`。

## 组合使用同目录下的平台技能

`.agents/skills/` 里还有平台自带的技能，别重复造轮子：

| 技能 | 什么时候看 |
|------|-----------|
| `coding-guide` | 代码规范、目录约定、日志/日期约定 |
| `code-fix` | 报错排查、导入错误、PG 连接串过期 |
| `authz-guide` | 权限、角色、管理页规范 |
| `openapi-guide` | 接口定义与 DTO |
| `user-identity` | 当前登录用户、open_id 获取 |
| `mcp-guide` / `plugin-guide` / `trigger-guide` | 平台扩展能力 |

## 交付前自检

- [ ] 改动已 `git commit` + `git push`（预览沙箱重启会丢未提交内容）
- [ ] 推送前记过 `dirty` 基线，推送后确认上升
- [ ] `push_files.cjs` 返回 201，`written` 非空、`skipped` 为空
- [ ] `probe.cjs` 的标记在被改文件里真实存在，且命中
- [ ] 真实渲染/接口行为已验证（不是只看截图，也不是看模块长度）
- [ ] 没有调用任何 release/上线命令
- [ ] 新加的运维接口有生产环境守卫
