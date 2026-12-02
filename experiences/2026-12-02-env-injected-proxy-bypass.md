# 线上全站出站失败：环境注入的代理地址没有对应进程

| | |
|---|---|
| 日期 | 2026-12-02 |
| 类型 | incident |
| 状态 | 已验证 |
| 涉及 | host |
| 复核 | 2026-12-02 |

## 背景

妙搭全栈应用（NestJS）服务端统一用 `@nestjs/axios` 的 `HttpService` 调飞书 OpenAPI。某天起，线上**所有**调飞书的接口同时失败，本地与预览环境完全正常。

## 现象

```
connect ECONNREFUSED 127.0.0.1:12388
```

配套特征（这些比报错本身更有定位价值）：

- 前端提示形如 `接口返回: connect ECONNREFUSED 127.0.0.1:12388`。
- 堆栈里出现 `/opt/bytefaas/node_modules/agent-base/...` —— 平台运行时目录，不是项目 `node_modules`，说明连接走了 HTTP 代理 agent。
- **第一个失败的调用是取 `tenant_access_token`**，业务逻辑一行都没执行。凡是能报出这个错，问题一定在传输层。
- 同一份代码、同一分钟：预览环境全部 200，线上全部失败。同代码不同结果 = 环境差异，不要从业务逻辑改起。
- 定时任务、手动触发、页面请求一起失败，覆盖面是整个进程的出站，而非某个接口。

## 试过但没用

| 做法 | 结果 |
|---|---|
| 重新点「发布」 | 提交号没变，平台**复用上次构建产物**（22 秒 vs 正常 60~66 秒），报错完全不变 |
| 判定为「平台代理挂了，等平台修」 | 该代理进程在线上**从未存在**，不是挂了，等不来 |
| axios 配置 `proxy: false` | 仍走代理，报错一字不差 |
| 只改最先报错的那个模块 | 同进程另外 3 个调飞书的模块照样失败 |
| 给请求加长超时 / 加重试 | 连接阶段就被拒，超时与重试都到不了 |

## 结论

根因是**运行环境注入了一个只对预览有意义的代理地址**：

```
运行环境注入 HTTP(S)_PROXY=http://127.0.0.1:12388   （本意是给沙箱的出网代理）
        ↓
线上没有监听 12388 的进程
        ↓
Node 24 在 NODE_USE_ENV_PROXY=1 时，把默认 http/https agent 替换成代理 agent
        ↓
所有出站请求被改写到 127.0.0.1:12388 → ECONNREFUSED
```

**关键误区**：`proxy: false` 并不能禁用代理。Node 已经把默认 agent 换成代理 agent，`proxy: false` 只阻止 axios 自己去解析代理变量，连接仍然走代理。必须**同时显式传入直连的 `httpAgent` / `httpsAgent`**。

修复：抽一个统一配置，所有出网模块显式注册。

```ts
// server/common/no-proxy-http.config.ts
import { Agent as HttpAgent } from 'http';
import { Agent as HttpsAgent } from 'https';
import type { AxiosRequestConfig } from 'axios';

export const NO_PROXY_HTTP_OPTIONS: AxiosRequestConfig = {
  proxy: false,
  httpAgent: new HttpAgent({ keepAlive: true }),
  httpsAgent: new HttpsAgent({ keepAlive: true }),
};
```

```ts
// 每个调外部 API 的模块
import { HttpModule } from '@nestjs/axios';
import { NO_PROXY_HTTP_OPTIONS } from '@server/common/no-proxy-http.config';

@Module({ imports: [HttpModule.register(NO_PROXY_HTTP_OPTIONS)] })
export class SomeModule {}
```

按模块注册而不是全局改 `axios.defaults`：只影响显式引入的 `HttpService`，不波及平台内部调用，影响面最小。

**修完必须扫同类**——缺陷的载体是模式，不是单个文件：

```bash
rg -n "HttpModule" server --glob '*.ts'
```

逐个确认，别信「我记得只有三处」。

## 证据

最小复现（一次区分「环境问题」与「代码问题」）：把代理指向一个必然不通的死端口，等价请求即可复现线上报错。

```bash
HTTPS_PROXY=http://127.0.0.1:1 node check.cjs          # 复现 ECONNREFUSED
HTTPS_PROXY=http://127.0.0.1:1 node check.cjs --direct # 带直连 agent，200
```

修复上线后的线上观测（同一实例、真实流量）：

| 观测点 | 结果 |
|---|---|
| 发布前 8 分钟 | 多个 `Service` 记录同一条 `ECONNREFUSED`，每分钟都有 |
| 发布后 1 小时窗口 | 该错误 **0 条** |
| 同期是否存在真实流量 | 是：`/api/self-usage/*` 多个接口 200/304，非空跑 |
| 是否真的打通了飞书 | 是：两个同步任务 `status=success`，各写入 3 万余行，耗时 450~490 秒 |

**为什么必须查「同期有没有流量」**：发布后没流量时错误数也是 0。只报「错误 0 条」而不报「有真实请求」，等于没验证。

## 适用边界

- 前提是**平台注入了 `HTTP(S)_PROXY`，而该端口上确实没有代理进程**。如果代理真实可用，这条绕过会让你脱离平台的出网管控、审计与配额，需先确认合规再上。
- 与 Node 大版本相关：`NODE_USE_ENV_PROXY` 及其默认 agent 替换行为会变，平台升级运行时必须重测。
- 只覆盖 axios / `@nestjs/axios` 链路。Node 原生 `fetch`（undici）同样读环境代理变量，但 agent 的传法完全不同，本条未验证。
- 未验证：`keepAlive: true` 的 agent 在长时间运行下的连接回收表现；也未验证平台未来是否改为提供真实代理（那样这条就成了负优化）。
- 反例：若确认线上环境变量里**没有**任何代理变量，本条不适用，应转查 DNS、安全组、出口白名单。

## 复核方式

两条都过才算成立。先准备一个对照脚本 `check.cjs`（请求任意一个公网 https 地址即可）：

```js
const axios = require('axios');
const { Agent } = require('https');
const config = { proxy: false, timeout: 8000 };
if (process.argv.includes('--direct')) config.httpsAgent = new Agent({ keepAlive: true });

axios
  .get('https://open.feishu.cn/open-apis/authen/v1/index', config)
  .then((r) => console.log('OK', r.status))
  .catch((e) => console.log('FAIL', e.code || e.message));
```

```bash
# 1) 离线：直连 agent 应绕过死端口代理
HTTPS_PROXY=http://127.0.0.1:1 node check.cjs --direct   # 期望 OK 200
HTTPS_PROXY=http://127.0.0.1:1 node check.cjs            # 期望 FAIL ECONNREFUSED

# 2) 线上：错误清零 + 同期有真实请求（两者缺一不可）
#    日志按 5 分钟窗口统计该错误条数，并对照同窗口的业务请求数
```
