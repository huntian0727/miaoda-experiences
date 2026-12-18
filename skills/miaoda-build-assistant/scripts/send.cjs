// 向已登录的 Chrome 投递一条命令并等结果。
// 用法：node send.cjs <id> <op> [payload]
//   op: url | title | goto | wait | click | type | press | count | text | eval | shot
//   eval 的 payload 是 js 文件路径（别在命令行里塞多行 JS）；goto 是 URL
// 环境变量：MIAODA_AUTO_DIR（默认 ~/.miaoda-auto）、MIAODA_AUTO_TIMEOUT（默认 180000）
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

if (!fs.existsSync(ROOT)) fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });

// 显示编号可以重复，队列中的请求编号必须唯一。避免改写其他请求的回执。
cmd.id = id + ':' + require('node:crypto').randomUUID();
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
    if (item.type === 'result' && item.id === cmd.id) {
      clearInterval(timer);
      console.log(JSON.stringify(item.ok ? item.value : { error: item.value }, null, 2));
      process.exit(item.ok ? 0 : 1);
    }
  }
  if (Date.now() > deadline) {
    clearInterval(timer);
    console.error(
      `TIMEOUT waiting for ${id}（目录 ${ROOT}；请确认宿主在跑且 MIAODA_AUTO_DIR 一致：node scripts/host.cjs）`,
    );
    process.exit(2);
  }
}, 700);
