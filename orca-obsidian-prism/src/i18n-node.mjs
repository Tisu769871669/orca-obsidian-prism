// 命令行和后台日志的语言：PRISM_LANG 环境变量 > 设置面板里选的 > 系统语言（中文用中文，其余用英文）
import fs from 'node:fs';
import './i18n-en.js';
import './i18n.js';

const I18N = globalThis.__orcaPrismI18n;
const USER_CONFIG = new URL('../user-config.state.json', import.meta.url);

export const { tr } = I18N;

/** 只有直接运行的命令才调用；被别的模块引用时保持中文原文 */
export function useSystemLanguage(env = process.env, file = USER_CONFIG) {
  let saved = '';
  // 只读这一项；读不了就当没选过，设置文件的错误由守护进程自己处理
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).language; } catch {}
  I18N.setLanguage(I18N.resolveLanguage({
    setting: env.PRISM_LANG || saved,
    system: Intl.DateTimeFormat().resolvedOptions().locale,
  }));
}

/** 打印一行，显示时才翻译 */
export const say = (text) => console.log(tr(text));
export const sayError = (text) => console.error(tr(text));
