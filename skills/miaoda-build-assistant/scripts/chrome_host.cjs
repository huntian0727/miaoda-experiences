// 常驻浏览器宿主：拉起/附着本机 Chrome，按 cmds.jsonl 逐条执行命令，结果写回 results.jsonl
// 启动：node scripts/chrome_host.cjs
// 环境变量：
//   MIAODA_AUTO_DIR      运行时目录（cmds/results/截图），默认 %TMP%/miaoda-auto
//   MIAODA_CHROME_PROFILE  登录态 profile 目录，默认 ~/.miaoda-auto-chrome
//   MIAODA_PAGE_MATCH    选页 URL 子串优先级，逗号分隔，默认 miaoda.feishu.cn,aiforce.run
//   PLAYWRIGHT_MODULE    playwright 的 require 路径（默认自动探测）
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = process.env.MIAODA_AUTO_DIR || path.join(os.tmpdir(), 'miaoda-auto');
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
      /* 继续找下一个 */
    }
  }
  throw new Error(
    '找不到 playwright。请 `npm i -D playwright` 或设置环境变量 PLAYWRIGHT_MODULE 指向它。',
  );
}

const { chromium } = resolvePlaywright();

if (!fs.existsSync(ROOT)) fs.mkdirSync(ROOT, { recursive: true });

// 单实例锁：多个宿主机同时跑会共写 cmds.jsonl / results.jsonl，同一条命令被两边各取一次，
// 一个回 OK 一个回 ERR，send.cjs 就随机拿到失败结果（表现为「宿主机可能没在跑」的假故障）。
const LOCK = path.join(ROOT, 'chrome_host.lock');
const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return false;
  }
};
if (fs.existsSync(LOCK)) {
  const holder = Number(String(fs.readFileSync(LOCK, 'utf8')).trim());
  if (holder && holder !== process.pid && pidAlive(holder)) {
    console.error(
      `已有宿主机在运行（pid ${holder}），本次启动直接退出。\n` +
        `要重启就先结束它：kill ${holder}（Windows 用 taskkill /PID ${holder} /F），或删除 ${LOCK}`,
    );
    process.exit(0);
  }
  // 残留的锁（进程已死）直接接管
}
fs.writeFileSync(LOCK, String(process.pid));
const releaseLock = () => {
  try {
    if (String(fs.readFileSync(LOCK, 'utf8')).trim() === String(process.pid)) fs.unlinkSync(LOCK);
  } catch (error) {
    /* 锁已不在，无需处理 */
  }
};
process.on('exit', releaseLock);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    releaseLock();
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
    /* 日志写不进去不影响主流程 */
  }
  console.log(line);
};

const writeResult = (id, op, ok, value) => {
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
  // 用持久化 profile，登录一次长期有效
  let context;
  try {
    context = await chromium.launchPersistentContext(PROFILE, {
      headless: false,
      channel: 'chrome', // 本机装的 Chrome，比自带 chromium 稳
      viewport: null,
      args: ['--no-sandbox', '--disable-extensions', '--start-maximized'],
    });
  } catch (error) {
    log(`channel=chrome 启动失败（${error.message.split('\n')[0]}），退回默认 chromium`);
    context = await chromium.launchPersistentContext(PROFILE, {
      headless: false,
      viewport: null,
      args: ['--no-sandbox', '--disable-extensions', '--start-maximized'],
    });
  }

  log(`launched, pages=${context.pages().length}, profile=${PROFILE}`);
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
    const len = stat.size - offset;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, offset);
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
        writeResult(id, op, true, value);
      } catch (error) {
        const message = String(error.message || error).split('\n')[0];
        log(`ERR ${id} ${op}: ${message}`);
        writeResult(id, op, false, message);
      }
    }
  };

  setInterval(() => {
    tick().catch((error) => log(`tick error ${error.message}`));
  }, 500);
})();
