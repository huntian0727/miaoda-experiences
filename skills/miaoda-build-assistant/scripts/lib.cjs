// 纯函数工具，供 host/send/push/probe 复用，也被 tests 直接单测。无副作用、不联网。
const fs = require('fs');
const os = require('os');
const path = require('path');

const SANDBOX_ORIGIN_RE = /^https:\/\/[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.aiforce\.run$/i;

/**
 * 把用户给的 base 归一化成「同源路径」，例如 app_abc123 / /app/app_abc123 / 完整 URL 都变成 /app/app_abc123。
 * 抛错而不是静默纠正：静默纠正会让请求打到错地址还不报错，那种坑很难查。
 */
function normalizeBase(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('缺少 --base（或环境变量 MIAODA_BASE）');
  let value = raw.trim();

  if (/^https?:\/\//i.test(value)) {
    const parsed = new URL(value);
    if (!isSandboxOrigin(parsed.origin) || parsed.username || parsed.password) throw new Error('请使用 HTTPS 预览地址');
    value = parsed.pathname;
    if (!value || value === '/') {
      throw new Error(`完整 URL 缺少 /app/<app_id> 路径段：${raw}`);
    }
  } else if (/^[A-Za-z]:[\\/]/.test(value)) {
    throw new Error(
      'base 被 shell 转成了 Windows 路径（Git Bash 会把 / 开头的参数当路径处理）。' +
        '请改传完整 URL 或只传 app_id，也可加 MSYS_NO_PATHCONV=1。',
    );
  }

  if (/^app_[A-Za-z0-9]+$/.test(value)) value = `/app/${value}`;
  value = value.replace(/\/+$/, '');

  if (!value.startsWith('/')) throw new Error(`base 不是合法路径：${raw}`);
  const match = value.match(/^\/app\/(app_[a-zA-Z0-9]+)(?:\/|$)/);
  if (!match) throw new Error('需要 /app/<app_id> 路径');
  return '/app/' + match[1];
}

/** 从完整 URL 中提取 origin；非 URL 返回空字符串 */
function extractOrigin(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw.trim())) return '';
  try {
    return new URL(raw.trim()).origin;
  } catch (error) {
    return '';
  }
}

/** 判断 origin 是否属于妙搭预览沙箱（*.aiforce.run） */
function isSandboxOrigin(origin) {
  return typeof origin === 'string' && SANDBOX_ORIGIN_RE.test(origin.trim());
}

/**
 * 运行时目录：命令队列、结果、锁、截图都放这里。
 * 默认用 ~/.miaoda-auto 而非 os.tmpdir()：IDE 后台任务与前台 Git Bash/PowerShell
 * 的 TMP/TEMP 往往指向不同目录，用 os.tmpdir() 会导致 host 与 send 读写两份队列而静默失联。
 */
function runtimeDir() {
  return process.env.MIAODA_AUTO_DIR || path.join(os.homedir(), '.miaoda-auto');
}

/**
 * 核对标记是否存在于本地同名文件。
 * 线上「缺标记」有两种原因：线上确实是旧代码，或者标记本身选错了。先查本地才能区分。
 */
function inspectMarkers(root, relative, markers) {
  const absolute = path.resolve(root, relative);
  if (!fs.existsSync(absolute)) {
    return { path: relative, exists: false, bytes: 0, missing: [...markers], root };
  }
  const text = fs.readFileSync(absolute, 'utf8');
  return {
    path: relative,
    exists: true,
    bytes: Buffer.byteLength(text, 'utf8'),
    missing: markers.filter((marker) => marker && !text.includes(marker)),
  };
}

// 仅有 app_id 时必须已在对应应用。完整 URL 允许主动导航。
function targetOrigin(current, base, requested) {
  const url = new URL(current);
  const origin = requested || url.origin;
  if (!isSandboxOrigin(origin) || (!requested && !url.pathname.startsWith(base + '/') && url.pathname !== base)) {
    throw new Error('当前页与目标应用不符，请提供完整预览 URL');
  }
  const embedded = new URL(origin).hostname.match(/(?:^|-)(app_[a-z0-9]+)(?:-|\.)/i);
  if (embedded && embedded[1] !== base.slice(5).toLowerCase()) throw new Error('域名与路径中的应用不一致');
  return origin;
}

module.exports = {
  targetOrigin,
  normalizeBase,
  extractOrigin,
  isSandboxOrigin,
  runtimeDir,
  inspectMarkers,
};
