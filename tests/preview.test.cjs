'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const scripts = path.resolve(__dirname, '../skills/miaoda-build-assistant/scripts');
const { targetOrigin, normalizeBase } = require(path.join(scripts, 'lib.cjs'));
const base = 'https://tenant-app_demo-x.aiforce.run/app/app_demo';
const file = 'client/src/version.ts';

test('拒绝错源、伪造后缀、跨应用和缺少路径的 URL', () => {
  for (const value of ['http://x.aiforce.run/app/app_demo', 'https://x.aiforce.run.example/app/app_demo',
    'https://x.aiforce.run/', '//example/app/app_demo', 'https://x.aiforce.run/login']) {
    assert.throws(() => normalizeBase(value));
  }
  assert.throws(() => targetOrigin(base, '/app/app_other', ''));
  assert.throws(() => targetOrigin(base, '/app/app_other', new URL(base).origin));
});

// 真实 CLI 和 jsonl 队列，在隔离目录模拟浏览器的导航与 fetch。
async function run(t, tool, args, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'client/src'), { recursive: true });
  fs.writeFileSync(path.join(dir, file), 'export const version = "newVersion"');
  const results = path.join(dir, 'results.jsonl');
  const commands = path.join(dir, 'cmds.jsonl');
  const old = '{"id":"url","type":"result","ok":true,"value":"https://old.invalid/"}\n';
  fs.writeFileSync(results, old);
  const child = spawn(process.execPath, [path.join(scripts, tool + '.cjs'), '--base', base + '/route', ...args],
    { cwd: dir, env: { ...process.env, MIAODA_AUTO_DIR: dir, MIAODA_AUTO_TIMEOUT: '5000' }, timeout: 15000 });
  let output = '', index = 0, posts = 0, url = 'https://editor.invalid/';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', b => { output += b; });
  const done = once(child, 'close');
  while (child.exitCode === null && child.signalCode === null) {
    await new Promise(resolve => setTimeout(resolve, 30));
    if (!fs.existsSync(commands)) continue;
    const line = fs.readFileSync(commands, 'utf8').split('\n').slice(0, -1)[index];
    if (!line) continue;
    index++;
    const cmd = JSON.parse(line);
    assert.notEqual(cmd.id, 'url');
    if (cmd.op === 'goto') url = options.redirect ? 'https://login.invalid/' : cmd.url;
    let value = url;
    if (cmd.op === 'eval') {
      value = await vm.runInNewContext(cmd.js, {
        location: new URL(options.switched ? 'https://other.aiforce.run/app/app_demo/' : url),
        document: { cookie: 'suda-csrf-token=test' }, setTimeout,
        fetch: async (endpoint, init) => {
          assert.ok(endpoint.startsWith('/app/app_demo/'));
          if (init?.method === 'POST') {
            posts++;
            assert.equal(init.redirect, 'error');
            return Response.json(options.partial ? { written: [], skipped: [{ path: file }] } :
              { written: [{ path: file }], skipped: [] }, { status: 201 });
          }
          if (endpoint.endsWith('sync-status')) return options.shell ? new Response('<html>login</html>') : Response.json({ branch: 'test' });
          return new Response(options.html ? '<html>newVersion</html>' : 'export const version="newVersion"',
            { headers: { 'Content-Type': options.html ? 'text/html' : 'text/javascript' } });
        },
      });
    }
    fs.appendFileSync(results, JSON.stringify({ type: 'result', id: cmd.id, ok: true, value }) + '\n');
  }
  const [code] = await done;
  assert.ok(fs.readFileSync(results, 'utf8').startsWith(old));
  assert.equal(code, options.fail ? 1 : 0, output);
  assert.equal(posts, options.posts || 0, output);
  return output;
}

const push = ['--wait', '1', '--no-restore', '--no-verify', file];
const probe = ['--file', file, '--marker', 'newVersion'];
test('跨源导航后只写目标，保留旧回执', t => run(t, 'push', push, { posts: 1 }));
test('导航被登录页拦截时不写入', t => run(t, 'push', push, { redirect: true, fail: true }));
test('投递瞬间换页时不写入', t => run(t, 'push', push, { switched: true, fail: true }));
test('201 有跳过项仍失败', t => run(t, 'push', push, { partial: true, posts: 1, fail: true }));
test('无 HMR 包装的纯 TS 模块可验证', t => run(t, 'probe', probe));
test('HTML 即使含标记也不能通过', t => run(t, 'probe', probe, { html: true, fail: true }));
test('缺标记不能空集合通过', t => run(t, 'probe', ['--file', file], { fail: true }));
test('拒绝白名单外路径', t => run(t, 'push', ['--dry-run', 'client/src/../../version.ts'], { fail: true }));
test('状态页为 HTML 时禁止 POST', t => run(t, 'push', push, { shell: true, fail: true }));
