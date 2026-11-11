'use strict';
// 技能完整性 + 防回潮检查。不联网、不碰预览环境，可本地反复跑：node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SKILL_DIR = path.join(ROOT, 'skills', 'miaoda-build-assistant');
const SKILL_MD = path.join(SKILL_DIR, 'SKILL.md');
const REF_DIR = path.join(SKILL_DIR, 'references');
const SCRIPT_DIR = path.join(SKILL_DIR, 'scripts');

const read = (file) => fs.readFileSync(file, 'utf8');
const pkg = JSON.parse(read(path.join(ROOT, 'package.json')));

function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  assert.ok(match, 'SKILL.md 缺少 frontmatter');
  const result = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (pair) result[pair[1]] = pair[2].trim();
  }
  return result;
}

test('frontmatter 与目录名、package.json 版本一致', () => {
  const meta = frontmatter(read(SKILL_MD));
  assert.equal(meta.name, path.basename(SKILL_DIR), 'name 必须等于目录名');
  assert.match(meta.name, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'name 必须是 hyphen-case');
  assert.ok((meta.description ?? '').length > 40, 'description 太短，触发词不足');
  assert.ok((meta.description_en ?? '').length > 40, '缺少 description_en');

  const version = (read(SKILL_MD).match(/^\s+version:\s*(\S+)$/m) ?? [])[1];
  assert.equal(version, pkg.version, 'SKILL.md 的 metadata.version 必须与 package.json 一致');
  assert.match(read(path.join(ROOT, 'README.md')), new RegExp(`\\*\\*${version.replace(/\./g, '\\.')}\\*\\*`), 'README 未标注当前版本');
});

test('SKILL.md 引用的文件全部存在', () => {
  const text = read(SKILL_MD);
  const references = new Set();
  for (const match of text.matchAll(/`(references\/[\w-]+\.md|scripts\/[\w-]+\.cjs)`/g)) {
    references.add(match[1]);
  }
  assert.ok(references.size >= 6, `引用的参考文件太少（${references.size}）`);
  for (const rel of references) {
    assert.ok(fs.existsSync(path.join(SKILL_DIR, rel)), `SKILL.md 引用了不存在的文件：${rel}`);
  }
});

test('references 下每个文件都能从 SKILL.md 找到入口', () => {
  const text = read(SKILL_MD);
  for (const file of fs.readdirSync(REF_DIR).filter((f) => f.endsWith('.md'))) {
    assert.ok(text.includes(`references/${file}`), `${file} 没有被 SKILL.md 索引`);
  }
  for (const file of fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith('.cjs'))) {
    assert.ok(text.includes(`scripts/${file}`), `${file} 没有被 SKILL.md 索引`);
  }
});

test('所有脚本通过 node --check', () => {
  for (const file of fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith('.cjs'))) {
    const result = spawnSync(process.execPath, ['--check', path.join(SCRIPT_DIR, file)], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `${file} 语法错误：${result.stderr}`);
  }
});

test('经验契约可解析，且覆盖现行链路的关键步骤', () => {
  const schema = JSON.parse(read(path.join(ROOT, 'schemas', 'experience.schema.json')));
  assert.equal(schema.schemaVersion?.const ?? schema.properties.schemaVersion.const, 1);
  for (const field of ['title', 'summary', 'expected', 'actual', 'verification']) {
    assert.ok(schema.required.includes(field), `契约缺少必填字段 ${field}`);
  }
  for (const step of ['write-files', 'verify', 'dev-sync']) {
    assert.ok(schema.properties.step.enum.includes(step), `step 枚举缺少 ${step}`);
  }
  assert.ok(!('provenance' in schema.properties), '旧技能的 provenance 常量不应保留');
});

test('被推翻的结论有清单，且覆盖 git 同步与长度比对', () => {
  const file = path.join(REF_DIR, 'deprecated-claims.md');
  assert.ok(fs.existsSync(file), '缺少 deprecated-claims.md，旧结论会回潮');
  const text = read(file);
  assert.match(text, /could not read Username/, '未记录 git 无凭证的原始报错');
  assert.match(text, /8660/, '未记录模块长度漂移的实测数据');
  assert.match(text, /createRoot/, '未记录标记选错的反例');
  const headings = text.match(/^## /gm) ?? [];
  assert.ok(headings.length >= 6, `被推翻结论条目过少（${headings.length}）`);
});

test('判据强度表存在并区分「能证明/不能证明」', () => {
  const text = read(path.join(REF_DIR, 'judgement.md'));
  assert.match(text, /能证明/);
  assert.match(text, /不能证明/);
  assert.match(text, /模块长度/);
});

test('脚本保留关键防护：标记预检与回原页', () => {
  const probe = read(path.join(SCRIPT_DIR, 'probe.cjs'));
  assert.match(probe, /missingMarkers/, 'probe 缺少本地标记预检');
  assert.match(probe, /标记不可用/, 'probe 缺少标记不可用的结论分支');

  const push = read(path.join(SCRIPT_DIR, 'push_files.cjs'));
  assert.match(push, /function restore\(/, 'push_files 缺少回原页面逻辑');
  assert.match(push, /ErrorSandboxNotRunning/, 'push_files 缺少沙箱休眠提示');
});

test('技能正文与脚本不残留旧技能名与内部应用标识', () => {
  const files = [
    SKILL_MD,
    ...fs.readdirSync(REF_DIR).map((f) => path.join(REF_DIR, f)),
    ...fs.readdirSync(SCRIPT_DIR).map((f) => path.join(SCRIPT_DIR, f)),
    path.join(ROOT, 'schemas', 'experience.schema.json'),
  ].filter((f) => f.endsWith('.md') || f.endsWith('.cjs') || f.endsWith('.json'));

  // 变更记录与被推翻结论清单需要引用旧名，属于历史说明，不算回潮
  const historical = new Set(['CHANGELOG.md', 'deprecated-claims.md']);

  for (const file of files) {
    if (historical.has(path.basename(file))) continue;
    const text = read(file);
    assert.ok(!text.includes('miaoda-delivery'), `${file} 仍引用旧技能名`);
    assert.ok(!/app_[0-9a-z]{10,}/i.test(text), `${file} 含真实应用标识，应脱敏为 app_xxx`);
    assert.ok(!text.includes('baili-pharm'), `${file} 含内部租户标识`);
  }
});

test('README 中的发布包链接指向实际文件', () => {
  const text = read(path.join(ROOT, 'README.md'));
  const links = [...text.matchAll(/\((packages\/[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 2, 'README 未提供包与校验值入口');
  for (const rel of links) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `README 链接失效：${rel}`);
  }
});
