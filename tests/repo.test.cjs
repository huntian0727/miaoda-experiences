'use strict';
// 仓库完整性：版本一致、链接可达、脚本可解析、经验条目结构完整、发布包哈希正确。
// 不联网，可反复跑：node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SKILL_DIR = path.join(ROOT, 'skills', 'miaoda-build-assistant');
const EXP_DIR = path.join(ROOT, 'experiences');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const read = (file) => fs.readFileSync(file, 'utf8');
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === '.git' ? [] : walk(full);
    return [full];
  });

function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  assert.ok(match, 'SKILL.md 缺少 frontmatter');
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (pair) fields[pair[1]] = pair[2].trim();
  }
  return fields;
}

test('技能 frontmatter 与目录名、package.json 版本一致', () => {
  const meta = frontmatter(read(path.join(SKILL_DIR, 'SKILL.md')));
  assert.equal(meta.name, path.basename(SKILL_DIR));
  assert.match(meta.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok((meta.description ?? '').length > 80, 'description 太短，触发词不足');
  assert.match(read(path.join(SKILL_DIR, 'SKILL.md')), /^  description_en: .{81,}$/m);

  const version = (read(path.join(SKILL_DIR, 'SKILL.md')).match(/^\s+version:\s*(\S+)$/m) ?? [])[1];
  assert.equal(version, PKG.version, 'SKILL.md 的 metadata.version 必须与 package.json 一致');

  const readme = read(path.join(ROOT, 'README.md'));
  assert.ok(readme.includes(`**${PKG.version}**`), 'README 未标注当前版本');
});

test('所有 Markdown 相对链接都指向真实文件', () => {
  const files = walk(ROOT).filter((file) => file.endsWith('.md') && !file.includes(`${path.sep}packages${path.sep}`));
  assert.ok(files.length >= 8, 'Markdown 文件数量异常');
  const broken = [];
  for (const file of files) {
    const text = read(file);
    for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = match[1].trim();
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const clean = target.split('#')[0].split('?')[0];
      if (!clean) continue;
      if (!fs.existsSync(path.resolve(path.dirname(file), clean))) {
        broken.push(`${path.relative(ROOT, file)} → ${target}`);
      }
    }
  }
  assert.deepEqual(broken, [], `存在失效链接：\n${broken.join('\n')}`);
});

test('技能文档索引了每个 reference 与 script', () => {
  const text = read(path.join(SKILL_DIR, 'SKILL.md'));
  for (const file of fs.readdirSync(path.join(SKILL_DIR, 'reference'))) {
    assert.ok(text.includes(`reference/${file}`), `${file} 未被 SKILL.md 索引`);
  }
  for (const file of fs.readdirSync(path.join(SKILL_DIR, 'scripts'))) {
    assert.ok(text.includes(`scripts/${file}`), `${file} 未被 SKILL.md 索引`);
  }
});

test('脚本通过 node --check', () => {
  const dir = path.join(SKILL_DIR, 'scripts');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.cjs'))) {
    const result = spawnSync(process.execPath, ['--check', path.join(dir, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${file}: ${result.stderr}`);
  }
});

test('文档不引用已重命名的旧脚本', () => {
  const stale = ['push_files.cjs', 'chrome_host.cjs'];
  // 跳过 tests/：断言文本里必然包含这些名字
  for (const file of walk(ROOT).filter((f) => (f.endsWith('.md') || f.endsWith('.cjs')) && !f.includes(`${path.sep}tests${path.sep}`))) {
    if (file.includes(`${path.sep}packages${path.sep}`)) continue;
    const text = read(file);
    for (const name of stale) {
      assert.ok(!text.includes(name), `${path.relative(ROOT, file)} 仍引用 ${name}`);
    }
  }
});

test('经验条目结构完整并被索引', () => {
  const files = fs.readdirSync(EXP_DIR).filter((f) => f.endsWith('.md') && f !== 'README.md' && f !== '_template.md');
  assert.ok(files.length >= 4, `经验条目过少（${files.length}）`);

  const index = read(path.join(EXP_DIR, 'README.md'));
  const statuses = ['已验证', '本地验证', '待复核', '推测'];

  for (const file of files) {
    const text = read(path.join(EXP_DIR, file));
    assert.match(file, /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/, `${file} 命名不符合 YYYY-MM-DD-name.md`);
    for (const field of ['日期', '类型', '状态', '复核']) {
      assert.ok(text.includes(`| ${field} |`), `${file} 缺少元信息字段「${field}」`);
    }
    const status = (text.match(/\| 状态 \| (.+?) \|/) ?? [])[1] ?? '';
    assert.ok(statuses.includes(status.trim()), `${file} 状态值不合法：${status}`);
    assert.ok(index.includes(file), `${file} 未列入 experiences/README.md`);
    assert.ok(text.includes('## 适用边界'), `${file} 缺少「适用边界」，只写成功案例容易误导`);
  }
});

test('发布包存在且哈希与 SHA256SUMS 一致', () => {
  const sumsPath = path.join(ROOT, 'packages', 'SHA256SUMS');
  assert.ok(fs.existsSync(sumsPath), '缺少 packages/SHA256SUMS');
  const [expected, filename] = read(sumsPath).trim().split(/\s+/);
  const zip = path.join(ROOT, 'packages', filename);
  assert.ok(fs.existsSync(zip), `SHA256SUMS 指向的包不存在：${filename}`);
  assert.ok(filename.includes(PKG.version), '包名未包含当前版本');

  const actual = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  assert.equal(actual, expected, '包内容与 SHA256SUMS 不一致，改完技能要重新打包');
  assert.ok(fs.statSync(zip).size > 10000, '包体积异常，可能没打进文件');
});

test('仓库不含真实应用标识与内部租户信息', () => {
  // 跳过 tests/：脱敏规则本身要写出被禁的模式
  const files = walk(ROOT).filter(
    (f) =>
      /\.(md|cjs|json|yml|txt)$/.test(f) &&
      !f.includes(`${path.sep}packages${path.sep}`) &&
      !f.includes(`${path.sep}tests${path.sep}`),
  );
  for (const file of files) {
    const text = read(file);
    assert.ok(!/app_[0-9a-z]{10,}/i.test(text), `${path.relative(ROOT, file)} 含真实 app_id`);
    assert.ok(!/baili-pharm/i.test(text), `${path.relative(ROOT, file)} 含内部租户标识`);
    assert.ok(!/ou_[0-9a-z]{10,}/i.test(text), `${path.relative(ROOT, file)} 含真实 open_id`);
  }
});
