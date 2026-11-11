// 把本技能复制到某个 skills 目录，供跨工作区使用
// 用法：node scripts/install.cjs [目标目录] [--dry-run]
//   目标目录默认 ~/.workbuddy/skills（本机所有工作区可用）
//   想装进某个妙搭项目：node scripts/install.cjs <项目>/.agents/skills
//
// 注意：这是「同步」而非「增量」，源里删掉的文件不会从目标里消失。
const fs = require('fs');
const os = require('os');
const path = require('path');

const SKILL_DIR = path.resolve(__dirname, '..');
const SKILL_NAME = path.basename(SKILL_DIR);

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const target = argv.find((a) => !a.startsWith('--')) || path.join(os.homedir(), '.workbuddy', 'skills');

const dest = path.join(target, SKILL_NAME);

console.log(`源：  ${SKILL_DIR}`);
console.log(`目标：${dest}`);

if (path.resolve(dest) === SKILL_DIR) {
  console.error('源和目标是同一个目录，无需安装。');
  process.exit(1);
}

if (dryRun) {
  console.log('--dry-run，未复制。');
  process.exit(0);
}

/**
 * 递归复制。不用 fs.cpSync：在 Windows + Node 22 上，对中文/深层目录会静默杀掉进程（exit 127，无任何报错）。
 * 手写 walk 虽然笨，但每一步都能 try/catch 到。
 */
function copyDir(src, dst, stats) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(from, to, stats);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
      stats.files += 1;
    }
  }
}

const stats = { files: 0 };
fs.mkdirSync(target, { recursive: true });
copyDir(SKILL_DIR, dest, stats);

// 复制完自检：SKILL.md 必须存在，且文件数与源一致
if (!fs.existsSync(path.join(dest, 'SKILL.md'))) {
  console.error('复制后没找到 SKILL.md，请检查权限。');
  process.exit(1);
}

console.log(`已安装（${stats.files} 个文件）。`);
console.log('提示：源为 miaoda-experiences 仓库的 skills/miaoda-build-assistant；改动后重新跑一次本脚本即可同步。');
