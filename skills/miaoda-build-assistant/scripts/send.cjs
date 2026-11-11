// 向已登录的 Chrome 投递一条命令并等结果。
// 用法：node send.cjs <id> <op> [payload]
//   op: url | title | goto | wait | click | type | press | count | text | eval | shot
//   eval 的 payload 是 js 文件路径（别在命令行里塞多行 JS）；goto 是 URL
// 环境变量：MIAODA_AUTO_DIR（默认系统临时目录/miaoda-auto）、MIAODA_AUTO_TIMEOUT（默认 180000）
const fs = require('fs');
const path = require('path');
const { runtimeDir } = require('./lib.cjs');

const ROOT = runtimeDir();
const CMDS = path.join(ROOT, 'cmds.jsonl');
const RES = path.join(ROOT, 'results.jsonl');
const TIMEOUT = Number(process.env.MIAODA_AUTO_TIMEOUT || 180000);

const [id, op, extra] = process.argv.slice(2);

if (!id || !op) {
  console.error('用法: node send.cjs <id> <op> [payload]');
  console.error('  op: url|title|goto|wait|click|type|press|count|text|eval|shot');
  process.exit(1);
}

const cmd = { id, op };
if (op === 'eval') cmd.js = fs.readFileSync(extra, 'utf8');
else if (op === 'goto') {
  cmd.url = extra;
  cmd.waitUntil = 'load';
} else if (op === 'wait') cmd.ms = Number(extra);
else if (op === 'click' || op === 'text' || op === 'count') cmd.sel = extra;
else if (op === 'shot') {
  cmd.name = extra;
  cmd.full = true;
} else if (op === 'press') cmd.keys = extra;
else if (extra) cmd.text = extra;

if (!fs.existsSync(ROOT)) fs.mkdirSync(ROOT, { recursive: true });
fs.appendFileSync(CMDS, JSON.stringify(cmd) + '\n');

const deadline = Date.now() + TIMEOUT;
const timer = setInterval(() => {
  let lines = [];
  try {
    lines = fs.readFileSync(RES, 'utf8').split('\n').filter(Boolean);
  } catch (error) {
    lines = [];
  }
  for (const line of lines) {
    let item;
    try {
      item = JSON.parse(line);
    } catch (error) {
      continue;
    }
    if (item.type === 'result' && item.id === id) {
      clearInterval(timer);
      console.log(JSON.stringify(item.ok ? item.value : { error: item.value }, null, 2));
      process.exit(item.ok ? 0 : 1);
    }
  }
  if (Date.now() > deadline) {
    clearInterval(timer);
    console.error(`TIMEOUT waiting for ${id}（宿主在跑吗？node scripts/host.cjs）`);
    process.exit(2);
  }
}, 700);
