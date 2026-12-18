// 把本地改动写进妙搭预览沙箱：POST /api/dev/write-files → 等 HMR / nest 重启 → 回到原页面。
// 不重启沙箱、不需要 git 凭证。写的是工作区磁盘，正式发布仍以远端 git push 为准。
//
// 用法：node push.cjs --base <app_id|url> [--root <本地项目根>] <相对路径>...
// 选项：
//   --wait <ms>    写完后等待时间（默认：含 server/ 或 shared/ 9s，否则 4s）
//   --no-verify    跳过写前写后模块长度采样
//   --no-restore   投递后不回到原页面
//   --dry-run      只打印将要发送的内容
// 环境变量：MIAODA_BASE、MIAODA_ROOT、MIAODA_AUTO_DIR
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { normalizeBase, extractOrigin, targetOrigin, runtimeDir } = require('./lib.cjs');

const SCRIPT_DIR = __dirname;
const RUNTIME = runtimeDir();

const argv = process.argv.slice(2);
let base = process.env.MIAODA_BASE || '';
let projectRoot = process.env.MIAODA_ROOT || process.cwd();
let waitMs = 0;
let verify = true;
let restorePage = true;
let dryRun = false;
const files = [];

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--base') base = argv[++i] || '';
  else if (arg === '--root') projectRoot = argv[++i] || projectRoot;
  else if (arg === '--wait') waitMs = Number(argv[++i] || 0);
  else if (arg === '--no-verify') verify = false;
  else if (arg === '--no-restore') restorePage = false;
  else if (arg === '--dry-run') dryRun = true;
  else if (arg === '--help' || arg === '-h') usage(0);
  else if (arg.startsWith('--')) usage(`未知参数 ${arg}`);
  else files.push(arg);
}

function usage(error) {
  if (typeof error === 'string') console.error(`错误：${error}\n`);
  console.error(
    [
      '用法：node push.cjs --base <app_id|url> [--root <dir>] [选项] <相对路径>...',
      '  --base <v>      预览站点：app_id、/app/app_id 或完整预览 URL（也可用 MIAODA_BASE）',
      '  --root <dir>    本地项目根，默认当前目录',
      '  --wait <ms>     写完后等待时间',
      '  --no-verify     跳过模块长度采样',
      '  --no-restore    投递后不回到原页面',
      '  --dry-run       只打印，不写入',
    ].join('\n'),
  );
  process.exit(typeof error === 'string' ? 1 : 0);
}

if (files.length === 0) usage('没有指定要推送的文件');

let BASE;
try {
  BASE = normalizeBase(base);
} catch (error) {
  usage(error.message);
}

// --base 传完整 URL 时，可以据此校正宿主所在源；只传 app_id 时只能靠当前源。
const baseOrigin = extractOrigin(base);

function apiUrl(suffix) {
  return `${BASE}${suffix}`;
}

// ---------- 读本地文件 ----------
const payload = [];
let touchesServer = false;

for (const relative of files) {
  if (!/^(client\/src|server|shared)\/.+\.(ts|tsx|js|jsx|mjs|cjs|json|css|html|md)$/.test(relative) ||
      relative.includes('\\') || relative.split('/').some(part => !part || part === '..' || part === '.') ||
      relative.startsWith('client/src/api/gen/') || payload.some(f => f.path === relative)) usage('不允许或重复的路径：' + relative);
  const absolute = path.resolve(projectRoot, relative);
  if (!fs.existsSync(absolute)) usage(`文件不存在：${relative}`);
  const real = path.relative(fs.realpathSync(projectRoot), fs.realpathSync(absolute));
  if (real.split(path.sep).join('/') !== relative || fs.statSync(absolute).size > 2 * 1024 * 1024) usage('路径重定向或文件过大：' + relative);
  const content = fs.readFileSync(absolute, 'utf8');
  payload.push({ path: relative, content });
  if (relative.startsWith('server/') || relative.startsWith('shared/')) touchesServer = true;
}

if (!waitMs) waitMs = touchesServer ? 9000 : 4000;
const watched = !verify ? [] : payload.map((f) => f.path).filter((p) => p.startsWith('client/src/'));

console.log(`项目根：${projectRoot}`);
console.log(`目标：${BASE}`);
console.log(`文件 ${payload.length} 个（${touchesServer ? '含服务端，会触发重启' : '前端，走 HMR'}）：`);
for (const file of payload) {
  console.log(`  - ${file.path}  ${Buffer.byteLength(file.content, 'utf8')} bytes`);
}

if (dryRun) {
  console.log('\n--dry-run，未写入。');
  process.exit(0);
}

// ---------- 一次 eval 完成：写前采样 → 写入 → 等待 → 写后采样 ----------
const send = (id, op, extra) => {
  const args = [path.join(SCRIPT_DIR, 'send.cjs'), id, op];
  if (extra) args.push(extra);
  return execFileSync(process.execPath, args, { encoding: 'utf8', timeout: 120000 });
};

// ---------- 投递前校验源并切到同源 JSON 页 ----------
// 在业务页里 eval 时，写文件触发的 vite HMR / nest 重启会整页 reload，
// 正在 await 的 page.evaluate 会被销毁（Execution context was destroyed）。
// 同源 JSON 页没有 vite client，不会被重载，cookie 照常可读。
const STABLE_PATH = '/api/dev/sync-status';
let originalUrl = '';
let restored = false;

function restore() {
  if (restored || !restorePage || !originalUrl) return;
  restored = true;
  try {
    send(`back_${Date.now()}`, 'goto', originalUrl);
    console.log(`已回到应用页面`);
  } catch (error) {
    console.warn(`回到原页面失败：${String(error.message || error).split('\n')[0]}`);
    console.warn(`浏览器可能仍停在 JSON 页，做 DOM 验证前先核对 URL`);
  }
}

let origin;
try {
  const current = new URL(JSON.parse(send('url', 'url')));
  origin = targetOrigin(current.href, BASE, baseOrigin);
  const target = origin + BASE + STABLE_PATH;
  originalUrl = current.origin === origin && current.pathname.startsWith(BASE + '/') &&
    current.pathname !== BASE + STABLE_PATH ? current.href : origin + BASE + '/';
  if (current.href !== target) send('stable', 'goto', target);
  const actual = new URL(JSON.parse(send('check', 'url')));
  if (actual.origin !== origin || actual.pathname !== BASE + STABLE_PATH) throw new Error('导航被重定向或宿主选错标签页');
} catch (error) {
  console.error('预览目标检查失败，未投递：' + error.message.split('\n')[0]);
  process.exit(1);
}

const script = `(async () => {
  if (location.origin !== ${JSON.stringify(origin)} || location.pathname !== ${JSON.stringify(BASE + STABLE_PATH)}) {
    return JSON.stringify({ error: '预览目标已改变，已取消写入' });
  }
  const CK = (document.cookie.match(/suda-csrf-token=([^;]+)/) || [])[1] || '';
  const API = ${JSON.stringify(apiUrl('/api/dev/write-files'))};
  if (!CK) return JSON.stringify({ error: '缺少 CSRF，请确认登录态' });
  try {
    const status = await fetch(location.pathname, {
      redirect: 'error', cache: 'no-store', headers: { 'x-suda-csrf-token': CK },
    });
    const text = await status.text();
    if (text.includes('ErrorSandboxNotRunning') || text.includes('biz_status:toStart')) {
      return JSON.stringify({ error: '沙箱休眠，请在编辑器唤醒后重试' });
    }
    if (!status.ok || typeof JSON.parse(text)?.branch !== 'string') throw new Error();
  } catch {
    return JSON.stringify({ error: 'sync-status 未返回有效状态，已取消写入。请检查登录态与 dev-sync 注册。' });
  }
  const FILES = ${JSON.stringify(payload)};
  const WATCH = ${JSON.stringify(watched)};
  const probe = async (p) => {
    try {
      const r = await fetch(p + '?t=' + Date.now());
      const t = await r.text();
      return { status: r.status, len: t.length };
    } catch (e) {
      return { error: String(e) };
    }
  };
  const before = {};
  for (const p of WATCH) before[p] = await probe(${JSON.stringify(BASE)} + '/' + p);
  let status = 0, body = '';
  try {
    const r = await fetch(API, {
      method: 'POST', redirect: 'error',
      headers: { 'x-suda-csrf-token': CK, 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: FILES }),
    });
    status = r.status;
    body = await r.text();
  } catch (e) {
    return JSON.stringify({ error: '请求失败：' + String(e) });
  }
  await new Promise((res) => setTimeout(res, ${waitMs}));
  const after = {};
  for (const p of WATCH) after[p] = await probe(${JSON.stringify(BASE)} + '/' + p);
  return JSON.stringify({
    status,
    body,
    verify: WATCH.map((p) => ({
      path: p,
      before: before[p],
      after: after[p],
      changed: JSON.stringify(before[p]) !== JSON.stringify(after[p]),
    })),
  });
})()`;

if (!fs.existsSync(RUNTIME)) fs.mkdirSync(RUNTIME, { recursive: true, mode: 0o700 });
const scriptPath = path.join(RUNTIME, `push_${process.pid}_${Date.now()}.js`);
fs.writeFileSync(scriptPath, script, 'utf8');

// ---------- 投递 ----------
let raw;
try {
  raw = execFileSync(
    process.execPath,
    [path.join(SCRIPT_DIR, 'send.cjs'), `push_${Date.now()}`, 'eval', scriptPath],
    { encoding: 'utf8', timeout: 240000 },
  );
} catch (error) {
  console.error(`投递失败：宿主可能没在跑或目录不一致（${RUNTIME}，node scripts/host.cjs）`);
  console.error(String(error.stdout || error.message).slice(0, 500));
  restore();
  process.exit(1);
}

let result;
try {
  result = JSON.parse(JSON.parse(raw));
} catch (error) {
  console.error('返回无法解析：');
  console.error(raw.slice(0, 800));
  restore();
  process.exit(1);
}

if (result.error) {
  console.error(result.error);
  restore();
  process.exit(1);
}

// ---------- 结果 ----------
console.log(`\nHTTP ${result.status}`);
let body = null;
try {
  body = JSON.parse(result.body);
} catch (error) {
  /* 非 JSON，下面原样打印 */
}

if (
  result.body &&
  (result.body.includes('ErrorSandboxNotRunning') || result.body.includes('biz_status:toStart'))
) {
  console.error(
    '\n沙箱休眠中（ErrorSandboxNotRunning / biz_status:toStart），写文件接口不可用。\n' +
      '请在妙搭编辑器打开该应用（或用宿主 goto https://miaoda.feishu.cn/app/<app_id> 等约 50s）唤醒，\n' +
      '确认 sync-status 返回 200 后再执行本命令。',
  );
  restore();
  process.exit(1);
}

if (result.status === 404) {
  console.error(
    '\n404：请求没有落到沙箱接口上。常见原因：\n' +
      '  1) 宿主停在 miaoda.feishu.cn 等非沙箱域，相对路径打偏（用 send.cjs <uid> url 核对 *.aiforce.run）；\n' +
      '  2) DevSyncModule 尚未合入并完成首次冷启动，或未注册在兜底路由模块之前。',
  );
  restore();
  process.exit(1);
}

if (Array.isArray(body?.written)) {
  console.log(`已写入 ${body.written.length} 个：`);
  for (const item of body.written) console.log(`  ✓ ${item.path} (${item.bytes} bytes)`);
  if (body.skipped && body.skipped.length > 0) {
    console.log('被跳过：');
    for (const item of body.skipped) console.log(`  ✗ ${item.path} — ${item.reason}`);
  }
} else {
  console.log(result.body);
}

const remaining = new Set(files);
if (result.status < 200 || result.status >= 300 || body?.ok === false || body?.skipped?.length ||
    !Array.isArray(body?.written) || !body.written.every(f => remaining.delete(f.path)) || remaining.size) {
  console.error('未确认全部文件写入，请核对 written 和 skipped。');
  restore();
  process.exit(1);
}

if (verify && result.verify && result.verify.length > 0) {
  console.log('\n模块长度（仅供参考）：');
  for (const item of result.verify) {
    console.log(
      `  ${item.changed ? '有漂移' : '无漂移'}  ${item.path}  ${JSON.stringify(item.before)} → ${JSON.stringify(item.after)}`,
    );
  }
  console.log(
    '  ⚠️ 长度不算证据：同内容重写也可能漂移、也可能不变，两个方向都说明不了内容有没有变。\n' +
      '     要证明线上是新代码，用 probe.cjs 搜特征字符串。',
  );
} else if (verify) {
  console.log('\n（没有 client/src 文件，跳过长度采样；服务端改动只能靠接口行为验证）');
}

if (touchesServer) {
  console.log('\n已写入 server/ 或 shared/，nest --watch 正在重启，接口可能短暂 503。');
}

console.log(`\n脚本存档：${scriptPath}`);
restore();
