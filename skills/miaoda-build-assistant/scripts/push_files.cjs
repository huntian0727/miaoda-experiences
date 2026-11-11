// 把本地源码推进妙搭沙箱工作区（走 /api/dev/write-files，绕开 git 凭证）
// 写完后 vite 自动 HMR / nest --watch 自动重启，不需要冷启动沙箱。
//
// 用法：
//   node push_files.cjs [选项] <相对路径> [相对路径...]
// 选项：
//   --base <url|path>  预览站点 base，如 https://xxx.aiforce.run/app/app_xxx 或 /app/app_xxx
//   --root <dir>       本地项目根，默认当前目录
//   --wait <ms>        写完后等待时间，默认 client 4s / 含 server 9s
//   --no-verify        跳过「写前写后模块长度比对」
//   --dry-run          只打印将要发送的文件，不真的写
// 环境变量：MIAODA_BASE、MIAODA_ROOT、MIAODA_AUTO_DIR
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT_DIR = path.join(__dirname);
const RUNTIME = process.env.MIAODA_AUTO_DIR || path.join(os.tmpdir(), 'miaoda-auto');

function usage(msg) {
  if (msg) console.error(`错误：${msg}\n`);
  console.error(
    [
      '用法：node push_files.cjs [选项] <相对路径> [...]',
      '  --base <url|path>  预览站点 base（也可用环境变量 MIAODA_BASE）',
      '  --root <dir>       本地项目根，默认当前目录',
      '  --wait <ms>        写完后等待时间',
      '  --no-verify        跳过写前写后比对',
      '  --no-restore       投递后不回到原页面（默认会回去）',
      '  --dry-run          只打印，不写',
    ].join('\n'),
  );
  process.exit(1);
}

// ---------- 参数解析 ----------
const argv = process.argv.slice(2);
const files = [];
let base = process.env.MIAODA_BASE || '';
let projectRoot = process.env.MIAODA_ROOT || process.cwd();
let waitMs = 0;
let verify = true;
let dryRun = false;
let restorePage = true;

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--base') base = argv[++i] || '';
  else if (arg === '--root') projectRoot = argv[++i] || projectRoot;
  else if (arg === '--wait') waitMs = Number(argv[++i] || 0);
  else if (arg === '--no-verify') verify = false;
  else if (arg === '--no-restore') restorePage = false;
  else if (arg === '--dry-run') dryRun = true;
  else if (arg.startsWith('--')) usage(`未知参数 ${arg}`);
  else files.push(arg);
}

if (files.length === 0) usage('没有指定要推送的文件');
if (!base) usage('缺少 --base（或环境变量 MIAODA_BASE）');

// ---------- base 归一化 ----------
/** 把 base 统一成「同源相对路径」，避免跨域 */
function basePath(raw) {
  let p = raw.trim();
  if (/^https?:\/\//i.test(p)) p = new URL(p).pathname;
  // 只给 app_id 也行，最省事（也避开 Git Bash 对 / 开头参数的路径转换）
  if (/^app_[A-Za-z0-9]+$/.test(p)) p = `/app/${p}`;
  if (/^[A-Za-z]:[\\/]/.test(p)) {
    usage(
      'base 被 shell 转成了 Windows 路径（Git Bash 把 / 开头的参数当路径处理）。' +
        '请改传完整 URL 或只传 app_id，也可加 MSYS_NO_PATHCONV=1。',
    );
  }
  return p.replace(/\/+$/, '');
}

const BASE = basePath(base);

function apiUrl(suffix) {
  return `${BASE}${suffix}`;
}

/** vite 服务模块的路径就是 base + '/' + 相对路径 */
function moduleUrl(relative) {
  return `${BASE}/${relative.replace(/^\/+/, '')}`;
}

// ---------- 读文件 ----------
const payload = [];
let hasServer = false;

for (const rel of files) {
  const abs = path.resolve(projectRoot, rel);
  if (!fs.existsSync(abs)) usage(`文件不存在：${rel}`);
  const content = fs.readFileSync(abs, 'utf8');
  payload.push({ path: rel, content });
  if (rel.startsWith('server/') || rel.startsWith('shared/')) hasServer = true;
}

if (!waitMs) waitMs = hasServer ? 9000 : 4000;

const watch = payload.map((f) => f.path).filter((p) => p.startsWith('client/src/'));

console.log(`项目根：${projectRoot}`);
console.log(`目标：${BASE}`);
console.log(`文件 ${payload.length} 个（${hasServer ? '含服务端，会触发重启' : '前端，走 HMR'}）：`);
for (const f of payload) {
  console.log(`  - ${f.path}  ${Buffer.byteLength(f.content, 'utf8')} bytes`);
}

if (dryRun) {
  console.log('\n--dry-run，未写入。');
  process.exit(0);
}

// ---------- 构造页面内执行脚本 ----------
// 一次 eval 里完成：写前探测 → 写 → 等待 → 写后探测，避免多次往返
const script = `(async () => {
  const CK = (document.cookie.match(/suda-csrf-token=([^;]+)/) || [])[1] || '';
  const API = ${JSON.stringify(apiUrl('/api/dev/write-files'))};
  const FILES = ${JSON.stringify(payload)};
  const WATCH = ${JSON.stringify(watch)};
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
      method: 'POST',
      headers: { 'x-suda-csrf-token': CK, 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: FILES }),
    });
    status = r.status;
    body = (await r.text()).slice(0, 1500);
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

if (!fs.existsSync(RUNTIME)) fs.mkdirSync(RUNTIME, { recursive: true });
const id = `push_${Date.now()}`;
const scriptPath = path.join(RUNTIME, `${id}.js`);
fs.writeFileSync(scriptPath, script, 'utf8');

// ---------- 投递前把页面切到同源纯 JSON 页 ----------
// 直接在业务页 eval 时，写文件会触发 vite HMR / nest 重启造成的整页 reload，
// 正在 await 的 eval 上下文随之被销毁（Execution context was destroyed）。
// 换成 /api/dev/sync-status 这种同源 JSON 响应页：cookie 仍可用，但没有 vite client，不会被重载。
const STABLE_PATH = '/api/dev/sync-status';
const send = (cmdId, op, extra) => {
  const args = [path.join(ROOT_DIR, 'send.cjs'), cmdId, op];
  if (extra) args.push(extra);
  return execFileSync(process.execPath, args, { encoding: 'utf8', timeout: 120000 });
};

let originalUrl = '';
let restored = false;

/** 投递完回到原页面：否则浏览器会停在 JSON 响应页，后续 DOM/样式验证会静默失效 */
function restore() {
  if (restored || !restorePage || !originalUrl) return;
  restored = true;
  try {
    send(`back_${Date.now()}`, 'goto', originalUrl);
    console.log(`已回到原页面：${originalUrl}`);
  } catch (error) {
    console.warn(`回到原页面失败：${String(error.message || error).split('\n')[0]}`);
    console.warn(`浏览器可能仍停在 JSON 页，请手动 goto ${originalUrl} 后再做 DOM 验证。`);
  }
}

try {
  const currentUrl = JSON.parse(send(`nav_${Date.now()}_url`, 'url'));
  if (typeof currentUrl === 'string' && /^https?:/i.test(currentUrl)) {
    originalUrl = currentUrl;
    if (!currentUrl.includes(STABLE_PATH)) {
      const target = new URL(`${BASE}${STABLE_PATH}`, currentUrl).toString();
      send(`nav_${Date.now()}_goto`, 'goto', target);
      console.log(`已切到同源 JSON 页再投递：${target}`);
    } else {
      originalUrl = ''; // 本来就停在 JSON 页，没有可回退的目标
    }
  }
} catch (error) {
  // 拿不到当前页就按原样投递，让后面的报错暴露真实原因
  console.warn(`预切换页面失败（不影响继续投递）：${String(error.message || error).split('\n')[0]}`);
}

// ---------- 投递 ----------
let raw;
try {
  raw = execFileSync(process.execPath, [path.join(ROOT_DIR, 'send.cjs'), id, 'eval', scriptPath], {
    encoding: 'utf8',
    timeout: 240000,
  });
} catch (error) {
  console.error('投递失败：宿主机可能没在跑（node scripts/chrome_host.cjs）');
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

// ---------- 结果 ----------
if (result.error) {
  console.error(result.error);
  restore();
  process.exit(1);
}

console.log(`\nHTTP ${result.status}`);
let parsedBody = null;
try {
  parsedBody = JSON.parse(result.body);
} catch (error) {
  /* 非 JSON，下面原样打印 */
}

// 沙箱休眠时会返回 biz_status:toStart —— CLI 和接口都没有唤醒能力，只能人工去妙搭编辑器重启
if (result.body && result.body.includes('ErrorSandboxNotRunning')) {
  console.error(
    '\n沙箱当前是休眠状态（biz_status:toStart），写文件接口不可用。\n' +
      'miaoda-cli 和本脚本都没有唤醒能力：请在妙搭编辑器里打开该应用并点一次「重启/预览」，\n' +
      '等 sync-status 返回 200 后重新执行本条推送即可。',
  );
  restore();
  process.exit(1);
}

if (parsedBody && parsedBody.written) {
  console.log(`已写入 ${parsedBody.written.length} 个：`);
  for (const w of parsedBody.written) console.log(`  ✓ ${w.path} (${w.bytes} bytes)`);
  if (parsedBody.skipped && parsedBody.skipped.length > 0) {
    console.log('被跳过：');
    for (const s of parsedBody.skipped) console.log(`  ✗ ${s.path} — ${s.reason}`);
  }
} else {
  console.log(result.body);
}

if (verify && result.verify && result.verify.length > 0) {
  console.log('\n模块长度（仅供参考）：');
  for (const v of result.verify) {
    const mark = v.changed ? '长度变化' : '长度相同';
    console.log(`  ${mark}  ${v.path}  ${JSON.stringify(v.before)} → ${JSON.stringify(v.after)}`);
  }
  // 实测：同内容重写也会让长度变化（vite 在转换产物里给 import 加了带时间戳的查询串）。
  // 所以长度只能当"请求确实落地了"的旁证，不能当"内容变了"的证据。
  console.log(
    '  ⚠️ 长度受 vite 转换产物时间戳影响：同内容重写也会变化，不能作为内容变更证据。\n' +
      '     要证明线上是新代码，用 probe.cjs 在模块里搜特征字符串。',
  );
} else if (verify) {
  console.log('\n（没有 client/src 文件，跳过模块比对；服务端文件只能靠 sync-status 的 dirty 验证）');
}

if (hasServer) {
  console.log('\n已写入 server/ 或 shared/，nest --watch 正在重启，接口可能短暂 503。');
}

console.log(`\n脚本存档：${scriptPath}`);

restore();
