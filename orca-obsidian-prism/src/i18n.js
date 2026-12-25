// ============================================================================
// Orca Obsidian Prism — 界面语言（Node / 浏览器共用）
//   tr('原文 {0}', 值)   中文原文就是键：中文界面原样返回，英文界面查 i18n-en.js
//   later('原文')        先记下原文、显示时才 tr()，给加载时就求值的常量和会留到换语言之后的状态用
// 同一句中文要翻成两种英文时，在原文后面加 ##说明（显示中文时去掉）。
// 后台程序送来的提示也是中文原文，页面显示时 tr() 一次：带数字的句子按 {0} 的位置对回去。
// ============================================================================
(function (G) {
  'use strict';

  const HAN = /\p{Script=Han}/u;
  let lang = 'zh';
  let patterns = null;
  const seen = new Map();

  const dict = () => G.__orcaPrismI18nEn || {};
  const fill = (text, args) => (args.length ? text.replace(/\{(\d)\}/g, (m, i) => (i in args ? String(args[i]) : m)) : text);

  // 「刷新失败（{0}）」这样的键编成正则，固定文字越长越先试
  function compile() {
    const weight = (k) => k.replace(/\{\d\}/g, '').length;
    return Object.keys(dict())
      .filter((k) => /\{\d\}/.test(k) && !k.includes('##'))
      .sort((a, b) => weight(b) - weight(a))
      .map((k) => {
        const order = [];
        const body = k.split(/(\{\d\})/).map((p) => {
          if (!/^\{\d\}$/.test(p)) return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          order.push(Number(p[1]));
          return '([\\s\\S]+?)';
        });
        return { re: new RegExp('^' + body.join('') + '$'), order, key: k };
      });
  }

  function translate(text) {
    const direct = dict()[text];
    if (direct !== undefined) return direct;
    if (!HAN.test(text)) return text;
    if (seen.has(text)) return seen.get(text);
    patterns ??= compile();
    let out = text;
    // 「甲｜乙｜丙」是几句并在一起，一句一句翻
    if (text.includes('｜')) out = text.split(/\s*｜\s*/).map(translate).join(dict()['｜']);
    else for (const { re, order, key } of patterns) {
      const m = re.exec(text);
      if (!m) continue;
      const args = [];
      order.forEach((slot, i) => { args[slot] = translate(m[i + 1]); });
      out = fill(dict()[key], args);
      break;
    }
    if (seen.size > 500) seen.clear();
    seen.set(text, out);
    return out;
  }

  function tr(source, ...args) {
    const text = String(source ?? '');
    if (lang === 'zh') return fill(text.includes('##') ? text.split('##')[0] : text, args);
    return args.length ? fill(dict()[text] ?? text.split('##')[0], args) : translate(text);
  }

  const isChinese = (tag) => /^(zh|yue|cmn)\b/i.test(String(tag || '').replace(/_/g, '-'));

  /**
   * 该用哪种语言：手动选的 > Orca 的界面语言 > 系统语言（中文用中文，其余用英文）
   */
  function resolveLanguage({ setting = 'auto', host = '', system = '' } = {}) {
    if (setting === 'zh' || setting === 'en') return setting;
    // Orca 选「跟随系统」或装了语言插件时，存的不是语言代号，当作认不出
    const known = /^[a-z]{2,3}([-_][a-z0-9]+)*$/i.test(host) ? host : '';
    return isChinese(known || system) ? 'zh' : 'en';
  }

  G.__orcaPrismI18n = {
    tr,
    later: (source) => source,
    resolveLanguage,
    get language() { return lang; },
    setLanguage(next) { lang = next === 'en' ? 'en' : 'zh'; },
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
