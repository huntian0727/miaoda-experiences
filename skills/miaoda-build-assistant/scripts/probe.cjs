// 只读探测：沙箱工作区状态 + 线上模块里是否有指定特征字符串。
// 说清「是不是新代码」这件事，靠的是标记命中；脚本还会先核对标记在本机文件里是否存在，
// 并核对宿主当前 origin 是否在 *.aiforce.run 沙箱源，避免把错源 HTML 壳误判成「线上旧代码」。
//
// 用法：node probe.cjs --base <app_id|url> [--root <本地项目根>]
//          --file client/src/pages/foo/Foo.tsx --marker <本次新增的标识符> [--marker ...]
// 环境变量：MIAODA_BASE、MIAODA_ROOT、MIAODA_AUTO_DIR
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { normalizeBase, extractOrigin, targetOrigin, runtimeDir, inspectMarkers } = require('./lib.cjs');

const SCRIPT_DIR = __dirname;
const RUNTIME = runtimeDir();

const argv = process.argv.slice(2);
let base = process.env.MIAODA_BASE || '';
let projectRoot = process.env.MIAODA_ROOT || process.cwd();
let withStatus = true;
const groups = [];

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--base') base = argv[++i] || '';
  else if (arg === '--root') projectRoot = argv[++i] || projectRoot;
  else if (arg === '--no-status') withStatus = false;
  else if (arg === '--file') groups.push({ file: argv[++i] || '', markers: [] });
  else if (arg === '--marker') {
    if (groups.length === 0) groups.push({ file: 'client/src/index.tsx', markers: [] });
    groups[groups.length - 1].markers.push(argv[++i] || '');
  } else if (arg === '--help' || arg === '-h') {
    console.log('用法：node probe.cjs --base <app_id|url> [--root <dir>] --file <相对路径> --marker <字符串>');
    process.exit(0);
  } else {
    console.error(`未知参数 ${arg}`);
    process.exit(1);
  }
}

if (!base) {
  console.error('用法：node probe.cjs --base <app_id|url> [--root <dir>] --file <相对路径> --marker <字符串>');
  process.exit(1);
}

let BASE;
try {
  BASE = normalizeBase(base);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const baseOrigin = extractOrigin(base);

const send = (id, op, extra) => {
  const args = [path.join(SCRIPT_DIR, 'send.cjs'), id, op];
  if (extra) args.push(extra);
  return execFileSync(process.execPath, args, { encoding: 'utf8', timeout: 240000 });
};

for (const { file, markers } of groups) {
  if (!file.startsWith('client/src/') || file.includes('..') || /[?#\\\\]/.test(file) ||
      !markers.length || markers.some(m => !m.trim() || m.startsWith('--'))) {
    console.error('每个 client/src 文件都需要非空 --marker');
    process.exit(1);
  }
}
let origin;
try {
  const current = new URL(JSON.parse(send('url', 'url')));
  origin = targetOrigin(current.href, BASE, baseOrigin);
  if (current.origin !== origin || !(current.pathname + '/').startsWith(BASE + '/')) {
    send('preview', 'goto', origin + BASE + '/');
  }
} catch (error) {
  console.error('无法确认预览目标：' + error.message.split('\n')[0]);
  process.exit(1);
}

const script = `(async () => {
  if (location.origin !== ${JSON.stringify(origin)} || !(location.pathname + '/').startsWith(${JSON.stringify(BASE + '/')})) {
    return JSON.stringify({error: '页面不在目标预览应用，停止探测'});
  }
  const CK = (document.cookie.match(/suda-csrf-token=([^;]+)/) || [])[1] || '';
  const BASE = ${JSON.stringify(BASE)};
  const out = { origin: location.origin, base: BASE, csrf: CK ? 'present' : 'missing' };

  if (${withStatus}) {
    try {
      const r = await fetch(BASE + '/api/dev/sync-status', { headers: { 'x-suda-csrf-token': CK } });
      const text = await r.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (e) { /* 非 JSON */ }
      out.syncStatus = parsed;
      out.statusValid = r.ok && !r.redirected && typeof parsed?.branch === 'string';
    } catch (e) {
      out.syncStatus = { error: String(e) };
    }
  }

  out.files = [];
  for (const g of ${JSON.stringify(groups)}) {
    const item = { path: g.file, markers: Object.create(null) };
    try {
      const r = await fetch(BASE + '/' + g.file + '?t=' + Date.now());
      const text = await r.text();
      item.httpStatus = r.status;
      item.len = text.length;
      const mime = r.headers.get('content-type') || '';
      item.viteModule = !r.redirected && /javascript|ecmascript/i.test(mime) && !text.trimStart().startsWith('<');
      for (const m of g.markers) item.markers[m] = text.includes(m);
    } catch (e) {
      item.error = String(e);
    }
    out.files.push(item);
  }
  return JSON.stringify(out);
})()`;

if (!fs.existsSync(RUNTIME)) fs.mkdirSync(RUNTIME, { recursive: true, mode: 0o700 });
const scriptPath = path.join(RUNTIME, `probe_${process.pid}_${Date.now()}.js`);
fs.writeFileSync(scriptPath, script, 'utf8');

let raw;
try {
  raw = send(`probe_${Date.now()}`, 'eval', scriptPath);
} catch (error) {
  console.error(`投递失败：宿主可能没在跑或目录不一致（${RUNTIME}，node scripts/host.cjs）`);
  console.error(String(error.stdout || error.message).slice(0, 500));
  process.exit(1);
}

let result;
try {
  result = JSON.parse(JSON.parse(raw));
} catch (error) {
  console.error(raw.slice(0, 800));
  process.exit(1);
}

if (result.origin !== origin || !Array.isArray(result.files) || result.files.length !== groups.length) {
  console.error(result.error || '预览响应与目标不一致');
  process.exit(1);
}
const files = result.files;
for (const [i, item] of files.entries()) {
  item.local = inspectMarkers(projectRoot, groups[i].file, groups[i].markers);
}
console.log(JSON.stringify(result, null, 2));
const unusable = files.filter(f => !f.local.exists || f.local.missing.length);
const nonVite = files.filter((f) => f.httpStatus === 200 && !f.viteModule);
const allHit = files.every((f, i) => f.path === groups[i].file && f.httpStatus === 200 &&
  f.viteModule && groups[i].markers.every(m => f.markers?.[m] === true));
if (!allHit || (!files.length && !result.statusValid)) process.exitCode = 1;
if (!files.length) {
  console.log(result.statusValid ? '已读取沙箱状态，未验证版本。' : '无法取得有效的 sync-status，请检查登录和接口。');
} else if (unusable.length > 0) {
  for (const f of unusable) {
    if (!f.local.exists) console.log(`⚠️ 本地找不到 ${f.path}（根：${f.local.root}）`);
    else console.log(`⚠️ 标记在本地文件里就不存在：${f.local.missing.join('、')}（${f.path}）`);
  }
  console.log('\n结论：⚠️ 标记不可用，本次结果不能作为版本判据。换成该文件里真实存在的标识符再探一次。');
} else if (files.some(f => f.httpStatus !== 200)) {
  console.log('模块请求失败，无法判断版本。');
} else if (nonVite.length > 0) {
  console.log(
    `\n结论：⚠️ 响应返回 HTTP 200 但未取得直接返回的 JavaScript 模块（${nonVite.map((f) => f.path).join('、')}），` +
      '可能命中了 SPA 兜底 HTML 或登录重定向，不能作为版本判据。',
  );
} else {
  console.log(
    `\n结论：${allHit ? '✅ 标记全部命中，目标预览模块含指定标记' : '❌ 标记在本地存在但预览模块缺失，请核对编译产物和版本'}`,
  );
}
