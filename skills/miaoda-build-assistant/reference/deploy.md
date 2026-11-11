# 部署契约：`/api/dev/write-files`

把本地文件写进预览沙箱的工作区。写入即触发 HMR / watch 重启，所以这是「不冷启动也能生效」的唯一入口。

## 接口

服务端放在 `server/modules/dev-sync/`，路由前缀 `api/dev`。**不要**在路径里带 `/app/<app_id>`，平台会自己加。

### `POST /api/dev/write-files`

```json
{ "files": [{ "path": "client/src/pages/foo/Foo.tsx", "content": "export function Foo() {}" }] }
```

成功返回 **HTTP 201**（不是 200，判定看 `written` 而不是状态码）：

```json
{
  "ok": true,
  "written": [{ "path": "client/src/pages/foo/Foo.tsx", "bytes": 23084 }],
  "skipped": [{ "path": "../etc/passwd", "reason": "路径不在允许范围内" }]
}
```

约束：

- `path` 是相对路径，必须落在 `client/src/`、`server/`、`shared/` 之下
- 扩展名白名单：`ts tsx js jsx mjs cjs json css html md`
- 单文件 ≤ 2 MiB
- 串行执行，并发请求直接 403

### `GET /api/dev/sync-status`（只读）

```json
{ "branch": "sprint/default", "head": "65870e9c...", "subject": "合并远端分支并修复启动失败",
  "dirty": 15, "cwd": "/home/gem/workspace/code", "remotes": [] }
```

`dirty` 是 `git status --porcelain` 的行数。**先记基线再比差值**：基线不保证是 0（实测 15）。
`subject` 只是最后一次提交的说明，与「是否平台合并」无关。

### `GET /api/dev/sync-debug`（排障）

只返回环境变量**名**与 git 配置项，远端地址里的 token 会打码。用来确认「到底有没有凭证」。

## 服务端实现

`server/modules/dev-sync/dev-sync.controller.ts`：

```ts
import { Body, Controller, ForbiddenException, Get, Logger, Post } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const WRITABLE_PREFIXES = ['client/src/', 'server/', 'shared/'];
const WRITABLE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|css|html|md)$/;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

@Controller('api/dev')
export class DevSyncController {
  private readonly logger = new Logger(DevSyncController.name);
  private running = false;

  @Post('write-files')
  async writeFiles(@Body() body: { files?: { path?: string; content?: string }[] }) {
    this.assertPreviewEnv();
    const items = Array.isArray(body?.files) ? body.files : [];
    if (items.length === 0) throw new ForbiddenException('没有要写入的文件');
    if (this.running) throw new ForbiddenException('上一次写入还没结束，请稍后重试');

    this.running = true;
    try {
      const written: { path: string; bytes: number }[] = [];
      const skipped: { path: string; reason: string }[] = [];
      for (const item of items) {
        const relative = (item.path ?? '').trim();
        const content = item.content;
        if (typeof content !== 'string') {
          skipped.push({ path: relative || '(空)', reason: '缺少 content' });
          continue;
        }
        const absolute = this.resolveSafePath(relative);
        if (!absolute) {
          skipped.push({ path: relative || '(空)', reason: '路径不在允许范围内' });
          continue;
        }
        const bytes = Buffer.byteLength(content, 'utf8');
        if (bytes > MAX_FILE_BYTES) {
          skipped.push({ path: relative, reason: `文件过大 ${bytes} 字节` });
          continue;
        }
        await mkdir(dirname(absolute), { recursive: true });
        await writeFile(absolute, content, 'utf8');
        written.push({ path: relative, bytes });
      }
      if (written.length > 0) {
        this.logger.log(`已写入 ${written.length} 个文件：${written.map((f) => f.path).join(', ')}`);
      }
      return { ok: written.length > 0, written, skipped };
    } finally {
      this.running = false;
    }
  }

  @Get('sync-status')
  async status() {
    this.assertPreviewEnv();
    return {
      branch: (await this.git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim(),
      head: (await this.git(['rev-parse', 'HEAD'])).trim(),
      subject: (await this.git(['log', '-1', '--pretty=%s'])).trim(),
      dirty: (await this.git(['status', '--porcelain'])).trim().split('\n').filter(Boolean).length,
      cwd: process.cwd(),
      remotes: (await this.safeGit(['remote'])).split('\n').map((s) => s.trim()).filter(Boolean),
    };
  }

  /** 生产与非沙箱一律禁用，这是这个后门唯一的护栏 */
  private assertPreviewEnv(): void {
    if (process.env.NODE_ENV === 'production') throw new ForbiddenException('生产环境不提供该能力');
    if (!process.env.SANDBOX_ID) throw new ForbiddenException('仅妙搭沙箱环境可用');
  }

  /** 挡掉 ../、绝对路径、非法扩展名，并二次确认 resolve 后没逃出 cwd */
  private resolveSafePath(relative: string): string | null {
    if (!relative || relative.includes('..') || relative.startsWith('/') || relative.startsWith('\\')) return null;
    if (!WRITABLE_PREFIXES.some((prefix) => relative.startsWith(prefix))) return null;
    if (!WRITABLE_EXT.test(relative)) return null;
    const root = process.cwd();
    const absolute = resolve(root, relative);
    if (!absolute.startsWith(root + sep)) return null;
    return absolute;
  }

  private async git(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd: process.cwd(),
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, // 没凭证就立刻失败，别卡在交互提示
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout;
  }

  private async safeGit(args: string[]): Promise<string> {
    try {
      return await this.git(args);
    } catch (error) {
      return `ERR: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
}
```

`server/modules/dev-sync/dev-sync.module.ts`：

```ts
import { Module } from '@nestjs/common';
import { DevSyncController } from './dev-sync.controller';

@Module({ controllers: [DevSyncController] })
export class DevSyncModule {}
```

注册到 `server/app.module.ts`，**放在兜底路由模块之前**，否则 `/api/dev/*` 会被页面路由吃掉：

```ts
import { DevSyncModule } from './modules/dev-sync/dev-sync.module';

@Module({
  imports: [
    PlatformModule.forRoot(),
    // ... 业务模块
    DevSyncModule,   // 预览环境自助部署，生产由控制器内部拦截
    ViewModule,      // 兜底路由必须最后
  ],
})
export class AppModule {}
```

## 客户端调用要点

1. base 从预览页推出：`${location.origin}/app/${appId}`（也可以直接用脚本的 `--base <app_id>`）。
2. 必须带 CSRF 头：

```js
const token = (document.cookie.match(/suda-csrf-token=([^;]+)/) || [])[1] || '';
await fetch(`${base}/api/dev/write-files`, {
  method: 'POST',
  headers: { 'x-suda-csrf-token': token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ files }),
});
```

3. 等生效：纯 `client/src/**` 等 4s；含 `server/**` 或 `shared/**` 等 9s。

## 安全与边界

- 生产环境必须 403。这是唯一护栏，不要为了「调试方便」去掉。
- 白名单之外一律拒绝，包括 `client/src/api/gen` 这类生成物（重新生成会覆盖你的改动）。
- 接口不能删文件。想清理临时文件只能改内容，或另走平台流程。
- 不要把 token、密钥写进前端；需要外部数据走服务端代理。
