// 常驻浏览器宿主：用本机 Chrome + 持久化 profile 保住登录态，轮询 cmds.jsonl 执行命令。
// 启动：node scripts/host.cjs
// 环境变量：
//   MIAODA_AUTO_DIR        运行时目录（命令/结果/日志/截图），默认 ~/.miaoda-auto
//   MIAODA_CHROME_PROFILE  登录态 profile 目录，默认 ~/.miaoda-auto-chrome
//   MIAODA_PAGE_MATCH      选页 URL 子串优先级，逗号分隔，默认 miaoda.feishu.cn,aiforce.run
//   PLAYWRIGHT_MODULE      playwright 的 require 路径（默认自动探测）
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runtimeDir } = require('./lib.cjs');

const ROOT = runtimeDir();
const PROFILE =
  process.env.MIAODA_CHROME_PROFILE || path.join(os.homedir(), '.miaoda-auto-chrome');
const MATCHES = (process.env.MIAODA_PAGE_MATCH || 'miaoda.feishu.cn,aiforce.run')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const CMDS = path.join(ROOT, 'cmds.jsonl');
const RES = path.join(ROOT, 'results.jsonl');
const LOG = path.join(ROOT, 'host.log');

function resolvePlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    'playwright',
    'playwright-core',
    process.env.APPDATA &&
      path.join(process.env.APPDATA, 'npm/node_modules/@playwright/cli/node_modules/playwright'),
    process.env.APPDATA && path.join(process.env.APPDATA, 'npm/node_modules/playwright'),
    '/usr/lib/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (error) {
      /* 试下一个 */
    }
  }
  throw new Error(
    '找不到 playwright。请 `npm i playwright`，或设置 PLAYWRIGHT_MODULE 指向安装位置。',
  );
}

const { chromium } = resolvePlaywright();

if (!fs.existsSync(ROOT)) fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });

// 单实例锁：两个宿主会共写 cmds/results，同一条命令被各取一次，一个回 OK 一个回 ERR，
// 调用方随机拿到失败结果，看起来像「宿主没在跑」。锁文件存 pid，进程已死则接管。
const LOCK = path.join(ROOT, 'host.lock');
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return false;
  }
};
if (fs.existsSync(LOCK)) {
  const holder = Number(String(fs.readFileSync(LOCK, 'utf8')).trim());
  if (holder && holder !== process.pid && alive(holder)) {
    console.error(
      `已有宿主在运行（pid ${holder}，目录 ${ROOT}），本次启动直接退出。\n` +
        `要重启先结束它：kill ${holder}（Windows: taskkill /PID ${holder} /F），或删除 ${LOCK}`,
    );
    process.exit(0);
  }
}
fs.writeFileSync(LOCK, String(process.pid));
const release = () => {
  try {
    if (String(fs.readFileSync(LOCK, 'utf8')).trim() === String(process.pid)) fs.unlinkSync(LOCK);
  } catch (error) {
    /* 锁已不在 */
  }
};
process.on('exit', release);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    release();
    process.exit(0);
  });
}

fs.writeFileSync(CMDS, '');
fs.writeFileSync(RES, '');

const log = (msg) => {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try {
    fs.appendFileSync(LOG, line + '\n');
  } catch (error) {
    /* 日志失败不影响主流程 */
  }
  console.log(line);
};

const pushResult = (id, op, ok, value) => {
  fs.appendFileSync(RES, JSON.stringify({ type: 'result', id, op, ok, value }) + '\n');
};

const pickPage = (context) => {
  const pages = context.pages();
  for (const key of MATCHES) {
    const hit = pages.find((page) => page.url().includes(key));
    if (hit) return hit;
  }
  return pages[0];
};

(async () => {
  let context;
  try {
    context = await chromium.launchPersistentContext(PROFILE, {
      headless: false,
      channel: 'chrome',
      viewport: null,
      args: ['--no-sandbox', '--disable-extensions', '--start-maximized'],
    });
  } catch (error) {
    log(`channel=chrome 启动失败（${String(error.message).split('\n')[0]}），退回默认 chromium`);
    context = await chromium.launchPersistentContext(PROFILE, {
      headless: false,
      viewport: null,
      args: ['--no-sandbox', '--disable-extensions', '--start-maximized'],
    });
  }

  log(`launched, pages=${context.pages().length}, runtime=${ROOT}, profile=${PROFILE}`);
  if (context.pages().length === 0) await context.newPage();

  let offset = 0;
  let buffer = '';

  const tick = async () => {
    let stat;
    try {
      stat = fs.statSync(CMDS);
    } catch (error) {
      return;
    }
    if (stat.size <= offset) return;

    const fd = fs.openSync(CMDS, 'r');
    const buf = Buffer.alloc(stat.size - offset);
    fs.readSync(fd, buf, 0, buf.length, offset);
    fs.closeSync(fd);
    offset = stat.size;

    buffer += buf.toString('utf8');
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      let cmd;
      try {
        cmd = JSON.parse(line);
      } catch (error) {
        continue;
      }
      const { id, op } = cmd;
      try {
        let page = pickPage(context);
        if (!page) page = await context.newPage();
        if (!page) throw new Error('没有可用标签页');

        let value;
        switch (op) {
          case 'url':
            value = page.url();
            break;
          case 'title':
            value = await page.title();
            break;
          case 'goto':
            await page.goto(cmd.url, { waitUntil: cmd.waitUntil || 'load', timeout: 60000 });
            value = page.url();
            break;
          case 'wait':
            await page.waitForTimeout(cmd.ms || 1000);
            value = 'waited';
            break;
          case 'click':
            await page.locator(cmd.sel).first().click({ timeout: 20000 });
            value = 'clicked';
            break;
          case 'type':
            await page.keyboard.type(cmd.text, { delay: 8 });
            value = 'typed';
            break;
          case 'press':
            await page.keyboard.press(cmd.keys);
            value = `pressed:${cmd.keys}`;
            break;
          case 'count':
            value = await page.locator(cmd.sel).count();
            break;
          case 'text':
            value = await page.locator(cmd.sel).first().innerText({ timeout: 20000 });
            break;
          case 'eval':
            value = await page.evaluate(cmd.js);
            break;
          case 'shot': {
            const file = path.join(ROOT, `${cmd.name}.png`);
            await page.screenshot({ path: file, fullPage: cmd.full !== false });
            value = file;
            break;
          }
          default:
            throw new Error(`未知 op: ${op}`);
        }
        log(`OK ${id} ${op}`);
        pushResult(id, op, true, value);
      } catch (error) {
        const message = String(error.message || error).split('\n')[0];
        log(`ERR ${id} ${op}: ${message}`);
        pushResult(id, op, false, message);
      }
    }
  };

  setInterval(() => {
    tick().catch((error) => log(`tick error ${error.message}`));
  }, 500);
})();
