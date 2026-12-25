// 演示页内容：对话、项目名、机器人都是编的。在注入 Prism 之前运行
(() => {
  const mock = window.__mock, [a, b] = mock.sessions, $ = (s) => document.querySelector(s);
  const bot = (h, name, text, time) => `<div role="option"><span class="ball" style="--h:${h}"></span><p><b>${name}</b><small>${text}</small></p><em>${time}</em></div>`;
  const job = (h, name, text, time, on) => `<div role="option" aria-selected="${Boolean(on)}"><span class="dot" style="--h:${h}"></span><p>${name}<br><small>${text}</small></p><em>${time}</em></div>`;
  $('#title').innerHTML = '<b>Orca</b><span>演示数据</span>';
  $('#side').innerHTML = '<div class="find">搜索</div><h6>机器人</h6>' + bot(28, '代码助手', '图片链接修好了，在补测试', '刚刚') + bot(205, '资料员', '整理了 12 条更新', '8 分') + bot(265, '审稿', '没有发现新问题', '1 时')
    + '<h6>star-notes</h6>' + job(190, '导出 Markdown', '等你说话', '', true) + job(265, '标签改名', '全部通过', '12 分') + job(28, '搜索变慢', '已合并', '昨天')
    + '<h6>sky-weather</h6>' + job(150, '雷达图配色', '等你看一眼', '2 天') + job(205, '离线缓存', '在写测试', '3 天');
  a.tabEl.textContent = '导出 Markdown'; b.tabEl.textContent = '标签改名';
  document.querySelectorAll('.composer-wrap > .row').forEach((e) => { e.textContent = 'star-notes · main'; });
  $('#status .grow').textContent = 'main';
  const say = (role, html) => { const m = document.createElement('div'); m.className = 'msg'; m.dataset.role = role; m.dataset.messageRole = role; m.innerHTML = role === 'user' ? `<div>${html}</div>` : html; return m; };
  a.list.replaceChildren(
    say('user', '<p>导出 Markdown 之后图片全断了，帮我看看</p>'),
    say('assistant', `<button type="button" aria-expanded="false">已思考 6 秒</button><div></div>
<p>找到了。导出时写进去的是图片在这台电脑上的绝对路径，换个地方就打不开。改成跟着文件走的相对路径，图片一起复制过去：</p>
<pre><code><span class="k">export async function</span> <span class="f">exportNote</span>(note, dir) {
  <span class="k">const</span> images = <span class="k">await</span> <span class="f">copyImages</span>(note.images, <span class="f">join</span>(dir, <span class="s">'images'</span>));
  <span class="k">const</span> body = <span class="f">relink</span>(note.body, (id) =&gt; <span class="s">\`images/\${</span>images.<span class="f">get</span>(id)<span class="s">}\`</span>);
  <span class="k">await</span> <span class="f">writeFile</span>(<span class="f">join</span>(dir, note.slug + <span class="s">'.md'</span>), body);
}</code></pre>
<p>试了三种情况，都对：</p>
<ul><li>同一张图用了两次，只复制一份</li><li>图片已经删了，留下文字说明</li><li>标题里有斜杠，<strong>不会再建出多余的文件夹</strong></li></ul>`));
  a.scroller.scrollTop = 1e9;
  mock.setUsageSilently(38, [Date.now() / 1000 + 9900, Date.now() / 1000 + 3.2 * 86400]);
  // 右边的改动面板：只在需要时打开（给 design/ 里的样图当右栏画面）
  const line = (cls, text) => `<i class="${cls}">${text.replace(/[&<]/g, (c) => ({ '&': '&amp;', '<': '&lt;' })[c])}</i>`;
  const file = (name, add, cut) => `<div class="file"><span>${name}</span><ins>+${add}</ins><del>−${cut}</del></div>`;
  const panel = document.createElement('section'); panel.id = 'changes';
  panel.innerHTML = '<h4>改动 · 4 个文件</h4>' + file('src/export/markdown.js', 18, 6) + file('src/export/images.js', 31, 0) + file('src/export/slug.js', 9, 2) + file('tests/export.test.js', 44, 0)
    + '<pre>' + [['', 'export async function exportNote(note, dir) {'], ['cut', "  const body = note.body;"], ['add', "  const images = await copyImages("], ['add', "    note.images, join(dir, 'images'));"], ['add', '  const body = relink(note.body, (id) =>'], ['add', '    `images/${images.get(id)}`);'], ['cut', "  const file = join(dir, note.title + '.md');"], ['add', "  const file = join(dir, note.slug + '.md');"], ['', '  await writeFile(file, body);'], ['', '}']].map((x) => line(...x)).join('')
    + '</pre><h4>测试</h4>' + ['同一张图用两次，只复制一份', '图片已经删了，留下文字说明', '标题里有斜杠，换成短横线', '没有图片时不建文件夹'].map((t) => `<div class="file"><span>${t}</span><ins>通过</ins></div>`).join('');
  $('#app').insertBefore(panel, $('#status'));
  // 英文版：同一套内容，Orca 自己那部分也换成英文。放在最后，盖掉上面的中文
  if (window.__demoLang !== 'en') return;
  document.documentElement.lang = 'en';
  $('#title').innerHTML = '<b>Orca</b><span>Demo data</span>';
  $('#side').innerHTML = '<div class="find">Search</div><h6>Bots</h6>' + bot(28, 'Code helper', 'Fixed the image links', 'now') + bot(205, 'Researcher', 'Sorted 12 updates', '8m') + bot(265, 'Reviewer', 'No new issues', '1h')
    + '<h6>star-notes</h6>' + job(190, 'Export to Markdown', 'Waiting for you', '', true) + job(265, 'Rename tags', 'All tests pass', '12m') + job(28, 'Slow search', 'Merged', '1d')
    + '<h6>sky-weather</h6>' + job(150, 'Radar colors', 'Ready for a look', '2d') + job(205, 'Offline cache', 'Writing tests', '3d');
  a.tabEl.textContent = 'Export to Markdown'; b.tabEl.textContent = 'Rename tags';
  $('[data-usage-trigger]').textContent = 'Usage 62%'; $('[data-usage-trigger]').setAttribute('aria-label', 'Usage');
  document.querySelectorAll('.bar button').forEach((e) => { if (e.textContent === '完全访问') e.textContent = 'Full access'; });
  a.list.replaceChildren(
    say('user', '<p>Images break after I export to Markdown. Can you take a look?</p>'),
    say('assistant', `<button type="button" aria-expanded="false">Thought for 6s</button><div></div>
<p>Found it. The export writes each image’s full path on this computer, so it breaks anywhere else. Now it uses relative paths and copies the images along:</p>
${a.list.querySelector('pre').outerHTML}
<p>I tried three cases and they all work:</p>
<ul><li>The same image used twice is copied once</li><li>A deleted image leaves a text note</li><li>A slash in the title <strong>no longer creates extra folders</strong></li></ul>`));
  a.scroller.scrollTop = 1e9;
})();
