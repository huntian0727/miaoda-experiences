// 只读探测：沙箱工作区状态 + 线上模块里是否有指定特征字符串。
// 说清「是不是新代码」这件事，靠的是标记命中；脚本还会先核对标记在本机文件里是否存在，
// 否则「线上没有」和「标记写错了」看起来一模一样。
//
// 用法：node probe.cjs --base <app_id|url> [--root <本地项目根>]
//          --file client/src/pages/foo/Foo.tsx --marker <本次新增的标识符> [--marker ...]
// 环境变量：MIAODA_BASE、MIAODA_ROOT、MIAODA_AUTO_DIR
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { normalizeBase, runtimeDir, inspectMarkers } = require('./lib.cjs');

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

const script = `(async () => {
  const CK = (document.cookie.match(/suda-csrf-token=([^;]+)/) || [])[1] || '';
  const BASE = ${JSON.stringify(BASE)};
  const out = { base: BASE, csrf: CK ? 'present' : 'missing' };

  if (${withStatus}) {
    try {
      const r = await fetch(BASE + '/api/dev/sync-status', { headers: { 'x-suda-csrf-token': CK } });
      const text = await r.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (e) { /* 非 JSON */ }
      out.syncStatus = parsed || { httpStatus: r.status, raw: text.slice(0, 400) };
    } catch (e) {
      out.syncStatus = { error: String(e) };
    }
  }

  out.files = [];
  for (const g of ${JSON.stringify(groups)}) {
    const item = { path: g.file, markers: {} };
    try {
      const r = await fetch(BASE + '/' + g.file + '?t=' + Date.now());
      const text = await r.text();
      item.httpStatus = r.status;
      item.len = text.length;
      item.viteModule = text.includes('__vite__createHotContext');
      for (const m of g.markers) item.markers[m] = text.includes(m);
    } catch (e) {
      item.error = String(e);
    }
    out.files.push(item);
  }
  return JSON.stringify(out);
})()`;

if (!fs.existsSync(RUNTIME)) fs.mkdirSync(RUNTIME, { recursive: true });
const scriptPath = path.join(RUNTIME, `probe_${Date.now()}.js`);
fs.writeFileSync(scriptPath, script, 'utf8');

let raw;
try {
  raw = execFileSync(
    process.execPath,
    [path.join(SCRIPT_DIR, 'send.cjs'), `probe_${Date.now()}`, 'eval', scriptPath],
    { encoding: 'utf8', timeout: 240000 },
  );
} catch (error) {
  console.error('投递失败：宿主可能没在跑（node scripts/host.cjs）');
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

for (const item of result.files || []) {
  item.local = inspectMarkers(projectRoot, item.path, Object.keys(item.markers || {}));
}

console.log(JSON.stringify(result, null, 2));

const files = result.files || [];
const unusable = files.filter((f) => !f.local.exists || f.local.missing.length > 0);
const allHit =
  files.length > 0 && files.every((f) => f.httpStatus === 200 && Object.values(f.markers || {}).every(Boolean));

if (files.length === 0) {
  console.log('\n结论：未指定文件，只返回了沙箱状态。');
} else if (unusable.length > 0) {
  for (const f of unusable) {
    if (!f.local.exists) console.log(`⚠️ 本地找不到 ${f.path}（根：${f.local.root}）`);
    else console.log(`⚠️ 标记在本地文件里就不存在：${f.local.missing.join('、')}（${f.path}）`);
  }
  console.log('\n结论：⚠️ 标记不可用，本次结果不能作为版本判据。换成该文件里真实存在的标识符再探一次。');
} else {
  console.log(
    `\n结论：${allHit ? '✅ 标记全部命中，线上已是新代码' : '❌ 标记在本地存在但线上缺失，线上可能还是旧代码'}`,
  );
}
