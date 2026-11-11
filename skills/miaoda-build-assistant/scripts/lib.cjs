// 纯函数工具，供 push/probe 复用，也被 tests 直接单测。无副作用、不联网。
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * 把用户给的 base 归一化成「同源路径」，例如 app_abc123 / /app/app_abc123 / 完整 URL 都变成 /app/app_abc123。
 * 抛错而不是静默纠正：静默纠正会让请求打到错地址还不报错，那种坑很难查。
 */
function normalizeBase(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('缺少 --base（或环境变量 MIAODA_BASE）');
  let value = raw.trim();

  if (/^https?:\/\//i.test(value)) {
    value = new URL(value).pathname;
  } else if (/^[A-Za-z]:[\\/]/.test(value)) {
    throw new Error(
      'base 被 shell 转成了 Windows 路径（Git Bash 会把 / 开头的参数当路径处理）。' +
        '请改传完整 URL 或只传 app_id，也可加 MSYS_NO_PATHCONV=1。',
    );
  }

  if (/^app_[A-Za-z0-9]+$/.test(value)) value = `/app/${value}`;
  value = value.replace(/\/+$/, '');

  if (!value.startsWith('/')) throw new Error(`base 不是合法路径：${raw}`);
  return value;
}

/** 运行时目录：命令队列、结果、截图都放这里 */
function runtimeDir() {
  return process.env.MIAODA_AUTO_DIR || path.join(os.tmpdir(), 'miaoda-auto');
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

module.exports = { normalizeBase, runtimeDir, inspectMarkers };
