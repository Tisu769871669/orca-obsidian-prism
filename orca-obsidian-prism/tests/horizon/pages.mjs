// 晨线外观的页面检查：在仿 Orca 页上把输入框周围的各种样子走一遍，用真实的鼠标键盘操作
// 用法：node tests/horizon/pages.mjs [--part type|pages|look|pets] [--shots <目录>]    各段互不依赖，可以分开跑
import fs from 'node:fs';
import path from 'node:path';
import { buildBundle, GL_COUNT_PRELOAD, launch, openMock, OWNER_CONFIG, sleep } from '../perf/browser.mjs';

const arg = (k) => { const i = process.argv.indexOf('--' + k); return i < 0 ? '' : process.argv[i + 1]; };
const part = arg('part') || 'all', shots = arg('shots'), want = (p) => part === 'all' || part === p;
const s = await launch({ width: 1500, height: 1000, chromeArgs: ['--disable-gpu-compositing'] });
const { client, evaluate } = s, fails = [], logs = [];
let n = 0;
const ok = (name, pass, detail = '') => { n += 1; if (!pass) { fails.push(name); console.log('不对：' + name + (detail === '' ? '' : '　' + JSON.stringify(detail))); } };
client.on('Runtime.exceptionThrown', (p) => logs.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
client.on('Runtime.consoleAPICalled', (p) => { if (/warn|error/.test(p.type)) logs.push(p.args.map((a) => a.value || a.description).join(' ')); });
const run = (js) => evaluate(`(async () => { ${js} })()`);
const get = (js) => evaluate(`(() => (${js}))()`);
const size = (w, h) => client.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
const click = async (x, y, count = 1) => { for (let i = 1; i <= count; i += 1) { for (const type of ['mousePressed', 'mouseReleased']) await client.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: i }); } };
const drag = async (a, b) => { await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a[0], y: a[1], button: 'left', clickCount: 1 }); for (let i = 1; i <= 6; i += 1) await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a[0] + ((b[0] - a[0]) * i) / 6, y: a[1] + ((b[1] - a[1]) * i) / 6, button: 'left', buttons: 1 }); await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b[0], y: b[1], button: 'left', clickCount: 1 }); };
const key = async (k, code, vk, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await client.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers === 2 && type === 'rawKeyDown' ? { commands: { a: ['selectAll'], z: ['undo'] }[k] || [] } : {}) }); };
const type = (text) => client.send('Input.insertText', { text });
/** 在 (x, y) 滚一下滚轮，返回正文走了多少 */
const roll = async (x, y, deltaY, modifiers = 0) => { const top = () => get('__mock.sessions[__mock.active].scroller.scrollTop'), a = await top(); await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, modifiers }); await sleep(300); return Math.round((await top()) - a); };
const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from((await client.send('Page.captureScreenshot', { format: 'png' }, 60_000)).data, 'base64')); };
// 当前会话的关键位置：输入框、发送键、弧线，以及点下去实际点到谁
const VIEW = `(() => { const S = __mock.sessions[__mock.active], b = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const send = b(S.send), ed = b(S.editor), sc = b(S.scroller), hit = document.elementFromPoint(send.x, send.y), eh = document.elementFromPoint(ed.l + 20, ed.t + Math.min(ed.h, 24) / 2);
  return { look: document.documentElement.getAttribute('data-orca-prism-look'), on: S.card.getAttribute('data-hz-card') === '1', send, ed, sc, card: b(S.card), pane: b(S.pane), canSend: S.send === hit || S.send.contains(hit), canType: S.editor.contains(eh) || S.editor === eh, disabled: S.send.disabled, layers: document.querySelectorAll('.hz-layer').length, text: S.editor.innerText, focus: S.editor.contains(document.activeElement), sent: __mock.sent.slice(), star: S.field.querySelector('.hz-layer')?.dataset.star, op: getComputedStyle(S.send).position }; })()`;
const view = () => evaluate(VIEW);
/** 晨线在的时候该有的样子：输入框点得到、星点得到、都在窗口里、正文没被压住 */
const sane = async (name) => { const v = await view(); ok(name + '：打得了字', v.canType && v.ed.h >= 18, v); ok(name + '：发送键点得到', v.canSend && v.send.r <= v.pane.r + 1 && v.send.l >= v.pane.l - 1 && v.send.b <= v.pane.b, v.send); ok(name + '：正文没被挡', v.sc.b <= v.card.t + 9, [v.sc.b, v.card.t]); return v; };

try {
  await openMock(s, { preload: GL_COUNT_PRELOAD, turns: 20 });
  await client.send('Runtime.enable');
  await size(1500, 1000);
  await client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await run('window.__logged = []; window.__orcaPrismLog = (t) => __logged.push(t);');
  // 宠物舞台没有对外的把手：挂上去的时候顺手记下来，好让它走、跳、叠
  await run("let rig; Object.defineProperty(window, '__agDualMascotRig', { configurable: true, get: () => rig, set: (v) => { rig = { ...v, mountDualMascotStage: (...a) => (window.__stage = v.mountDualMascotStage(...a)) }; } });");
  await evaluate(await buildBundle(arg('root') ? path.resolve(arg('root')) : undefined, OWNER_CONFIG));
  await sleep(1500);

  if (want('type')) {
    let v = await sane('空输入框');
    ok('默认就是晨线', v.look === 'horizon' && v.on && v.op === 'absolute', v.look);
    ok('没字时星是暗的、点了没反应', v.star === 'empty' && v.disabled);
    await click(v.ed.x, v.card.b - 6); v = await view();
    ok('点弧线下的空地能开始打字', v.focus);
    await run('document.activeElement.blur()'); await click(v.card.l + 30, v.card.t + 6); v = await view();
    ok('点弧线上面不抢焦点', !v.focus);
    // 天空占的是正文的地方，在那儿滚滚轮照样翻；输入框那一行和 Orca 原来一样不管
    const sky = v.card.t + 6, wheel = [await roll(v.ed.l + 200, sky, -240), await roll(v.ed.l + 200, sky, 120), await roll(v.ed.l + 200, v.ed.t - 8, -100), await roll(v.ed.x, v.ed.y, -240), await roll(v.ed.l + 200, sky, -240, 2)];
    ok('在天空上滚滚轮能翻正文，在输入框上不会', wheel.join() === '-240,120,-100,0,0', wheel);
    await run("Object.assign(__mock.sessions[0].dock.style, { overflowY: 'auto', maxHeight: '90px' })"); await sleep(300); const low = await view(); ok('输入区自己能滚的时候归它', (await roll(low.ed.l + 200, low.card.t + 6, 100)) === 0); await run("Object.assign(__mock.sessions[0].dock.style, { overflowY: '', maxHeight: '' }); __mock.sessions[0].scroller.scrollTop = 1e9"); await sleep(300); v = await view();
    await click(v.ed.l + 40, v.ed.y); await type('把这三种情况写进测试'); await sleep(120); v = await sane('有字');
    ok('有字时星亮', v.star === 'ready' && v.text.includes('写进测试'), [v.star, v.text]);
    await shot('1-有字');
    const one = v.card.t;
    // 换行：弧跟着升；删回来落回去。用浏览器自己的撤销、全选
    for (let i = 0; i < 5; i += 1) await run("document.execCommand('insertLineBreak'); document.execCommand('insertText', false, '再来一行')");
    await sleep(500); v = await sane('6 行'); const six = v.card.t;
    ok('写多了往上升', one - six > 80, [one, six]);
    await run("document.execCommand('insertText', false, '\\n第几行'.repeat(30))"); await sleep(500); v = await sane('很多行');
    ok('到上限后里面滚', v.ed.h < 420 && v.sc.h > 180, [v.ed.h, v.sc.h]); await shot('2-很多行');
    await key('a', 'KeyA', 65, 2); ok('全选只选输入框里的字', await get("getSelection().toString().length > 60 && __mock.sessions[0].editor.contains(getSelection().anchorNode)"));
    await key('Backspace', 'Backspace', 8); await sleep(500); v = await view(); ok('清空后落回一行', Math.abs(v.card.t - one) < 4, [v.card.t, one]);
    await key('z', 'KeyZ', 90, 2); await sleep(100); ok('撤销能回来', (await view()).text.length > 20); await key('a', 'KeyA', 65, 2); await key('Backspace', 'Backspace', 8);
    // 输入法组字：候选阶段输入框内容照常、不会发出去；提交后还在
    await client.send('Input.imeSetComposition', { text: 'ceshi', selectionStart: 5, selectionEnd: 5 }); v = await view();
    await click(v.ed.x, v.card.b - 6); ok('组字时点空地不打断', (await view()).focus);
    await client.send('Input.imeSetComposition', { text: '测试', selectionStart: 2, selectionEnd: 2 }); await type('测试'); await sleep(120); v = await view();
    ok('组字能提交', v.text.trim() === '测试' && v.sent.length === 0, [v.text, v.sent]);
    // 粘贴、拖文件的事件原样到编辑器
    await run("const S = __mock.sessions[0]; window.__got = []; for (const t of ['paste', 'drop', 'dragover', 'beforeinput']) S.editor.addEventListener(t, () => __got.push(t)); const d = new DataTransfer(); d.setData('text/plain', 'x'); S.editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); const r = S.editor.getBoundingClientRect(); document.elementFromPoint(r.left + 30, r.top + 12).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d }));");
    ok('粘贴和拖文件到得了编辑器', (await get('__got.join()')) === 'paste,drop', await get('__got'));
    // 鼠标选字
    v = await view(); await drag([v.ed.l + 2, v.ed.y], [v.ed.l + 24, v.ed.y]); ok('鼠标能选输入框里的字', (await get('getSelection().toString().length')) > 0);
    await drag([v.sc.x - 200, v.sc.b - 60], [v.sc.x + 100, v.card.t + 8]); ok('从正文往下拖着选字', (await get('getSelection().toString().length')) > 5 && !(await get("Boolean(getSelection().anchorNode?.parentElement?.closest('.hz-layer'))")));
    // 点星就是点 Orca 的按钮；双击只算一次
    v = await view(); await click(v.send.x, v.send.y, 2); v = await view(); ok('点星发送一次', v.sent.length === 1 && v.sent[0][1] === 'send', v.sent);
    await run("__mock.sent.length = 0; __mock.clear(); __mock.startStream()"); await sleep(500); v = await sane('生成中');
    ok('生成中变成停止', v.star === 'busy' && !v.disabled, v.star); await shot('3-生成中');
    await click(v.send.x, v.send.y); ok('点停止到得了 Orca', (await view()).sent.at(-1)?.[1] === 'stop');
    await click(v.ed.l + 40, v.ed.y); await type('顺便看一下额度'); await sleep(120); v = await sane('边生成边写字'); ok('又变回发送', v.star === 'ready');
    await key('Enter', 'Enter', 13); ok('回车照常发送', (await view()).sent.at(-1)?.[1] === 'send');
    await run('__mock.stopStream(); __mock.clear()'); await sleep(300);
    // 键盘能走到星
    await click(v.ed.l + 40, v.ed.y); await type('字'); await sleep(80); await run('__mock.sessions[0].send.focus()'); ok('键盘能停在星上', await get('document.activeElement === __mock.sessions[0].send'));
    await run('__mock.clear()');
  }

  if (want('pages')) {
    const step = async (name, js, check) => { await run(js); await sleep(420); if (check) await check(name); await shot('p-' + name); };
    await step('图片附件', "__mock.addShots(3); __mock.type('照这个改')", sane);
    await step('很多图片加长文', "__mock.addShots(14); __mock.type('一行\\n'.repeat(20))", sane);
    await step('报错', "__mock.clear(); __mock.type('字还在'); __mock.addNotice('error')", async (name) => { await sane(name); ok('报错时提示看得见', await get("(() => { const r = document.querySelector('.notice').getBoundingClientRect(), e = document.elementFromPoint(r.left + 30, r.top + r.height / 2); return Boolean(e?.closest('.notice')); })()")); });
    await run('__mock.reset()');
    await step('排队的消息', '__mock.addQueue(false)', async (name) => { await sane(name); const p = await get("[...document.querySelectorAll('.ag-v2-mascot-actor')].map((e) => { const r = e.getBoundingClientRect(), q = document.querySelector('[data-composer-tray-row]').getBoundingClientRect(); return Boolean(document.elementFromPoint(r.left + r.width / 2, q.top + q.height / 2)?.closest('[data-composer-tray-row], .tray')); })"); ok('宠物不挡排队那一行', p.length > 0 && p.every(Boolean), p); });
    await run('__mock.reset()');
    await step('正在改排队的消息', 'window.__q = __mock.addQueue(true)', async (name) => { await sane(name); ok('改排队消息的小输入框保持原样', await get("!__q.querySelector('[data-hz-card]') && !__q.querySelector('.hz-layer') && getComputedStyle(__q.querySelector('.bar button:last-child')).position !== 'absolute'")); });
    await run('__mock.reset()');
    await step('提问卡片代替输入框', '__mock.question()', async () => ok('提问卡片上的按钮点得到', await get("(() => { const b = document.querySelector('.question button'), r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b; })()")));
    await run('__mock.reset()'); await sleep(400); await sane('提问卡片收起后');
    await step('两个会话并排', '__mock.split(true); await new Promise((r) => setTimeout(r, 700))', async (name) => { await sane(name); const v = await get("__mock.sessions.map((S) => { const r = S.send.getBoundingClientRect(), p = S.pane.getBoundingClientRect(); return [S.card.getAttribute('data-hz-card'), S.send.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), r.left > p.left && r.right <= p.right]; })"); ok('两边都接上，各点各的', v.every((x) => x[0] === '1' && x[1] && x[2]), v); await run("__orcaPrismUpdateConfig({ surfacePreset: 'crystal-light' }, { persist: false })"); await sleep(500); ok('换明暗后两边都重画了', await get("__mock.sessions.every((S) => S.field.querySelector('.hz-art canvas'))")); await run("__orcaPrismUpdateConfig({ surfacePreset: 'titanium-dark' }, { persist: false })"); await sleep(300); });
    await size(1100, 800); await sleep(500); await sane('并排、窗口变窄'); await shot('p-并排变窄'); await size(1500, 1000);
    await run('__mock.reset()'); await sleep(300);
    await step('切会话', '__mock.switchTo(1)', sane); await step('切回来', '__mock.switchTo(0)', sane);
    await step('会话藏起来再露出来，编辑器换了新的', '__mock.swapEditor()', async (name) => { await sleep(900); const v = await sane(name); ok('晨线还在', v.on && v.look === 'horizon', v); await click(v.ed.x, v.card.b - 6); await type('换过之后'); ok('点空地能打进新的编辑器', (await view()).text.includes('换过之后')); await run('__mock.clear()'); });
    await step('祖先正在缩放时换行', "__mock.sessions[0].pane.animate([{ transform: 'scale(.94)' }, { transform: 'none' }], 300); __mock.type('一\\n二\\n三')", async (name) => { await sleep(900); const v = await sane(name); ok('不会因此退掉', v.on && v.look === 'horizon'); await run('__mock.clear()'); });
    await size(1500, 440); await run("__mock.sessions[0].dock.style.overflowY = 'auto'"); await sleep(400); ok('矮窗格里输入区没有多出来的空白可滚', await get('__mock.sessions[0].dock.scrollHeight - __mock.sessions[0].dock.clientHeight <= 2'), await get('[__mock.sessions[0].dock.scrollHeight, __mock.sessions[0].dock.clientHeight]')); await run("__mock.sessions[0].dock.style.overflowY = ''"); await size(1500, 1000); await sleep(400);
    await step('输入框被 React 重建', '__mock.remountComposer()', async (name) => { await sleep(500); const v = await sane(name); ok('重建后又接上，只有一层', v.on && v.layers <= 2, [v.on, v.layers]); });
    for (const [name, js, sel] of [['新会话的居中输入框', '__mock.launchCard()', '#launch'], ['终端页', '__mock.terminalPage()', '#term'], ['设置页', '__mock.settingsPage()', '#set']]) {
      await step(name, js, async () => { const r = await get(`(() => { const e = document.querySelector('${sel}'), r = e.getBoundingClientRect(); return [r.left + 10, r.top + Math.min(10, r.height / 2), Boolean(e.closest('[data-hz-card]'))]; })()`); await click(r[0], r[1]); await type('abc'); ok(name + '：不碰、能打字', !r[2] && (await get(`(document.querySelector('${sel}').value ?? document.querySelector('${sel}').innerText).includes('abc')`)), r); });
      await run('__mock.reset()'); await sleep(350);
    }
    await sane('回到会话');
    for (const [w, h] of [[760, 800], [640, 600], [1500, 480], [620, 420]]) { await size(w, h); await sleep(450); const v = await view(); ok(`窗口 ${w}×${h}：打得了字、发得出去`, v.canType && v.canSend, v); await shot(`p-${w}x${h}`); }
    await size(1500, 1000); await sleep(400);
    // 弹窗：贴着读数，不跑到左上角；滑块在菜单里能调
    await run("document.querySelector('.op-tele-chip[data-tele-chip=quota]').click()"); await sleep(500);
    const pop = await get("(() => { const p = document.querySelector('#orca-prism-vial-popover').getBoundingClientRect(), c = document.querySelector('.op-tele-chip[data-tele-chip=quota]').getBoundingClientRect(); return [c.top - p.bottom, p.left, p.top, p.height]; })()"); ok('额度弹窗贴着读数', pop[0] >= 0 && pop[0] < 30 && pop[1] > 100 && pop[2] > 0 && pop[3] > 200, pop); await shot('p-额度');
    await run("document.querySelector('.hz-quota [data-tab=codex]').click()"); await sleep(150); ok('切渠道后数字跟着换，也说清没在用', await get("(() => { const t = document.querySelector('.hz-quota').innerText; return t.includes('44') && t.includes('没在用') && t.includes('点此切回') && !t.includes('这个会话\\n'); })()"));
    await run("document.querySelector('.hz-quota .op-vial-route-note').click()"); await sleep(150); ok('点此切回', await get("document.querySelector('.hz-quota').innerText.includes('62')")); await key('Escape', 'Escape', 27);
    await run('__mock.openModelMenu()'); await sleep(700);
    const knob = await get("(() => { const r = document.querySelector('.op-native-effort-slot .lb[data-i=\"4\"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top - 20]; })()"); await click(knob[0], knob[1]); await sleep(300);
    ok('点一下档位就改到 Orca 里', (await get('__mock.sessions[0].effort')) === 'max', await get('__mock.sessions[0].effort')); await shot('p-滑块');
    await run("__mock.setEffort('low')"); await sleep(900); ok('Orca 里改了，滑块跟着', await get("document.querySelector('.op-native-effort-slot .hz-tube').getAttribute('aria-valuenow') === '0'")); await run('__mock.closeModelMenu()');
    // 侧栏透得出背景：地平线接着往左画；不透明就没有
    ok('侧栏不透明时只从对话区开始', await get("!document.querySelector('.hz-under')")); await run('__mock.translucent(true); window.dispatchEvent(new Event("focus"))'); await sleep(500); ok('侧栏透明时往左接上', await get("Boolean(document.querySelector('.hz-under canvas'))")); await shot('p-侧栏透明'); await run('__mock.question()'); await sleep(1500); ok('输入框让给提问卡片时，侧栏底下也撤掉', await get("!document.querySelector('.hz-under')")); await run('__mock.reset()'); await sleep(600);
    await size(1380, 1000); await sleep(1500); ok('改完宽度后重画成新的宽度', await get("(() => { const f = __mock.sessions[0].field, c = f.querySelector('.hz-art canvas'); return Math.abs(c.width / 1.5 - f.offsetWidth) < 2; })()"), await get("[__mock.sessions[0].field.querySelector('.hz-art canvas').width, __mock.sessions[0].field.offsetWidth]")); await size(1500, 1000); await sleep(500);
    await run('__mock.translucent(false); window.dispatchEvent(new Event("focus"))'); await sleep(500); ok('变回不透明就撤掉', await get("!document.querySelector('.hz-under')"));
  }

  if (want('pets')) {
    // 脚底到弧线：弧取自画出来的那条描边，脚取自画布此刻真正的位置（含过渡和旋转），都不经过 horizon-bridge 的算式
    await run(`document.head.insertAdjacentHTML('beforeend', '<style>canvas{visibility:visible!important}</style>');
      window.__feet = () => {
        const S = __mock.sessions[__mock.active], path = S.field.querySelector('.hz-edge path'), host = document.querySelector('#orca-prism-mascot-stage'); if (!path || !host?.offsetWidth) return null;
        const m = path.getScreenCTM(), len = path.getTotalLength();
        const arc = (x) => { let a = 0, b = len; for (let i = 0; i < 24; i += 1) { const c = (a + b) / 2; if (path.getPointAtLength(c).x + m.e < x) a = c; else b = c; } return path.getPointAtLength(a).y + m.f - 1.5; };
        const turn = (e) => { const c = getComputedStyle(e), t = new DOMMatrix(c.transform === 'none' ? '' : c.transform); return (c.rotate === 'none' ? 0 : parseFloat(c.rotate) * Math.PI / 180) + Math.atan2(t.b, t.a); };
        // 元素里离中心 (dx, dy) 的那一点此刻在窗口的哪里
        const at = (e, a, dx, dy) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2 + dx * Math.cos(a) - dy * Math.sin(a), r.top + r.height / 2 + dx * Math.sin(a) + dy * Math.cos(a)]; };
        const off = (q, up = 0) => q[1] - up - arc(q[0]);
        const worst = (l) => l.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
        const pets = [...host.querySelectorAll('.ag-v2-mascot-actor')].map((el) => {
          const cv = el.querySelector('canvas'), a = turn(el) + turn(cv), up = new DOMMatrix(getComputedStyle(el).transform).f, own = cv.style.transform !== '', z = Number(el.style.zIndex), foot = at(cv, a, 0, 39);
          return { id: el.dataset.mascotId, x: foot[0], up, z, rider: z > 24 && z < 38, foot, head: at(cv, a, 0, 14), gap: worst([off(foot, up), ...(own || up < -.5 ? [] : [off(at(cv, a, -15, 39), up), off(at(cv, a, 15, 39), up)])]) };
        });
        const p = host.querySelector('.ag-v2-habitat-prop'), pa = turn(p);
        return { pets, prop: { x: at(p, pa, 0, 14)[0], gap: worst([-9, 0, 9].map((d) => off(at(p, pa, d, 14)))) }, ends: [host.getBoundingClientRect().left, host.getBoundingClientRect().right] };
      };
      // 每一帧都量，返回最差的一次；叠在上面的那只单独看它离下面那只的头顶多远
      window.__watch = (ms) => new Promise((done) => { const out = { gap: 0, stack: 0, frames: 0, riders: 0, high: 0, xs: [1e9, -1e9] }, end = performance.now() + ms; const f = () => { const v = __feet(); if (v) { out.frames += 1; for (const p of v.pets) { if (p.rider) { const base = v.pets.find((q) => q !== p); out.riders += 1; out.stack = Math.max(out.stack, Math.hypot(p.foot[0] - base.head[0], p.foot[1] - base.head[1])); continue; } if (Math.abs(p.gap) > Math.abs(out.gap)) out.gap = p.gap; out.high = Math.min(out.high, p.up); out.xs = [Math.min(out.xs[0], p.x), Math.max(out.xs[1], p.x)]; } } if (performance.now() < end) requestAnimationFrame(f); else done(out); }; requestAnimationFrame(f); });`);
    const feet = () => get('__feet()'), r1 = (v) => Math.round(v * 10) / 10;
    const watch = (ms) => evaluate(`__watch(${ms})`), demo = (k) => run(`__stage.triggerDemo('${k}')`);
    const still = async (name) => { const v = await feet(), l = v ? [...v.pets.filter((p) => !p.rider).map((p) => p.gap), v.prop.gap].map(r1) : []; ok(name + '：脚底在弧线上', l.length > 1 && l.every((g) => Math.abs(g) <= 1.5), l); if (arg('verbose') !== '') console.log(name, JSON.stringify(l), JSON.stringify(v?.pets.map((p) => Math.round(p.x))), v && Math.round(v.prop.x)); return v; };
    const moving = async (name, ms, more = () => true) => { const v = await watch(ms); ok(name + '：一路贴着弧线', v.frames > 3 && Math.abs(v.gap) <= 2 && more(v), v); if (arg('verbose') !== '') console.log(name, JSON.stringify(v)); return v; };
    // 等到两只都站住、位置不再变
    const settle = async (max = 2500) => { let was = ''; for (const end = Date.now() + max; Date.now() < end;) { await sleep(90); const v = await feet(), now = v && v.pets.every((p) => p.rider || p.up > -.1) ? JSON.stringify([v.ends, v.pets.map((p) => [Math.round(p.x), Math.round(p.foot[1])])]) : ''; if (now && now === was) return; was = now; } };
    // 用鼠标把一只宠物拎到舞台的几成处，停稳了再松手，免得甩出去
    const mouse = (type, x, y) => client.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const carry = async (id, k) => { const v = await feet(), p = v.pets.find((q) => q.id === id), x = v.ends[0] + (v.ends[1] - v.ends[0]) * k, y = p.foot[1] - 14; await mouse('mousePressed', p.x, y); for (const t of [.3, .7, 1]) await mouse('mouseMoved', p.x + (x - p.x) * t, y - 40); await sleep(60); await mouse('mouseReleased', x, y - 40); await settle(); };
    await settle();
    for (const [w, h] of [[1500, 1000], [2300, 1100], [900, 900]]) {
      await size(w, h); await sleep(300); await settle(); await still(`窗口宽 ${w}`);
      for (const [name, a, b] of [['左', .08, .3], ['中', .45, .66], ['右', .88, .62]]) { await carry('clawd', a); await carry('cat', b); await still(`窗口宽 ${w}，停在${name}`); await shot(`w-${w}-${name}`); }
    }
    await size(1500, 1000); await sleep(400); await settle();
    await carry('clawd', .1); await demo('walk'); await moving('走动', 2500, (v) => v.xs[1] - v.xs[0] > 20);
    await carry('clawd', .12); await demo('toss'); await moving('抛起来', 1200, (v) => v.high < -20); await settle(); await still('落地后');
    await demo('leapfrog'); await moving('跳过去', 900, (v) => v.high < -10);
    { const p = (await feet()).pets.find((q) => q.id === 'cat'), y = p.foot[1] - 14, m = (type, x, yy) => client.send('Input.dispatchMouseEvent', { type, x, y: yy, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }), left = (await feet()).ends[0]; const seen = watch(1000); await m('mousePressed', p.x, y); for (let i = 1; i <= 20; i += 1) { await m('mouseMoved', p.x + (left + 60 - p.x) * i / 20, y - 60); await sleep(25); } const held = (await feet()).pets.find((q) => q.id === 'cat'); ok('拖着时跟手', Math.abs(held.x - left - 60) <= 8, [held.x - left]); await m('mouseReleased', left + 60, y - 60); const v = await seen; ok('拖着走：高度只差在抬起来的那一段', Math.abs(v.gap) <= 2 && v.high < -40, v); await settle(); await still('拖到左边放下'); }
    // 叠罗汉：在左边坡上叠，上面那只的脚踩着下面那只的头
    await carry('clawd', .08); await demo('stack'); await sleep(400); { const v = await watch(400); ok('叠罗汉站得正', v.riders > 0 && v.stack <= 2 && Math.abs(v.gap) <= 1.5, v); if (arg('verbose') !== '') console.log('叠', JSON.stringify(v)); await shot('w-叠罗汉'); } await demo('unstack'); await settle(); await still('下来以后');
    for (const [name, pose] of [['睡着', 'sleep'], ['坐着', 'loaf']]) { await carry('clawd', .1); await carry('cat', .3); await run(`__stage.inspectPose({ pose: '${pose}' })`); await sleep(300); await still(name); await shot('w-' + name); await run('__stage.inspectPose(null)'); }
    for (const mode of ['candle', 'coffee', 'campfire', 'vinyl']) { await run(`__stage.setHabitatPreview('${mode}')`); await sleep(100); await still('道具 ' + mode); }
    await run('__mock.switchTo(1)'); await sleep(300); await settle(); await still('换会话后'); await run('__mock.switchTo(0)'); await sleep(300); await settle(); await still('换回来');
    await run("__mock.type('一行\\n'.repeat(5))"); await moving('打字换行', 700); await still('弧升高后'); await run('__mock.clear()'); await sleep(600);
    await run("__orcaPrismUpdateConfig({ surfacePreset: 'crystal-light' }, { persist: false })"); await sleep(700); await still('浅色'); await shot('w-浅色');
    await run("__orcaPrismUpdateConfig({ surfacePreset: 'titanium-dark' }, { persist: false })");
    // 停在别处、换回经典：晨线加的东西一样不剩
    const clean = () => get("(() => { const h = document.querySelector('#orca-prism-mascot-stage'), l = [...h.querySelectorAll('.ag-v2-mascot-actor, .ag-v2-habitat-prop, canvas')]; return l.length > 3 && !h.hasAttribute('data-hz-pets') && l.every((e) => { const c = getComputedStyle(e); return c.translate === 'none' && c.rotate === 'none' && !/--hz/.test(e.getAttribute('style') || ''); }); })()");
    for (const [name, c] of [['停在窗口底部', { mascotDock: 'dock' }], ['停在右下角', { mascotDock: 'right' }], ['经典外观', { mascotDock: 'composer', look: 'classic' }]]) { await run(`__orcaPrismUpdateConfig(${JSON.stringify(c)}, { persist: false })`); await sleep(800); ok(name + '：宠物不受晨线影响', await clean()); }
    await run("__orcaPrismUpdateConfig({ look: 'horizon' }, { persist: false })"); await sleep(1200); await still('换回晨线');
  }

  if (want('look')) {
    const saved = () => get('__mock.savedConfig ? JSON.parse(__mock.savedConfig) : null');
    const left = () => get("[document.querySelectorAll('.hz-layer, .hz-under, .hz-quota, .hz-tube').length, document.querySelectorAll('[data-hz-card], [data-hz-field], [data-hz-root], [data-hz-bar], [data-hz-pets], [data-hz]').length, __mock.sessions[0].card.getAttribute('style') || '', document.documentElement.hasAttribute('data-orca-prism-look')]");
    const pick = (v) => run(`const e = document.querySelector('[data-op-look]'); e.value = '${v}'; e.dispatchEvent(new Event('change', { bubbles: true }));`);
    ok('打开就不写设置', (await saved()) === null);
    await run("const m = document.querySelector('[data-k=accentTone]'); m.value = 'iris'; m.dispatchEvent(new Event('change', { bubbles: true }));"); ok('改别的设置也不把外观写进去', !('look' in (await saved())), await saved());
    await run("document.querySelector('.op-tele-chip[data-tele-chip=quota]').click()"); await sleep(300);
    const before = await saved(); await pick('classic'); await sleep(900); let v = await view();
    ok('换到经典马上生效', v.look === null && !v.on && v.op !== 'absolute', v); ok('经典下没有晨线的残留', JSON.stringify(await left()) === '[0,0,"",false]', await left()); ok('经典下输入框上的滚轮和 Orca 原来一样', (await roll(v.card.l + 200, v.card.t + 6, -240)) === 0);
    ok('经典的光晕、波纹、流光边都回来了', await get("Boolean(document.querySelector('#orca-prism-aura-layer') && getComputedStyle(document.querySelector('#orca-prism-aura-layer')).display === 'block' && document.querySelector('#orca-prism-matrix-ripple-layer') && document.querySelector('[data-ag-cs-prism-box=\"1\"]'))"));
    ok('只多记了 look，其他设置一个没变', JSON.stringify({ ...(await saved()), look: 0 }) === JSON.stringify({ ...before, look: 0 }) && (await saved()).look === 'classic', await saved()); await shot('l-经典');
    for (let i = 0; i < 3; i += 1) { await pick('horizon'); await sleep(250); await pick('classic'); await sleep(250); } ok('来回切不残留', JSON.stringify(await left()) === '[0,0,"",false]' && (await get("document.querySelectorAll('.op-telemetry-strip, #orca-prism-mascot-stage, #orca-prism-vial-popover').length")) <= 3, await left());
    await pick('horizon'); await sleep(900); v = await sane('换回晨线'); ok('又接上了', v.on && v.layers === 1, v.layers);
    ok('旧光效真的停了', await get("getComputedStyle(document.querySelector('#orca-prism-aura-layer') || document.head).display === 'none' && !document.querySelector('.ag-cs-prism-rim-cv') && !document.querySelector('[data-ag-cs-prism-box=\"1\"]')"));
    // 总开关、明暗、换明暗后仍能用
    await run("const e = document.querySelector('[data-k=enabled]'); e.checked = false; e.dispatchEvent(new Event('change', { bubbles: true }));"); await sleep(400); ok('总开关关掉后恢复 Orca 原样', JSON.stringify(await left()) === '[0,0,"",false]' && (await view()).canSend !== undefined, await left());
    await run("const e = document.querySelector('[data-k=enabled]'); e.checked = true; e.dispatchEvent(new Event('change', { bubbles: true }));"); await sleep(700); await sane('总开关再打开');
    await run("const m = document.querySelector('[data-k=surfacePreset]'); m.value = 'auto'; m.dispatchEvent(new Event('change', { bubbles: true })); __mock.setTheme(false)"); await sleep(900); await sane('浅色'); ok('跟着变浅', await get("getComputedStyle(__mock.sessions[0].pane).backgroundColor === 'rgb(233, 238, 250)'"), await get("getComputedStyle(__mock.sessions[0].pane).backgroundColor")); await shot('l-浅色'); await run('__mock.setTheme(true)'); await sleep(700); ok('再变回深色', await get("document.documentElement.getAttribute('data-ag-cs-theme') === 'dark'"));
    // 出错：自动退回经典，记一条日志，打字不断，设置不动
    v = await view(); await click(v.ed.l + 40, v.ed.y); await type('打到一半'); const cfg = JSON.stringify(await saved()); logs.length = 0; await run("__orcaPrismDebug.breakHorizon()"); await type('还在打'); await sleep(900); v = await view();
    ok('出错就退回经典', v.look === null && !v.on && JSON.stringify(await left()) === '[0,0,"",false]', v); ok('打到一半的字没丢，接着能打', v.text.includes('打到一半还在打') && v.focus && v.canType && v.canSend, [v.text, v.focus]);
    ok('日志里有一条', (await get('__logged.length')) === 1 && (await get('__logged[0]')).includes('退回经典'), await get('__logged')); ok('出错不改设置', JSON.stringify(await saved()) === cfg); logs.length = 0;
    await pick('horizon'); await sleep(700); ok('再选一次晨线能重试', (await view()).on);
    await run('__orcaPrismTeardown()'); await sleep(200); ok('卸载后不留东西', JSON.stringify(await left()) === '[0,0,"",false]', await left());
  }
  ok('没有报错', logs.length === 0, logs.slice(0, 3));
} finally { await s.close(); }
console.log(`${part}：${n} 项，${fails.length} 项不对`);
process.exitCode = fails.length ? 1 : 0;
