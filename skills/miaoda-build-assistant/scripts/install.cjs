// 把技能同步到某个 skills 目录，供跨项目使用。
// 用法：node install.cjs [目标父目录] [--dry-run] [--clean]
//   默认装到 ~/.workbuddy/skills（WorkBuddy 用户级技能目录）
//   想装进某个妙搭项目：node install.cjs <项目>/.agents/skills
//   --clean  删除目标目录里源已不存在的文件（跨版本重命名后需要，否则旧脚本会留在原地）
const fs = require('fs');
const os = require('os');
const path = require('path');

const SOURCE = path.resolve(__dirname, '..');
const NAME = path.basename(SOURCE);

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const clean = argv.includes('--clean');
const target = argv.find((arg) => !arg.startsWith('--')) || path.join(os.homedir(), '.workbuddy', 'skills');
const dest = path.join(target, NAME);

console.log(`源：  ${SOURCE}`);
console.log(`目标：${dest}`);

if (path.resolve(dest) === SOURCE) {
  console.error('源和目标是同一个目录，无需安装。');
  process.exit(1);
}

if (dryRun) {
  console.log('--dry-run，未复制。');
  process.exit(0);
}

/**
 * 手写递归复制。不用 fs.cpSync：在 Windows + Node 22 上复制这个目录会让进程静默退出
 * （exit 127，没有异常也没有堆栈），排查成本远高于这几行代码。
 */
function copyDir(src, dst, stats) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(from, to, stats);
    else if (entry.isFile()) {
      fs.copyFileSync(from, to);
      stats.files += 1;
    }
  }
}

const stats = { files: 0 };
fs.mkdirSync(target, { recursive: true });
copyDir(SOURCE, dest, stats);

if (!fs.existsSync(path.join(dest, 'SKILL.md'))) {
  console.error('复制后没找到 SKILL.md，请检查权限。');
  process.exit(1);
}

console.log(`已安装（${stats.files} 个文件）。重开一个会话后才会出现在技能列表里。`);

// ---------- 清理目标里源已不存在的文件 ----------
const listFiles = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full)];
  });

const incoming = new Set(listFiles(SOURCE));
const stale = listFiles(dest).filter((file) => !incoming.has(file));

if (stale.length === 0) process.exit(0);

console.log(`\n目标里存在源中没有的文件（${stale.length} 个，通常是旧版本残留）：`);
for (const file of stale) console.log(`  - ${file}`);

if (!clean) {
  console.log('\n未删除。确认是旧版本残留后，加 --clean 重新执行即可清掉。');
  process.exit(0);
}

for (const file of stale) fs.unlinkSync(path.join(dest, file));
// 自底向上删空目录，避免留下 references/ 这类空壳
const pruneEmpty = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const full = path.join(dir, entry.name);
      pruneEmpty(full);
      if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
    }
  }
};
pruneEmpty(dest);
console.log(`\n已清理 ${stale.length} 个旧文件。`);

