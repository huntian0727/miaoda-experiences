# 免冷启动部署：`/api/dev/write-files`

## 为什么需要它

妙搭预览环境跑的是 `vite dev server` + `nest --watch`，两者都**监听文件变更**。也就是说：
只要能把新文件内容落到沙箱工作区的磁盘上，前端会立刻 HMR、后端会立刻重启，**完全不需要重启沙箱**。

问题只在于「怎么把内容写进去」：

| 路径 | 结论 |
|------|------|
| `git push` + 沙箱自动 pull | ❌ 沙箱不会自动 pull |
| 沙箱内 `git fetch` | ❌ 无凭证，`could not read Username` |
| `miaoda-cli app sync` / `deploy` | ❌ 走的是打包上传，不是热更新，且会覆盖工作区 |
| 编辑器里手动「重启」 | ⚠️ 可用但需人工介入 |
| **`POST /api/dev/write-files`** | ✅ 直写磁盘，秒级生效，零人工 |

## 接口契约

服务端加在 `server/modules/dev-sync/`，路由前缀 `api/dev`（注意：**不要**带 `/app/<app_id>`，平台会自动加）。

### `POST /api/dev/write-files`

请求：

```json
{
  "files": [
    { "path": "client/src/pages/foo/Foo.tsx", "content": "export function Foo() { ... }" }
  ]
}
```

响应（**HTTP 201**，不是 200；判定看 `written` 而非状态码）：

```json
{
  "ok": true,
  "written": [{ "path": "client/src/pages/foo/Foo.tsx", "bytes": 23084 }],
  "skipped": [{ "path": "../etc/passwd", "reason": "路径不在允许范围内" }]
}
```

约束：

- `path` 必须是**相对路径**，且落在 `client/src/`、`server/`、`shared/` 之下
- 扩展名白名单：`ts tsx js jsx mjs cjs json css html md`
- 单文件 ≤ 2 MiB
- 串行执行，并发请求直接 403（避免两个请求同时写同一个文件）

### `GET /api/dev/sync-status`（只读）

```json
{ "branch": "sprint/default", "head": "65870e9c...", "subject": "合并远端分支并修复启动失败",
  "dirty": 15, "cwd": "/home/gem/workspace/code", "remotes": [] }
```

`dirty` 是 `git status --porcelain` 的行数。**这是判断「文件是否真的落盘」最可靠的信号**，但要**先记基线**再比差值：
基线不保证是 0（实测为 15）。`subject` 只是最后一次提交的说明，不能用来推断来源。

### `GET|POST /api/dev/sync-code`（备用）

`git fetch <remote> <branch> --prune` + `git merge <remote>/<branch> --no-edit`，失败自动 `merge --abort`。
当前沙箱没有凭证，这条路走不通，保留给以后平台配好凭证的场景。

### `GET /api/dev/sync-debug`（排障）

只返回环境变量**名**和 git 配置项，远端地址里的 token 会打码。用于确认「到底有没有凭证」「远端是什么」。

## 服务端参考实现

`server/modules/dev-sync/dev-sync.controller.ts`：

```ts
import { Body, Controller, ForbiddenException, Get, Logger, Post } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEFAULT_REMOTE_URL = process.env.DEV_SYNC_REMOTE ?? 'https://miaoda-git.feishu.cn/.../code_xxx.git';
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

  /** 生产环境 + 非沙箱一律禁用，这是这套后门唯一的护栏 */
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
    try { return await this.git(args); } catch (e) { return `ERR: ${e instanceof Error ? e.message : String(e)}`; }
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

注册到 `server/app.module.ts` 的 `imports`，**放在兜底路由模块（`ViewModule`）之前**：

```ts
import { DevSyncModule } from './modules/dev-sync/dev-sync.module';

@Module({
  imports: [
    PlatformModule.forRoot(),
    // ... 业务模块
    DevSyncModule,           // ← 预览环境自助部署，生产由控制器内部拦截
    ViewModule,              // ⚠️ 兜底路由必须最后
  ],
})
export class AppModule {}
```

## 客户端调用要点

1. 从预览页 `location` 推出 base：`${location.origin}/app/${appId}`。
2. CSRF 头必带：
   ```js
   const ck = (document.cookie.match(/suda-csrf-token=([^;]+)/) || [])[1] || '';
   fetch(`${base}/api/dev/write-files`, {
     method: 'POST',
     headers: { 'x-suda-csrf-token': ck, 'Content-Type': 'application/json' },
     body: JSON.stringify({ files }),
   });
   ```
3. 等生效：纯 `client/src/**` 等 4s；含 `server/**` 或 `shared/**` 等 9s（nest 重启）。

## 一个真实性检查

写完 `client/src/**` 下的文件后，用浏览器取模块内容：

```
GET /app/<app_id>/client/src/pages/foo/Foo.tsx?t=<timestamp>
```

返回的是 **vite 转换后的模块**（首行形如 `import { createHotContext as __vite__createHotContext } from ...`），
在里面搜你这次新加的标识符。命中即证明沙箱正在服务新代码——比截图可靠得多。

注意两点：

- `?t=` 必带，否则可能命中 vite/浏览器旧缓存。
- **不要用返回长度判断内容是否变化**：转换产物里 import 的 URL 带时间戳，同内容重写长度也会变（实测 8660 → 8764）。

## 一个安全的端到端自测

想验证整条链路又不改业务行为时，**把某个已有文件按原内容重写一次**：
`push_files.cjs` 会返回 201 且 `written` 非空，`dirty` 基线不变（没有实际改动），页面不会被破坏。
不要为此新建测试文件——`write-files` 只能写/改，没有删除能力，留下的文件清不掉。
