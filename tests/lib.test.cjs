'use strict';
// lib.cjs 的单测：base 归一化与标记预检是脚本的主要失败点，单独覆盖。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeBase, inspectMarkers } = require('../skills/miaoda-build-assistant/scripts/lib.cjs');

test('app_id 直接补成 /app/ 路径', () => {
  assert.equal(normalizeBase('app_abc123'), '/app/app_abc123');
  assert.equal(normalizeBase('  app_abc123  '), '/app/app_abc123');
});

test('完整 URL 只取 pathname', () => {
  assert.equal(
    normalizeBase('https://tenant-app_abc123-x.aiforce.run/app/app_abc123/pages?x=1'),
    '/app/app_abc123/pages',
  );
});

test('末尾斜杠被去掉，重复斜杠不产生空段', () => {
  assert.equal(normalizeBase('/app/app_abc123/'), '/app/app_abc123');
});

test('被 shell 转成 Windows 路径时明确报错，不静默发错地址', () => {
  assert.throws(() => normalizeBase('C:/Program Files/Git/app/app_abc123'), /Windows 路径/);
  assert.throws(() => normalizeBase('C:\\Program Files\\Git\\app'), /Windows 路径/);
});

test('空值与相对路径被拒绝', () => {
  assert.throws(() => normalizeBase(''), /缺少 --base/);
  assert.throws(() => normalizeBase('app'), /不是合法路径/);
});

test('标记预检能区分「文件不存在」「标记不存在」「全部命中」', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miaoda-lib-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.mkdirSync(path.join(root, 'client/src'), { recursive: true });
  const file = path.join(root, 'client/src/index.tsx');
  fs.writeFileSync(file, "import { createRoot } from 'react-dom/client';\ncreateRoot(el);\n");

  const hit = inspectMarkers(root, 'client/src/index.tsx', ['createRoot']);
  assert.equal(hit.exists, true);
  assert.deepEqual(hit.missing, []);
  assert.ok(hit.bytes > 0);

  const mixed = inspectMarkers(root, 'client/src/index.tsx', ['createRoot', '不存在的标记']);
  assert.deepEqual(mixed.missing, ['不存在的标记']);

  const missingFile = inspectMarkers(root, 'client/src/app.tsx', ['createRoot']);
  assert.equal(missingFile.exists, false);
  assert.deepEqual(missingFile.missing, ['createRoot']);
  assert.equal(missingFile.root, root);
});
