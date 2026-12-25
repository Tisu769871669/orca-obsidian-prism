// 只读检查：这台电脑上的 Orca 能不能用 Prism。装之前、Orca 升级之后都可以跑。
// 用法：npm run check:orca
// 只连本机调试端口，只读页面结构：不注入、不写文件、不碰正在运行的守护进程，也不输出对话、项目名和账号。
// 每条读取都带 throwOnSideEffect，任何会改动页面的语句都会被浏览器引擎拒绝。
import { connectCdp, isEligibleOrcaPage, isPackagedOrcaEntry, readOrcaCdpPort } from '../src/cdp-client.mjs';
import { say as print, sayError, tr, useSystemLanguage } from '../src/i18n-node.mjs';

// 名称、选择器、没有它会怎样。只数个数。
const ANCHORS = [
  ['输入框', '.native-chat-composer-card', '晨线、流光边和底栏都挂在它上面'],
  ['输入区外框', '[data-composer-field] .native-chat-composer-card', '晨线画不出来，输入框保持 Orca 原样'],
  ['对话窗格', '.native-chat-appearance[data-native-chat-root], [data-native-chat-root] .native-chat-appearance, .native-chat-appearance [data-native-chat-root]', '光晕、波纹和文字羽化不出现'],
  ['文字编辑器', '.native-chat-composer-card [data-native-chat-prompt-editor], .native-chat-composer-card [contenteditable]', '晨线画不出来'],
  ['工具栏', '.native-chat-composer-card [class~="group/toolbar"]', '改用模型按钮的位置推断'],
  ['发送键的位置', '.native-chat-composer-card [class~="group/toolbar"] > :last-child > :last-child button', '晨线画不出来'],
  ['模型按钮', '[data-composer-control="model"] button', '元素周期表和推理滑块没有入口'],
];

const EXPRESSION = `(() => ({
  entry: location.href.split(/[?#]/, 1)[0],
  api: typeof window.api?.runtime?.subscribe === 'function',
  secure: window.isSecureContext === true,
  prism: typeof window.__orcaPrismVersion === 'string',
  counts: ${JSON.stringify(ANCHORS.map(([, sel]) => sel))}.map((sel) => document.querySelectorAll(sel).length),
}))()`;

const say = (mark, text) => console.log(`  [${tr(mark)}] ${tr(text)}`);

async function readPage(target) {
  const client = await connectCdp(target.webSocketDebuggerUrl);
  try {
    const res = await client.send('Runtime.evaluate', { expression: EXPRESSION, returnByValue: true, throwOnSideEffect: true });
    if (res.exceptionDetails) throw new Error('页面拒绝了只读检查');
    return res.result.value;
  } finally {
    client.close();
  }
}

async function main() {
  print('Prism 只读检查（不会改动 Orca）\n');
  const port = readOrcaCdpPort();
  const targets = port ? await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null) : null;
  if (!Array.isArray(targets)) {
    say('不行', '连不上 Orca 的本机调试端口。先用带 --remote-debugging-port=0 的方式打开 Orca，再跑一次。');
    process.exitCode = 1;
    return;
  }
  const pages = targets.filter(isEligibleOrcaPage);
  say(pages.length ? '可以' : '不行', `认得出的 Orca 窗口：${pages.length} 个`);
  if (!pages.length) {
    // 只报网址类型和文件名，不报标题和完整路径
    const kinds = targets.filter((t) => t.type === 'page').map((t) => { try { const u = new URL(t.url); return u.protocol + ' ' + (u.pathname.split('/').pop() || '/').slice(0, 40); } catch { return '(空白)'; } });
    say('线索', '其他页面：' + ([...new Set(kinds)].map((k) => tr(k)).join(tr('、')) || '没有'));
    process.exitCode = 1;
    return;
  }

  let bad = false;
  for (const [i, target] of pages.entries()) {
    print(`\n窗口 ${i + 1}（${new URL(target.url).pathname.split('/').pop() || '开发版入口'}）`);
    let page;
    try { page = await readPage(target); } catch (err) { bad = true; say('不行', err.message); continue; }
    const packaged = isPackagedOrcaEntry(page.entry), allowed = packaged || page.api;
    bad ||= !allowed || !page.secure;
    say(allowed ? '可以' : '不行', allowed ? 'Prism 会挂上这个窗口' : 'Prism 不会挂上这个窗口：开发版入口缺少 window.api.runtime.subscribe');
    say(page.api ? '可以' : '注意', page.api ? 'window.api.runtime.subscribe 在' : '没有 window.api.runtime.subscribe：外观照常，实时速率读不到');
    say(page.secure ? '可以' : '不行', page.secure ? '安全上下文（保存设置要用）' : '不是安全上下文，设置存不下来');
    say('线索', page.prism ? '这个窗口里已经有 Prism' : '这个窗口里还没有 Prism');
    if (!page.counts[0]) { say('跳过', '没有打开的对话，输入框结构没法查。打开任意一个对话再跑一次。'); continue; }
    ANCHORS.forEach(([name, , effect], k) => say(page.counts[k] ? '可以' : '注意', page.counts[k] ? name : `找不到${name}：${effect}`));
  }
  print(bad ? '\n结论：先别换上，把上面的结果发出来看看。' : '\n结论：可以用。标着「注意」的功能可能缺席，其余照常。');
  process.exitCode = bad ? 1 : 0;
}

useSystemLanguage();
main().catch((err) => { sayError('检查没跑完：' + err.message); process.exitCode = 1; });
