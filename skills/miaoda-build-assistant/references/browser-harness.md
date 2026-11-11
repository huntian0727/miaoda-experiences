# 浏览器自动化宿主

## 为什么不用现成的浏览器工具

预览页需要**登录态**（妙搭/飞书账号）。常见做法有两个坑：

- 新起的 Playwright 实例是干净 profile，没有登录态 → 页面直接跳登录，什么都测不了
- 无头浏览器容易被登录态校验拦下

所以这里用**持久化 profile + `channel: 'chrome'`**（本机真实 Chrome）+ 一个常驻宿主进程，登录一次管很久。

## 架构

```
send.cjs  ──append──>  cmds.jsonl   ──poll──>  chrome_host.cjs  ──>  Chrome (CDP)
          <──read────   results.jsonl <──append──
```

跨进程通信全走两个 jsonl 文件，因为宿主是长驻进程，不能用 stdin/stdout 直连。

## 启动宿主

```bash
node scripts/chrome_host.cjs
```

- 会打开一个可见 Chrome（最大化），profile 存 `~/.miaoda-auto-chrome`
- 运行时文件在 `%TMP%/miaoda-auto`（`MIAODA_AUTO_DIR` 可改）
- 首次启动后**手动登录一次妙搭**，之后 profile 一直有效
- 宿主会清空 `cmds.jsonl` / `results.jsonl` 重开

环境变量：

| 变量 | 默认 | 说明 |
|------|------|------|
| `MIAODA_AUTO_DIR` | `%TMP%/miaoda-auto` | 命令/结果/截图目录 |
| `MIAODA_CHROME_PROFILE` | `~/.miaoda-auto-chrome` | 持久化登录态目录 |
| `MIAODA_PAGE_MATCH` | `miaoda.feishu.cn,aiforce.run` | 选页时的 URL 子串优先级，逗号分隔 |
| `PLAYWRIGHT_MODULE` | 自动探测 | 指定 playwright 的 require 路径 |

## 投递命令

```bash
node scripts/send.cjs <id> <op> [payload]
```

| op | payload | 说明 |
|----|---------|------|
| `url` / `title` | — | 返回当前地址/标题，用来做健康检查 |
| `goto` | URL | 导航，`waitUntil: load` |
| `wait` | 毫秒 | 固定等待 |
| `click` | 选择器 | 点第一个匹配 |
| `text` | 选择器 | 取第一个匹配的 `innerText` |
| `count` | 选择器 | 计数 |
| `type` | 文本 | 键盘输入 |
| `press` | 键名 | 如 `Enter` |
| `eval` | **js 文件路径** | 在页面里执行，返回值必须可 JSON 序列化 |
| `shot` | 文件名 | 整页截图，落到运行时目录 |

`eval` 必须写进文件再传路径——命令行里塞多行 JS 容易被转义搞坏：

```bash
cat > /tmp/probe.js <<'EOF'
(async () => {
  const els = [...document.querySelectorAll('[data-card]')];
  return JSON.stringify({ count: els.length, first: els[0]?.innerText.slice(0, 60) });
})()
EOF
node scripts/send.cjs p1 eval /tmp/probe.js
```

返回值会被包成 JSON 打印；`ok:false` 时退出码 1，可以据此在脚本里判断。

## 踩坑清单

1. **必须 `channel: 'chrome'`**。Playwright 自带 chromium 二进制经常没下载（`Executable doesn't exist`），本机装好的 Chrome 反而稳定。
2. **`eval` 的返回必须可序列化**。返回 DOM 节点、函数、`undefined` 都会报错或被吞。统一 `JSON.stringify` 成字符串。
3. **选页可能选错**。`pickPage` 按 `MIAODA_PAGE_MATCH` 匹配，多个标签页同域时会取第一个。多项目并行时，用 `goto` 强制到目标页再操作。
4. **导航后立刻 eval 会拿到旧 DOM**。`goto` 的 `waitUntil: 'load'` 只保证 load 事件，SPA 数据是异步拉的。要么 `wait 3000`，要么在 eval 里轮询。
5. **HMR 不等于重新挂载**。改了 React 组件后，`useState` 初值、`useEffect` 里的拉取逻辑不一定重跑。验证数据层要 `goto` 强制刷新。
6. **中文选择器**。`text=` 系列对中文没问题，但注意全角/半角；更稳的是用正则或 `data-*` 属性。
7. **截图不能当验证**。截图只能看「像不像」，样式值要读 `getComputedStyle`，尺寸要读 `getBoundingClientRect`。
8. **命令行里的 heredoc**。Windows Git Bash 下 `<<'EOF'` 可用，但注意别把 `$` 和反引号写进去（会展开）。
9. **Git Bash 会吃 `/` 开头的参数**。`--base /app/app_xxx` 会被 MSYS 转成 `C:/Program Files/Git/app/app_xxx`，
   接着 `new URL()` 又把它当成 `C:` 协议。**统一改传 `app_id`**（脚本会自动补 `/app/`），或加 `MSYS_NO_PATHCONV=1`。
   脚本已内置识别并直接报错，不会静默发到错的地址。
10. **宿主只能有一个**。重复启动会共写 `cmds.jsonl` / `results.jsonl`，同一条命令被两边各取一次：
    一边回 `OK`，另一边回 `ERR: browserContext.newPage: Target page, context or browser has been closed`，
    `send.cjs` 随机拿到失败结果，看起来像「宿主没在跑」。0.3.0 起有单实例锁（`$MIAODA_AUTO_DIR/chrome_host.lock` 存 pid），
    第二个进程会直接退出并打印持锁 pid；进程异常退出留下的野锁会被接管。
11. **推送后页面会停在 JSON 页**。`push_files.cjs` 为了躲开整页 reload 会先 `goto` 到 `/api/dev/sync-status`；
    0.4.0 起脚本结束会自动回退到原页面（`--no-restore` 关闭）。如果手工切过页，做 DOM 验证前先 `goto` 回业务页，
    否则 `eval` 跑在 JSON 页上，读到的 DOM 全是空的而且**不报错**。
12. **`getComputedStyle().color` 可能返回 `oklch(...)`**。比较颜色时别写死 `rgb`，比对前缀或用 canvas 转十六进制。

## 一次完整的验证示例

```bash
# 1) 确认页面在位
node scripts/send.cjs h1 url

# 2) 读 21 张卡片的用量百分比颜色，验证分级配色
cat > /tmp/colors.js <<'EOF'
(() => {
  const nodes = [...document.querySelectorAll('[class*="text-"]')]
    .filter((el) => /^\d{1,3}%$/.test(el.textContent.trim()));
  return JSON.stringify(nodes.map((el) => ({
    text: el.textContent.trim(),
    color: getComputedStyle(el).color,
  })));
})()
EOF
node scripts/send.cjs c1 eval /tmp/colors.js

# 3) 顺手截一张存档
node scripts/send.cjs s1 shot quota-desktop
```
