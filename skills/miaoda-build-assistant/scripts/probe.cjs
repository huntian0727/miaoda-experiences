// 只读探测：确认沙箱工作区状态 + 线上模块里是否含有指定特征字符串
// 用法：
//   node probe.cjs --base <url|path> [--root <本地项目根>] [--file <相对路径> --marker <字符串>]...
// 示例：
//   node probe.cjs --base app_xxx --root . \
//     --file client/src/pages/home.tsx --marker USAGE_LEGEND --marker 闲置
//
// 标记必须取自被探测文件本身。脚本会先在本地同名文件里核对标记是否存在：
// 本地都没有的字符串，线上命中与否都不能说明版本问题（属于选错标记）。
// 环境变量：MIAODA_BASE、MIAODA_ROOT、MIAODA_AUTO_DIR
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const RUNTIME = process.env.MIAODA_AUTO_DIR || path.join(os.tmpdir(), 'miaoda-auto');

const argv = process.argv.slice(2);
let base = process.env.MIAODA_BASE || '';
let withStatus = true;
let projectRoot = process.env.MIAODA_ROOT || process.cwd();
const groups = [];

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--base') base = argv[++i] || '';
  else if (arg === '--root') projectRoot = argv[++i] || projectRoot;
  else if (arg === '--no-status') withStatus = false;
  else if (arg === '--file') groups.push({ file: argv[++i] || '', markers: [] });
  else if (arg === '--marker') {
    if (groups.length === 0) groups.push({ file: 'client/src/app.tsx', markers: [] });
    groups[groups.length - 1].markers.push(argv[++i] || '');
  } else {
    console.error(`未知参数 ${arg}`);
    process.exit(1);
  }
}

if (!base) {
  console.error(
    '用法：node probe.cjs --base <url|app_id> [--root <本地项目根>] [--file <rel> --marker <s>]...',
  );
  process.exit(1);
}

/** 本地同名文件预检：标记在本地就不存在时，线上结果没有判据价值 */
function inspectLocal(relative, markers) {
  const absolute = path.resolve(projectRoot, relative);
  if (!fs.existsSync(absolute)) return { root: projectRoot, exists: false, missingMarkers: markers };
  const text = fs.readFileSync(absolute, 'utf8');
  return {
    exists: true,
    bytes: Buffer.byteLength(text, 'utf8'),
    missingMarkers: markers.filter((m) => m && !text.includes(m)),
  };
}

function basePath(raw) {
  let p = raw.trim();
  if (/^https?:\/\//i.test(p)) p = new URL(p).pathname;
  // 只给 app_id 也行，最省事（也避开 Git Bash 对 / 开头参数的路径转换）
  if (/^app_[A-Za-z0-9]+$/.test(p)) p = `/app/${p}`;
  if (/^[A-Za-z]:[\\/]/.test(p)) {
    console.error(
      'base 被 shell 转成了 Windows 路径（Git Bash 把 / 开头的参数当路径处理）。\n' +
        '请改传完整 URL，或只传 app_id；也可加 MSYS_NO_PATHCONV=1。',
    );
    process.exit(1);
  }
  return p.replace(/\/+$/, '');
}

const BASE = basePath(base);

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
      out.syncStatus = parsed || { status: r.status, raw: text.slice(0, 400) };
      if (!parsed) out.syncStatusStatus = r.status;
    } catch (e) {
      out.syncStatus = { error: String(e) };
    }
  }

  out.files = [];
  const groups = ${JSON.stringify(groups)};
  for (const g of groups) {
    const item = { path: g.file, markers: {} };
    try {
      const r = await fetch(BASE + '/' + g.file + '?t=' + Date.now());
      const text = await r.text();
      item.status = r.status;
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
const id = `probe_${Date.now()}`;
const scriptPath = path.join(RUNTIME, `${id}.js`);
fs.writeFileSync(scriptPath, script, 'utf8');

let raw;
try {
  raw = execFileSync(process.execPath, [path.join(__dirname, 'send.cjs'), id, 'eval', scriptPath], {
    encoding: 'utf8',
    timeout: 240000,
  });
} catch (error) {
  console.error('投递失败：宿主机可能没在跑（node scripts/chrome_host.cjs）');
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

// 把本地预检结果并进输出，方便一眼看出「标记选错了」还是「线上是旧代码」
for (const f of result.files || []) {
  f.local = inspectLocal(f.path, Object.keys(f.markers || {}));
}

console.log(JSON.stringify(result, null, 2));

// 汇总一行结论，方便脚本里 grep
const files = result.files || [];
const unusable = files.filter((f) => !f.local.exists || f.local.missingMarkers.length > 0);
const allHit = files.length > 0 && files.every(
  (f) => f.status === 200 && Object.values(f.markers || {}).every(Boolean),
);

if (unusable.length > 0) {
  for (const f of unusable) {
    if (!f.local.exists) {
      console.log(`⚠️ 本地找不到 ${f.path}（根：${f.local.root}），无法确认标记是否有效`);
    } else if (f.local.missingMarkers.length > 0) {
      console.log(`⚠️ 标记在本地文件里就不存在：${f.local.missingMarkers.join('、')}（${f.path}）`);
    }
  }
  console.log('\n结论：⚠️ 标记不可用，本次结果不能作为版本判据。改用被改文件里的真实标识符再探一次。');
} else if (files.length > 0) {
  console.log(`\n结论：${allHit ? '✅ 全部特征命中，线上已是新代码' : '❌ 标记在本地存在但线上缺失，线上可能还是旧代码'}`);
}
