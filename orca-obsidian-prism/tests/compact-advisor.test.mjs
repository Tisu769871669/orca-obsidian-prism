import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../src/i18n.js';
import '../src/compact-advisor.js';

const {
  createSnoozeStore,
  decideCompactFillAction,
  evaluateCompactAdvice,
  resolveCompactThresholds,
} = globalThis.__orcaPrismCompactAdvisor;

test('四套模型自动压缩红线、温和/强烈两级阈值与余量计算精确', () => {
  // 1. Gemini 1M 窗口：自动线 512k | 温和 320k | 强烈 440k
  const gemini = resolveCompactThresholds({ modelRaw: 'Gemini 4 Neon', agent: 'antigravity', maxTokens: 1_048_576 });
  assert.deepEqual(
    { family: gemini.family, autoLine: gemini.autoLine, warnAt: gemini.warnAt, urgentAt: gemini.urgentAt, label: gemini.label },
    { family: 'gemini', autoLine: 512_000, warnAt: 320_000, urgentAt: 440_000, label: '~512k' }
  );

  // 2. Codex / GPT 窗口：自动线 425k | 温和 240k | 强烈 340k
  const codex = resolveCompactThresholds({ modelRaw: 'gpt-6.2-sol', agent: 'codex', maxTokens: 475_000 });
  assert.deepEqual(
    { family: codex.family, autoLine: codex.autoLine, warnAt: codex.warnAt, urgentAt: codex.urgentAt, label: codex.label },
    { family: 'codex', autoLine: 425_000, warnAt: 240_000, urgentAt: 340_000, label: '~425k' }
  );

  // 3. Claude 200k 窗口：自动线 160k | 温和 110k | 强烈 140k
  const claude = resolveCompactThresholds({ modelRaw: 'Claude Opus 5.5', agent: 'claude', maxTokens: 200_000 });
  assert.deepEqual(
    { family: claude.family, autoLine: claude.autoLine, warnAt: claude.warnAt, urgentAt: claude.urgentAt, label: claude.label },
    { family: 'claude', autoLine: 160_000, warnAt: 110_000, urgentAt: 140_000, label: '~160k' }
  );

  // 4. 未知模型回退比例：80% / 50% / 68%
  const unknown = resolveCompactThresholds({ modelRaw: 'Custom-Local-Model', maxTokens: 300_000 });
  assert.deepEqual(
    { family: unknown.family, autoLine: unknown.autoLine, warnAt: unknown.warnAt, urgentAt: unknown.urgentAt, label: unknown.label },
    { family: 'generic', autoLine: 240_000, warnAt: 150_000, urgentAt: 204_000, label: '~240k' }
  );

  const ok = evaluateCompactAdvice({ modelRaw: 'Gemini 4 Neon', usedTokens: 200_000, hasContextData: true, isWorking: false });
  assert.equal(ok.level, 'ok');
  assert.equal(ok.showBanner, false);
  assert.equal(ok.pillTone, 'normal');
  assert.equal(ok.remainingToAuto, 312_000);
  assert.equal(ok.refValue, '还剩 312k');

  const over = evaluateCompactAdvice({ modelRaw: 'Gemini 4 Neon', usedTokens: 520_000, hasContextData: true, isWorking: false });
  assert.equal(over.level, 'urgent');
  assert.equal(over.showBanner, true);
  assert.equal(over.refValue, '已触及红线');
});

test('运行态静默规则与热缓存 >=90% 温和保护区分', () => {
  // 运行态（streaming/tool-use）即使到达红线也不弹提示卡片、不给底栏施压，仅参考线数值标红
  const working = evaluateCompactAdvice({
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 460_000,
    hasContextData: true,
    isWorking: true,
    cacheHitPct: 95.2,
  });
  assert.equal(working.rawLevel, 'urgent');
  assert.equal(working.refTone, 'urgent');
  assert.equal(working.showBanner, false);
  assert.equal(working.pillTone, 'normal');

  // 空闲 + 温和档 + 热缓存 >= 90%：给出热缓存温和保护提示
  const hotWarn = evaluateCompactAdvice({
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 360_000,
    hasContextData: true,
    isWorking: false,
    cacheHitPct: 93.4,
  });
  assert.equal(hotWarn.level, 'warn');
  assert.equal(hotWarn.hotCache, true);
  assert.equal(hotWarn.showBanner, true);
  assert.equal(hotWarn.pillTone, 'warn');
  assert.match(hotWarn.bannerText, /缓存仍热.*当前子任务完成后再 \/compact/);

  // 空闲 + 温和档 + 缓存 < 90%：常规空闲建议文案
  const coolWarn = evaluateCompactAdvice({
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 360_000,
    hasContextData: true,
    isWorking: false,
    cacheHitPct: 78.5,
  });
  assert.equal(coolWarn.hotCache, false);
  assert.doesNotMatch(coolWarn.bannerText, /缓存仍热/);
  assert.match(coolWarn.bannerText, /\/compact/);

  // 空闲 + 强烈提醒档（即便缓存 >= 90%，距自动压缩不足 ~72k 仍强提醒立即 /compact）
  const urgent = evaluateCompactAdvice({
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 452_000,
    hasContextData: true,
    isWorking: false,
    cacheHitPct: 96.8,
  });
  assert.equal(urgent.level, 'urgent');
  assert.equal(urgent.showBanner, true);
  assert.equal(urgent.pillTone, 'urgent');
  assert.match(urgent.bannerText, /距自动压缩（~512k）仅剩 60k，建议立即 \/compact/);
});

test('每会话独立暂缓 +100k 不串扰，关闭开关彻底静默', () => {
  const store = createSnoozeStore();
  const thresholds = resolveCompactThresholds({ modelRaw: 'Gemini 4 Neon' });

  // 会话 A 在 350k 点暂缓 +100k -> 隐藏到 450k
  const sA = store.snooze('session-A', 350_000, thresholds);
  assert.equal(sA.untilTokens, 450_000);

  const aAt440 = evaluateCompactAdvice({
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 440_000,
    hasContextData: true,
    isWorking: false,
    snoozeUntilTokens: sA.untilTokens,
    snoozeOffsetTokens: sA.offsetTokens,
  });
  assert.equal(aAt440.snoozed, true);
  assert.equal(aAt440.showBanner, false);
  assert.equal(aAt440.pillTone, 'normal');

  // 会话 A 涨到 450k 后恢复强提醒
  const aAt450 = evaluateCompactAdvice({
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 450_000,
    hasContextData: true,
    isWorking: false,
    snoozeUntilTokens: sA.untilTokens,
    snoozeOffsetTokens: sA.offsetTokens,
  });
  assert.equal(aAt450.snoozed, false);
  assert.equal(aAt450.showBanner, true);
  assert.equal(aAt450.level, 'urgent');

  // 切换到会话 B（无暂缓记录）在 360k 仍独立提醒，不与会话 A 串扰
  assert.equal(store.get('session-B'), null);
  const bAt360 = evaluateCompactAdvice({
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 360_000,
    hasContextData: true,
    isWorking: false,
  });
  assert.equal(bAt360.showBanner, true);

  // 关闭 compactAdvisor 单开关后无任何提示与微光
  const disabled = evaluateCompactAdvice({
    enabled: false,
    modelRaw: 'Gemini 4 Neon',
    usedTokens: 480_000,
    hasContextData: true,
    isWorking: false,
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.showBanner, false);
  assert.equal(disabled.pillTone, 'normal');
  assert.equal(disabled.refValue, '');
});

test('草稿保护逻辑：空输入框安全填入 /compact，已有草稿仅复制绝不覆盖', () => {
  assert.deepEqual(decideCompactFillAction(''), {
    action: 'insert',
    text: '/compact',
    toast: '已填入 /compact',
  });
  assert.deepEqual(decideCompactFillAction('   \u200B  '), {
    action: 'insert',
    text: '/compact',
    toast: '已填入 /compact',
  });
  assert.deepEqual(decideCompactFillAction('/compact'), {
    action: 'focus-only',
    text: '/compact',
    toast: '已就绪 /compact',
  });
  assert.deepEqual(decideCompactFillAction('帮我继续修一下这个报错'), {
    action: 'copy',
    text: '/compact',
    toast: '已复制 /compact',
  });
});

test('Claude 200k / 1M (Opus 5.5 / Fable 5.2 / [1m]) 窗口阈值与默认上下文容量解析精确', () => {
  const { resolveDefaultContextWindow } = globalThis.__orcaPrismCompactAdvisor;
  assert.equal(resolveDefaultContextWindow({ modelRaw: 'Opus 5.5', agent: 'claude' }), 1_000_000);
  assert.equal(resolveDefaultContextWindow({ modelRaw: 'Claude Opus 5.5', agent: 'antigravity' }), 200_000);
  assert.equal(resolveDefaultContextWindow({ modelRaw: 'Sonnet 5.5', agent: 'claude' }), 200_000);
  assert.equal(resolveDefaultContextWindow({ modelRaw: 'Fable 5.2', agent: 'claude' }), 200_000);
  assert.equal(resolveDefaultContextWindow({ modelRaw: 'claude-sonnet-5-5[1m]', agent: 'claude' }), 1_000_000);

  const opus1m = resolveCompactThresholds({ modelRaw: 'Opus 5.5', agent: 'claude' });
  assert.deepEqual(
    { family: opus1m.family, autoLine: opus1m.autoLine, warnAt: opus1m.warnAt, urgentAt: opus1m.urgentAt, label: opus1m.label },
    { family: 'claude', autoLine: 800_000, warnAt: 500_000, urgentAt: 680_000, label: '~800k' }
  );

  const fable200k = resolveCompactThresholds({ modelRaw: 'Fable 5.2', agent: 'claude' });
  assert.deepEqual(
    { family: fable200k.family, autoLine: fable200k.autoLine, warnAt: fable200k.warnAt, urgentAt: fable200k.urgentAt, label: fable200k.label },
    { family: 'claude', autoLine: 160_000, warnAt: 110_000, urgentAt: 140_000, label: '~160k' }
  );
});
