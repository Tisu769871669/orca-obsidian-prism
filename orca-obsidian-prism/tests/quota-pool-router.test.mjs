import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../src/quota-pool-router.js';

const {
  resolveActivePoolId,
  formatTightestQuotaChip,
  formatQuotaChipTitle,
  resolvePoolStatusTag,
  buildPoolCardViewModel,
} = globalThis.__orcaPrismPoolRouter;

function makePools({ ccAvailable = true, ccStatus = 'ok', hapiLast = true, dsLast = false, includeCcPro = true } = {}) {
  const pools = {
    gemini: {
      id: 'gemini',
      kind: 'window',
      label: 'Gemini',
      tabLabel: 'Gemini',
      provider: 'AGY · Gemini',
      available: true,
      h5: { remainingPct: 97.4, usedPct: 2.6, resetText: '3h 30m' },
      weekly: { remainingPct: 98.7, usedPct: 1.3, resetText: '6d 17h' },
    },
    claude: {
      id: 'claude',
      kind: 'window',
      label: 'Claude',
      tabLabel: 'Claude',
      provider: 'AGY · Claude & GPT',
      available: true,
      h5: { remainingPct: 100, usedPct: 0, resetText: '' },
      weekly: { remainingPct: 37.1, usedPct: 62.9, resetText: '2d 20h' },
    },
    codex: {
      id: 'codex',
      kind: 'window',
      label: 'Codex',
      tabLabel: 'Codex',
      provider: 'Codex / ChatGPT',
      available: true,
      h5: { remainingPct: 99, usedPct: 1, resetText: '2h 52m' },
      weekly: { remainingPct: 82, usedPct: 18, resetText: '5d 21h' },
    },
    'magpie:hapi': {
      id: 'magpie:hapi',
      magpieId: 'hapi',
      kind: 'balance',
      label: 'Hapi',
      tabLabel: 'Hapi',
      provider: 'Hapi · Magpie API',
      available: true,
      balanceDisplay: '$95.74',
      balanceValue: 95.74,
      currency: 'USD',
      currencySymbol: '$',
      cost7dActual: 3.88,
      cost7dDisplay: '$3.88',
      cost7dCurrency: 'USD',
      cost7dSource: 'provider_actual',
      cost7dCalls: 49,
      costTodayDisplay: '$2.45',
      last: hapiLast,
      models: ['magpie-hapi/hapi/claude-opus-5-5', 'hapi/claude-sonnet-5-5', 'hapi/claude-fable-5-2'],
      matchTokens: ['hapi'],
    },
    'magpie:deepseek': {
      id: 'magpie:deepseek',
      magpieId: 'deepseek',
      kind: 'balance',
      label: 'DeepSeek',
      tabLabel: 'DS',
      provider: 'DeepSeek · Magpie API',
      available: true,
      balanceDisplay: '¥1514.16',
      balanceValue: 1514.16,
      currency: 'CNY',
      currencySymbol: '¥',
      cost7dActual: 1.25,
      cost7dDisplay: '$1.25',
      cost7dCurrency: 'USD',
      cost7dSource: 'magpie_usage',
      cost7dCalls: 18,
      last: dsLast,
      models: ['magpie/deepseek/deepseek-chat', 'deepseek/deepseek-reasoner'],
      matchTokens: ['deepseek'],
    },
    'magpie:openrouter': {
      id: 'magpie:openrouter',
      magpieId: 'openrouter',
      kind: 'balance',
      label: 'OpenRouter',
      tabLabel: 'OR',
      provider: 'OpenRouter · Magpie API',
      available: true,
      balanceDisplay: '$12.40',
      balanceValue: 12.4,
      currency: 'USD',
      currencySymbol: '$',
      cost7dActual: 3.1,
      cost7dDisplay: '$3.10',
      cost7dCurrency: 'USD',
      cost7dSource: 'provider_actual',
      cost7dCalls: 9,
      last: false,
      models: ['openrouter/kimi-k2', 'openrouter/qwen-3'],
      matchTokens: ['openrouter'],
    },
  };
  if (includeCcPro) {
    pools['cc-pro'] = {
      id: 'cc-pro',
      magpieId: null,
      kind: 'window',
      label: 'Claude Code',
      tabLabel: 'CC Pro',
      provider: 'Claude Code · Official',
      available: ccAvailable,
      ccProStatus: ccStatus,
      ccProError: ccAvailable ? null : ccStatus === 'proxy_required' ? '未配置显式代理（CC Pro 禁止无代理直连）' : '不可达',
      h5: ccAvailable ? { remainingPct: 91, usedPct: 9, resetText: '3h 10m' } : null,
      weekly: ccAvailable ? { remainingPct: 77, usedPct: 23, resetText: '4d 12h' } : null,
      models: [],
      matchTokens: [],
    };
  }
  return pools;
}

test('resolveActivePoolId 全矩阵零串池：pi 引擎 Magpie、官方 CC Pro、AGY 与 Codex 精确路由', () => {
  const pools = makePools();
  const order = Object.keys(pools);

  // pi 引擎 / Hapi 绝不串到 AGY claude 或 CC Pro
  assert.equal(resolveActivePoolId('Hapi Claude Opus 5.5 · Max', 'pi', pools, order), 'magpie:hapi');
  assert.equal(resolveActivePoolId('magpie-hapi/hapi/claude-opus-5-5', 'pi', pools, order), 'magpie:hapi');
  assert.equal(resolveActivePoolId('Hapi Claude Sonnet 5.5', 'antigravity', pools, order), 'magpie:hapi');
  assert.equal(resolveActivePoolId('hapi/claude-fable-5-2', 'claude', pools, order), 'magpie:hapi');

  // DeepSeek Flash / V4 Pro / magpie/deepseek/* 归属 DS，绝不因 flash 串到 gemini 或因 agent 串到 claude
  assert.equal(resolveActivePoolId('DeepSeek Flash', 'pi', pools, order), 'magpie:deepseek');
  assert.equal(resolveActivePoolId('magpie/deepseek/deepseek-chat', 'pi', pools, order), 'magpie:deepseek');
  assert.equal(resolveActivePoolId('DeepSeek V4 Pro', 'claude', pools, order), 'magpie:deepseek');
  assert.equal(resolveActivePoolId('deepseek/deepseek-chat', '', pools, order), 'magpie:deepseek');

  // 未来任意新接入的 Magpie 提供商（含去掉通用族名后的特色模型名）自动路由
  assert.equal(resolveActivePoolId('OpenRouter Claude Opus 5.5', 'pi', pools, order), 'magpie:openrouter');
  assert.equal(resolveActivePoolId('Kimi K2', 'pi', pools, order), 'magpie:openrouter');
  assert.equal(resolveActivePoolId('openrouter/qwen-3', '', pools, order), 'magpie:openrouter');

  // Codex / GPT 与 AGY Gemini
  assert.equal(resolveActivePoolId('GPT-6.2 Sol', 'codex', pools, order), 'codex');
  assert.equal(resolveActivePoolId('Gemini 4 Neon · High', 'antigravity', pools, order), 'gemini');
  assert.equal(resolveActivePoolId('Gemini 4 Flash', 'antigravity', pools, order), 'gemini');

  // 官方 Claude Code (claude 引擎) 一律路由至 CC Pro，绝不误判为 AGY claude、Hapi 或 DS
  assert.equal(resolveActivePoolId('Opus 5.5 · High', 'claude', pools, order), 'cc-pro');
  assert.equal(resolveActivePoolId('Sonnet 5.5', 'claude', pools, order), 'cc-pro');
  assert.equal(resolveActivePoolId('Haiku 5.5', 'claude-code', pools, order), 'cc-pro');
  assert.equal(resolveActivePoolId('Fable 5.2', 'claude', pools, order), 'cc-pro');
  assert.equal(resolveActivePoolId('auto/claude-opus-5-5', 'claude-code', pools, order), 'cc-pro');

  // Antigravity 内选 Claude 模型路由至 AGY claude（非 CC Pro）
  assert.equal(resolveActivePoolId('Claude Opus 5.5', 'antigravity', pools, order), 'claude');
  assert.equal(resolveActivePoolId('Claude Opus 5.5', '', pools, order), 'claude');

  // 即使 CC Pro 暂不可用（如 proxy_required）或尚未返回数据，官方 claude 引擎仍绑定 cc-pro，绝不串池到 Hapi / DS / AGY
  const proxyReqPools = makePools({ ccAvailable: false, ccStatus: 'proxy_required', hapiLast: true, dsLast: true });
  assert.equal(resolveActivePoolId('Claude Opus 5.5', 'claude', proxyReqPools), 'cc-pro');
  assert.deepEqual(resolvePoolStatusTag(proxyReqPools['cc-pro']), { text: '需代理', tone: 'warn' });
  const ccVm = buildPoolCardViewModel(proxyReqPools['cc-pro']);
  assert.equal(ccVm.kvRow1.value, '需配置代理');
  assert.match(ccVm.kvRow1.title, /未配置显式代理/);

  const noCcPools = makePools({ includeCcPro: false, hapiLast: true, dsLast: true });
  assert.equal(resolveActivePoolId('Claude Opus 5.5', 'claude', noCcPools), 'cc-pro');
});

test('底栏胶囊与试管双形态视图模型格式化精确（同币种比例条 / 异币种降级条 / 余额分级）', () => {
  const pools = makePools();

  // 底栏胶囊：窗口池 vs 余额池
  assert.equal(formatTightestQuotaChip(pools.claude), '周 37%');
  assert.equal(formatTightestQuotaChip(pools.gemini), '5h 97%');
  assert.equal(formatTightestQuotaChip(pools['magpie:hapi']), 'Hapi $95.74');
  assert.equal(formatTightestQuotaChip(pools['magpie:deepseek']), 'DS ¥1514.16');
  assert.equal(
    formatTightestQuotaChip({ id: 'magpie:x', kind: 'balance', tabLabel: 'X', cost7dDisplay: '$1.20' }),
    'X 7日 $1.20'
  );
  assert.match(formatQuotaChipTitle(pools['magpie:hapi']), /^Hapi 余额 \$95\.74 · 7日实扣 \$3\.88 · 点击查看全部配额与手动刷新$/);

  // 余额分级规则（USD >=20 / >=5 / <5；CNY >=100 / >=30 / <30）
  assert.deepEqual(resolvePoolStatusTag(pools['magpie:hapi']), { text: '充裕', tone: 'ok' });
  assert.deepEqual(resolvePoolStatusTag(pools['magpie:openrouter']), { text: '适中', tone: 'warn' });
  assert.deepEqual(resolvePoolStatusTag({ kind: 'balance', currency: 'USD', balanceValue: 2.5 }), { text: '紧张', tone: 'danger' });
  assert.deepEqual(resolvePoolStatusTag(pools['magpie:deepseek']), { text: '充裕', tone: 'ok' });
  assert.deepEqual(resolvePoolStatusTag({ kind: 'balance', currency: 'CNY', balanceValue: 50 }), { text: '适中', tone: 'warn' });
  assert.deepEqual(resolvePoolStatusTag({ kind: 'balance', currency: 'CNY', balanceValue: 12 }), { text: '紧张', tone: 'danger' });
  assert.deepEqual(resolvePoolStatusTag({ kind: 'balance', available: false, balanceValue: null }), { text: '离线', tone: 'warn' });

  // Hapi 同币种 USD 余额卡：KV、比例条与来源提示完整
  const hapiVm = buildPoolCardViewModel(pools['magpie:hapi']);
  assert.equal(hapiVm.mode, 'balance');
  assert.equal(hapiVm.kvRow1.key, '余额 (Hapi)');
  assert.equal(hapiVm.kvRow1.value, '$95.74');
  assert.equal(hapiVm.kvRow2.key, '7日实扣 (Hapi)');
  assert.equal(hapiVm.kvRow2.value, '$3.88');
  assert.match(hapiVm.kvRow2.title, /上游实扣账单 · 7日 49 次调用 · 今日消耗 \$2\.45/);
  assert.equal(hapiVm.barRow1.label, '当前余额');
  assert.equal(hapiVm.barRow1.barStyle, 'ok');
  assert.equal(hapiVm.barRow2.label, '7日实扣');
  assert.equal(hapiVm.barRow2.subValue, '49 次调用');
  assert.equal(hapiVm.barRow2.barStyle, 'ratio');
  assert.equal(hapiVm.barRow2.pct, 4); // 3.88 / (95.74 + 3.88) = 3.89% -> clamped min 4% when > 0

  // DeepSeek 异币种（¥ 余额 + $ 实扣）：绝不误算比例，切换为 cross 低饱和条
  const dsVm = buildPoolCardViewModel(pools['magpie:deepseek']);
  assert.equal(dsVm.mode, 'balance');
  assert.equal(dsVm.kvRow1.value, '¥1514.16');
  assert.equal(dsVm.kvRow2.value, '$1.25');
  assert.match(dsVm.kvRow2.title, /Magpie 7日用量统计 · 7日 18 次调用/);
  assert.equal(dsVm.barRow2.barStyle, 'cross');
  assert.equal(dsVm.barRow2.pct, 28);
});
