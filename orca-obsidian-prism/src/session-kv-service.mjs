// ============================================================================
// Orca Obsidian Prism — 本机与云端会话级 KV 缓存命中率只读采集服务
// 设计边界：
//   1. 仅只读扫描本地 agy / codex / claude JSONL 日志，绝不触碰或锁住 Orca sqlite；
//   2. 按文件路径 + mtimeMs + size 增量缓存解析结果，未变化文件 0 读取；
//   3. 严格处理 AGY 坏尾行、Codex 重复/重置 token_count、Claude 流式分片合并与 sidechain 隔离；
//   4. 仅从系统/首轮头部提取所属 Orca sessionId，绝不误吸正文里被引用的其他会话 UUID；
//   5. 支持按当前活跃 providerSessionId 定向直达日志文件，避免活跃老会话被目录前 N 条截断。
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverClaudeHomes } from './claude-profiles.mjs';
import './i18n.js';
import './session-kv-matcher.js';

const matcher = globalThis.__orcaPrismSessionKv;

export const {
  computeAgyCacheHit,
  computeCodexCacheHit,
  computeClaudeCacheHit,
  configureHostAliases,
  normalizeSessionIdToken,
  normalizeHostForMatch,
  normalizePathForMatch,
  inferSourceKind,
  scoreTitleOverlap,
  resolveSessionKv,
  formatCacheHitDisplay,
  formatCacheSourceLabel,
} = matcher;

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_AGE_MS = 14 * 24 * 3600_000;
const ORCA_SESSION_RE = /orca_session_id:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
const FOREIGN_REF_RE = /(?:codex|claude|worker|subagent|peer|bot|同目录|另一位|审计官|派单)[^a-z0-9\n]{0,16}orca_session_id:/i;
const WIN_PATH_RE = /[A-Z]:\\\\[^\s"'<>|{}[\],;]{3,120}|[A-Z]:\\[^\s"'<>|{}[\],;]{3,120}/gi;

const ANCHORED_HEADER_ORCA_RE = /^\s*(?:<orca_session_id>)?orca_session_id:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:<\/orca_session_id>)?(?:\s|$)/i;
const ORCA_PREAMBLE_SESSION_RE = /(?:^|\n)\s*Your Orca session ID is:\s*orca_session_id:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\s|$)/i;

function extractMessageContentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (let i = 0; i < content.length; i += 1) {
    const blk = content[i];
    if (typeof blk === 'string') parts.push(blk);
    else if (blk && typeof blk === 'object' && typeof blk.text === 'string') parts.push(blk.text);
  }
  return parts.join('\n');
}

/**
 * 仅从明确的结构化元数据字段（session_meta / 顶层显式 orca_session_id）或首轮锚定系统归属头提取本会话 Orca sessionId，
 * 严禁对普通 USER_INPUT 正文或助手响应正文做泛正则提取，彻底杜绝外部引用的 UUID 污染本会话身份。
 */
function extractOrcaSessionIds(text) {
  const ids = new Set();
  if (!text || typeof text !== 'string') return [];
  const headLines = text.slice(0, 65536).split(/\r?\n/).slice(0, 32);
  let sawClaudeFirstUser = false;
  for (let i = 0; i < headLines.length; i += 1) {
    const line = headLines[i];
    if (!line || (!line.includes('orca_session_id') && !line.includes('orcaSessionId'))) continue;
    let obj = null;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;
    const type = String(obj.type || '').toUpperCase();
    const role = String(obj.role || obj.message?.role || '').toLowerCase();

    // 1) 结构化显式归属字段（最高可信，适用于 session_meta / 任意显式元数据字段）
    for (const direct of [obj.orca_session_id, obj.orcaSessionId, obj.payload?.orca_session_id, obj.payload?.orcaSessionId]) {
      if (typeof direct === 'string') {
        const clean = normalizeSessionIdToken(direct.replace(/^orca_session_id:/i, ''));
        if (clean && clean.length >= 12) ids.add(clean);
      }
    }
    if (ids.size >= 2) break;

    // 2) 严格排除助手/规划响应与普通对话正文
    if (type === 'PLANNER_RESPONSE' || type === 'ASSISTANT' || role === 'assistant') continue;

    // 3) session_meta 结构化头允许匹配其中的系统指令归属；普通 USER_INPUT 仅限第 0 行行首锚定；Claude 首条 user 消息允许匹配 Orca 固定前导头
    if (type === 'SESSION_META') {
      const metaText =
        typeof obj.payload?.instructions === 'string'
          ? obj.payload.instructions
          : typeof obj.payload?.prompt === 'string'
          ? obj.payload.prompt
          : '';
      const hit = ANCHORED_HEADER_ORCA_RE.exec(metaText);
      if (hit) ids.add(hit[1].toLowerCase());
    } else if (i === 0 && type === 'USER_INPUT' && typeof obj.content === 'string') {
      const hit = ANCHORED_HEADER_ORCA_RE.exec(obj.content);
      if (hit) ids.add(hit[1].toLowerCase());
    } else if (!sawClaudeFirstUser && type === 'USER' && obj.message) {
      sawClaudeFirstUser = true;
      const userHeadText = extractMessageContentText(obj.message.content).slice(0, 1200);
      const hit = ANCHORED_HEADER_ORCA_RE.exec(userHeadText) || ORCA_PREAMBLE_SESSION_RE.exec(userHeadText);
      if (hit) ids.add(hit[1].toLowerCase());
    }
    if (ids.size >= 2) break;
  }
  return [...ids];
}

function extractWorkspaceHints(text) {
  const hits = new Map();
  if (!text) return [];
  const sample = text.length > 32768 ? text.slice(0, 16384) + '\n' + text.slice(-16384) : text;
  WIN_PATH_RE.lastIndex = 0;
  let m;
  while ((m = WIN_PATH_RE.exec(sample)) !== null) {
    const raw = m[0].replace(/\\\\/g, '\\');
    if (/\\(?:\.gemini|AppData|Program Files|Windows)\\/i.test(raw)) continue;
    const norm = normalizePathForMatch(raw);
    const parts = norm.split('/');
    const rootCandidate = parts.length >= 3 ? parts.slice(0, 3).join('/') : norm;
    if (rootCandidate.length >= 5) {
      hits.set(rootCandidate, (hits.get(rootCandidate) || 0) + 1);
    }
  }
  return [...hits.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([p]) => p);
}

/**
 * 解析 Antigravity (agy) transcript.jsonl 内容（input_tokens 为未命中部分）
 * - 区分 modelSteps（有效 PLANNER_RESPONSE 模型调用步数）与 userTurns（USER_INPUT 用户轮次）
 * - 存在 USER_INPUT 边界时，按同一用户轮内全部有效模型调用 token 加权汇总最近一轮命中率（QA-KV-10）
 * - 自动忽略缺字段、损坏 JSON 或全 0 尾行，防止坏尾行覆盖最近有效轮次
 */
export function parseAgyTranscriptContent(text, convId = '', lastActiveMs = 0) {
  if (!text || typeof text !== 'string') return null;
  let modelSteps = 0;
  let userTurns = 0;
  let sumInput = 0;
  let sumCacheRead = 0;
  let lastStepInput = 0;
  let lastStepCacheRead = 0;
  let lastStepOutput = 0;
  let hasLastStep = false;
  let curTurnIn = 0;
  let curTurnCr = 0;
  let curTurnSteps = 0;
  let lastValidUserTurn = null;
  let model = '';
  let latestTs = Number(lastActiveMs) || 0;

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const isPlanner = line.includes('PLANNER_RESPONSE');
    const isUser = !isPlanner && line.includes('USER_INPUT');
    if (!isPlanner && !isUser) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj?.type === 'USER_INPUT') {
      userTurns += 1;
      curTurnIn = 0;
      curTurnCr = 0;
      curTurnSteps = 0;
      continue;
    }
    if (obj?.type !== 'PLANNER_RESPONSE') continue;

    const hasIn = obj.input_tokens !== undefined && obj.input_tokens !== null && Number.isFinite(Number(obj.input_tokens));
    const hasCr = obj.cache_read_tokens !== undefined && obj.cache_read_tokens !== null && Number.isFinite(Number(obj.cache_read_tokens));
    if (!hasIn && !hasCr) continue;

    const safeIn = hasIn && Number(obj.input_tokens) > 0 ? Number(obj.input_tokens) : 0;
    const safeCr = hasCr && Number(obj.cache_read_tokens) > 0 ? Number(obj.cache_read_tokens) : 0;
    const safeOut = Number.isFinite(Number(obj.output_tokens)) && Number(obj.output_tokens) > 0 ? Number(obj.output_tokens) : 0;
    // 忽略输入与缓存均为 0 的无效/中断尾行，避免抹除上一有效轮次
    if (safeIn + safeCr <= 0) continue;

    modelSteps += 1;
    sumInput += safeIn;
    sumCacheRead += safeCr;
    lastStepInput = safeIn;
    lastStepCacheRead = safeCr;
    lastStepOutput = safeOut;
    hasLastStep = true;

    if (userTurns > 0) {
      curTurnIn += safeIn;
      curTurnCr += safeCr;
      curTurnSteps += 1;
      lastValidUserTurn = { inp: curTurnIn, cr: curTurnCr, steps: curTurnSteps };
    }

    if (typeof obj.model === 'string' && obj.model) model = obj.model;
    if (typeof obj.created_at === 'string') {
      const ts = Date.parse(obj.created_at);
      if (Number.isFinite(ts) && ts > latestTs) latestTs = ts;
    }
  }

  if (modelSteps === 0) return null;
  const lastStepHitPct = hasLastStep ? computeAgyCacheHit(lastStepInput, lastStepCacheRead) : null;
  // 有明确 USER_INPUT 用户轮边界时按整个最近有效用户轮加权汇总；无 USER_INPUT 边界的纯步骤日志回退末次有效步骤
  const lastHitPct = lastValidUserTurn
    ? computeAgyCacheHit(lastValidUserTurn.inp, lastValidUserTurn.cr)
    : lastStepHitPct;

  return {
    id: convId ? `agy:${convId}` : 'agy:local',
    rawId: convId ? String(convId).trim().toLowerCase() : '',
    source: 'agy',
    scope: 'local',
    model,
    turns: modelSteps,
    modelSteps,
    userTurns,
    lastTurnModelSteps: lastValidUserTurn ? lastValidUserTurn.steps : 1,
    cumHitPct: computeAgyCacheHit(sumInput, sumCacheRead),
    lastHitPct,
    lastStepHitPct,
    inputTokens: sumInput,
    cacheReadTokens: sumCacheRead,
    lastContextTokens: hasLastStep ? lastStepInput + lastStepCacheRead + lastStepOutput : 0,
    lastActiveMs: latestTs,
    orcaSessionIds: extractOrcaSessionIds(text),
    worktreePaths: extractWorkspaceHints(text),
  };
}

/**
 * 解析本机 Codex rollout-*.jsonl 内容（input_tokens 已包含 cached_input_tokens）
 * - 对重复的 token_count 快照去重，防止轮次数虚增
 * - 检测 total_token_usage 跨续跑重置并安全分段累计
 * - 缺失 last_token_usage 时绝不把 total_token_usage 冒充「最近一轮」
 */
export function parseCodexRolloutContent(text, fallbackId = '', lastActiveMs = 0) {
  if (!text || typeof text !== 'string') return null;
  let sessionId = fallbackId;
  const worktreePaths = new Set();
  let model = '';
  let turns = 0;
  let latestTs = Number(lastActiveMs) || 0;

  let prevTotalIn = -1;
  let prevTotalCached = -1;
  let prevTotalOut = -1;
  let accTotalIn = 0;
  let accTotalCached = 0;
  let segTotalIn = 0;
  let segTotalCached = 0;
  let hasTotal = false;

  let lastValidUsage = null;
  let prevLastSig = '';
  let lastOnlyIn = 0;
  let lastOnlyCached = 0;

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const isMeta = line.includes('"session_meta"');
    const isTokenCount = line.includes('"token_count"');
    const isTurnCtx = !model && line.includes('"turn_context"');
    if (!isMeta && !isTokenCount && !isTurnCtx) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof obj?.timestamp === 'string') {
      const ts = Date.parse(obj.timestamp);
      if (Number.isFinite(ts) && ts > latestTs) latestTs = ts;
    }
    if (obj?.type === 'session_meta' && obj.payload) {
      if (obj.payload.session_id || obj.payload.id) sessionId = String(obj.payload.session_id || obj.payload.id);
      if (typeof obj.payload.cwd === 'string' && obj.payload.cwd) {
        worktreePaths.add(normalizePathForMatch(obj.payload.cwd));
      }
      if (Array.isArray(obj.payload.runtime_workspace_roots)) {
        for (const root of obj.payload.runtime_workspace_roots) {
          if (typeof root === 'string' && root) worktreePaths.add(normalizePathForMatch(root));
        }
      }
    } else if (obj?.type === 'turn_context' && typeof obj.payload?.model === 'string') {
      model = obj.payload.model;
    } else if (obj?.type === 'event_msg' && obj.payload?.type === 'token_count' && obj.payload.info) {
      const info = obj.payload.info;
      const tu = info.total_token_usage && typeof info.total_token_usage === 'object' ? info.total_token_usage : null;
      const lu = info.last_token_usage && typeof info.last_token_usage === 'object' ? info.last_token_usage : null;

      let totalChanged = false;
      if (tu) {
        const tIn = Math.max(0, Number(tu.input_tokens) || 0);
        const tCached = Math.max(0, Number(tu.cached_input_tokens) || 0);
        const tOut = Math.max(0, Number(tu.output_tokens) || 0);
        if (tIn > 0) {
          if (tIn !== prevTotalIn || tCached !== prevTotalCached || tOut !== prevTotalOut) {
            totalChanged = true;
            // 若 total_token_usage 发生回退重置，将前一段累计封存后再开启新段
            if (hasTotal && tIn < segTotalIn) {
              accTotalIn += segTotalIn;
              accTotalCached += segTotalCached;
            }
            segTotalIn = tIn;
            segTotalCached = tCached;
            prevTotalIn = tIn;
            prevTotalCached = tCached;
            prevTotalOut = tOut;
            hasTotal = true;
          }
        }
      }

      if (lu) {
        const lIn = Math.max(0, Number(lu.input_tokens) || 0);
        const lCached = Math.max(0, Number(lu.cached_input_tokens) || 0);
        const lOut = Math.max(0, Number(lu.output_tokens) || 0);
        const lTot = Math.max(0, Number(lu.total_tokens) || 0);
        if (lIn > 0) {
          const sig = `${lIn}:${lCached}:${lOut}:${lTot}`;
          // 当存在 total_token_usage 时仅在 total 推进或首次出现时计新轮，防止 Codex 重复吐同一快照
          const isNewStep = hasTotal ? totalChanged || turns === 0 : sig !== prevLastSig;
          if (isNewStep) {
            turns += 1;
            lastOnlyIn += lIn;
            lastOnlyCached += lCached;
          }
          prevLastSig = sig;
          lastValidUsage = { input_tokens: lIn, cached_input_tokens: lCached, output_tokens: lOut, total_tokens: lTot };
        }
      } else if (totalChanged) {
        turns += 1;
      }
    }
  }

  if (!hasTotal && !lastValidUsage) return null;
  const cumIn = hasTotal ? accTotalIn + segTotalIn : lastOnlyIn;
  const cumCached = hasTotal ? accTotalCached + segTotalCached : lastOnlyCached;
  const cumHitPct = computeCodexCacheHit(cumIn, cumCached);
  // 严格禁止把累计 total_token_usage 冒充最近一轮：仅存在有效 last_token_usage 时输出 lastHitPct
  const lastHitPct = lastValidUsage
    ? computeCodexCacheHit(lastValidUsage.input_tokens, lastValidUsage.cached_input_tokens)
    : null;
  const lastContextTokens = lastValidUsage
    ? Math.max(0, Number(lastValidUsage.total_tokens) || Number(lastValidUsage.input_tokens) || 0)
    : Math.max(0, segTotalIn);

  return {
    id: sessionId ? `codex:${sessionId}` : 'codex:local',
    rawId: sessionId ? String(sessionId).trim().toLowerCase() : '',
    source: 'codex',
    scope: 'local',
    model,
    turns: Math.max(1, turns),
    cumHitPct,
    lastHitPct,
    inputTokens: cumIn,
    cacheReadTokens: cumCached,
    lastContextTokens,
    lastActiveMs: latestTs,
    orcaSessionIds: extractOrcaSessionIds(text),
    worktreePaths: [...worktreePaths].filter(Boolean).slice(0, 3),
  };
}

export function inferClaudeContextLimit(modelRaw, explicitLimit = 0) {
  const explicit = Number(explicitLimit);
  if (Number.isFinite(explicit) && explicit >= 10_000) return Math.round(explicit);
  const m = String(modelRaw || '').trim().toLowerCase();
  if (!m) return 200_000;
  if (/\[1m\]|\b1m\b/.test(m)) return 1_000_000;
  if (/\bopus\b/.test(m)) return 1_000_000;
  return 200_000;
}

/**
 * 解析本机 Claude projects/*.jsonl 内容：
 * - 过滤 sidechain 旁支记录，按 sessionId 独立分桶（取主/最新 sessionId）
 * - 同 message.id 多片流式行做非零字段合并（绝不让尾片 0 覆盖首片缓存字段）
 * - 按真实时间戳（回退行序）选取最近一轮，分母严格包含 input + cache_read + cache_creation
 */
export function parseClaudeTranscriptContent(text, fallbackId = '', lastActiveMs = 0) {
  if (!text || typeof text !== 'string') return null;
  const sessionBuckets = new Map();
  let anonIdx = 0;

  function getBucket(sid) {
    const key = sid || fallbackId || 'local';
    let b = sessionBuckets.get(key);
    if (!b) {
      b = {
        sessionId: key,
        worktreePaths: new Set(),
        model: '',
        explicitContextWindow: 0,
        latestTs: Number(lastActiveMs) || 0,
        byMessageId: new Map(),
      };
      sessionBuckets.set(key, b);
    }
    return b;
  }

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || (!line.includes('"usage"') && !line.includes('"cwd"') && !line.includes('"cost-state"'))) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    // 排除子代理/旁支 sidechain，避免污染主会话累计与末轮
    if (obj?.isSidechain === true) continue;

    const sid = typeof obj?.sessionId === 'string' && obj.sessionId ? obj.sessionId : fallbackId || 'local';
    const b = getBucket(sid);
    if (typeof obj?.cwd === 'string' && obj.cwd) b.worktreePaths.add(normalizePathForMatch(obj.cwd));

    const ts = typeof obj?.timestamp === 'string' ? Date.parse(obj.timestamp) : 0;
    const validTs = Number.isFinite(ts) && ts > 0 ? ts : 0;
    if (validTs > b.latestTs) b.latestTs = validTs;

    if (obj?.type === 'cost-state' && obj.modelUsage && typeof obj.modelUsage === 'object') {
      for (const [mName, mInfo] of Object.entries(obj.modelUsage)) {
        if (mName && mName !== '<synthetic>' && !b.model) b.model = mName;
        const cw = Number(mInfo?.contextWindow);
        if (Number.isFinite(cw) && cw >= 10_000) b.explicitContextWindow = cw;
      }
      continue;
    }

    const usage = obj?.message?.usage;
    if (!usage || typeof usage !== 'object') continue;
    if (typeof obj.message.model === 'string' && obj.message.model && obj.message.model !== '<synthetic>') {
      b.model = obj.message.model;
    }

    const msgKey = typeof obj.message.id === 'string' && obj.message.id ? obj.message.id : `anon:${anonIdx++}`;
    const inp = Math.max(0, Number(usage.input_tokens) || 0);
    const cr = Math.max(0, Number(usage.cache_read_input_tokens) || 0);
    const cc = Math.max(0, Number(usage.cache_creation_input_tokens) || 0);
    const out = Math.max(0, Number(usage.output_tokens) || 0);
    if (inp + cr + cc <= 0 && out <= 0) continue;

    const prev = b.byMessageId.get(msgKey);
    if (prev) {
      // 字段级最大值合并，确保后续增量片省略 cache 字段时不会把首片缓存读清零
      prev.inp = Math.max(prev.inp, inp);
      prev.cr = Math.max(prev.cr, cr);
      prev.cc = Math.max(prev.cc, cc);
      prev.out = Math.max(prev.out, out);
      if (validTs > prev.ts) prev.ts = validTs;
      prev.order = i;
    } else {
      b.byMessageId.set(msgKey, { inp, cr, cc, out, ts: validTs, order: i });
    }
  }

  // 选择含有效轮次且最新活跃（其次轮次最多）的主 sessionId 桶
  let chosen = null;
  for (const b of sessionBuckets.values()) {
    if (b.byMessageId.size === 0) continue;
    if (
      !chosen ||
      b.latestTs > chosen.latestTs ||
      (b.latestTs === chosen.latestTs && b.byMessageId.size > chosen.byMessageId.size)
    ) {
      chosen = b;
    }
  }
  if (!chosen) return null;

  let sumIn = 0;
  let sumCr = 0;
  let sumCc = 0;
  let lastTurn = null;
  let validTurns = 0;

  for (const item of chosen.byMessageId.values()) {
    if (item.inp + item.cr + item.cc <= 0) continue;
    validTurns += 1;
    sumIn += item.inp;
    sumCr += item.cr;
    sumCc += item.cc;
    if (
      !lastTurn ||
      item.ts > lastTurn.ts ||
      (item.ts === lastTurn.ts && item.order > lastTurn.order)
    ) {
      lastTurn = item;
    }
  }
  if (validTurns === 0) return null;

  const finalId = chosen.sessionId === 'local' ? '' : chosen.sessionId;
  return {
    id: finalId ? `claude:${finalId}` : 'claude:local',
    rawId: finalId ? String(finalId).trim().toLowerCase() : '',
    source: 'claude',
    scope: 'local',
    model: chosen.model,
    turns: validTurns,
    cumHitPct: computeClaudeCacheHit(sumIn, sumCr, sumCc),
    lastHitPct: lastTurn ? computeClaudeCacheHit(lastTurn.inp, lastTurn.cr, lastTurn.cc) : null,
    inputTokens: sumIn,
    cacheReadTokens: sumCr,
    cacheCreationTokens: sumCc,
    lastContextTokens: lastTurn ? lastTurn.inp + lastTurn.cr + lastTurn.cc + lastTurn.out : 0,
    contextLimit: inferClaudeContextLimit(chosen.model, chosen.explicitContextWindow),
    lastActiveMs: chosen.latestTs,
    orcaSessionIds: extractOrcaSessionIds(text),
    worktreePaths: [...chosen.worktreePaths].filter(Boolean).slice(0, 3),
  };
}

/**
 * 规范化云端遥测 API 的 sessions[] 数组：
 * - 解除 36 条盲截断（放宽至 200 条），保留 raw_id / cache_hit_pct / last_turn_cache_hit_pct
 * - 按 provider 区分回退公式，兼容旧版无 last_turn_* 字段的快照
 */
function parseOptionalPct(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
}

function stripSourcePrefix(rawId) {
  const s = String(rawId || '').trim();
  if (!s) return '';
  const idx = s.indexOf(':');
  if (idx > 0 && /^(?:agy|antigravity|codex|claude)$/i.test(s.slice(0, idx))) {
    return s.slice(idx + 1).trim();
  }
  return s;
}

function computeCloudFallbackHit(source, inp, cr, cc, totalTokens = 0, outputTokens = 0) {
  if (source === 'claude' || cc > 0) {
    return computeClaudeCacheHit(inp, cr, cc);
  }
  // Codex 原始口径中 input_tokens 已包含 cached_input_tokens，仅当 totalTokens 明确证实为未命中拆分口径时才加分母，严禁双算分母
  if (source === 'codex' && inp > 0) {
    if (totalTokens > 0 && cr > 0) {
      const diffInclusive = Math.abs(inp + outputTokens - totalTokens);
      const diffExclusive = Math.abs(inp + cr + outputTokens - totalTokens);
      return diffExclusive < diffInclusive ? computeAgyCacheHit(inp, cr) : computeCodexCacheHit(inp, cr);
    }
    return computeCodexCacheHit(inp, cr);
  }
  return computeAgyCacheHit(inp, cr);
}

function normalizeCloudSource(rawSource, rawProvider, idStr) {
  const src = String(rawSource || '').trim().toLowerCase();
  const prov = String(rawProvider || '').trim().toLowerCase();
  const cand = src || prov;
  if (cand === 'claude' || cand === 'claude-code' || cand === 'cc-pro' || /^claude:/i.test(idStr)) return 'claude';
  if (cand === 'antigravity' || cand === 'agy') return 'agy';
  if (cand === 'codex' || cand === 'openai') return 'codex';
  return cand;
}

function collectCloudOrcaIds(item) {
  const out = new Set();
  const candidates = [
    ...(Array.isArray(item.orca_session_ids) ? item.orca_session_ids : []),
    ...(Array.isArray(item.orcaSessionIds) ? item.orcaSessionIds : []),
    item.orca_session_id,
    item.orcaSessionId,
    item.session_id,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const clean = normalizeSessionIdToken(raw.replace(/^orca_session_id:/i, ''));
    if (clean && clean.length >= 12) out.add(clean);
  }
  return [...out];
}

function collectCloudWorktreePaths(item) {
  const out = new Set();
  const candidates = [
    ...(Array.isArray(item.worktree_paths) ? item.worktree_paths : []),
    ...(Array.isArray(item.worktreePaths) ? item.worktreePaths : []),
    item.worktree_path,
    item.worktreePath,
    item.cwd,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const norm = normalizePathForMatch(raw);
    if (norm) out.add(norm);
  }
  return [...out].slice(0, 4);
}

export function normalizeCloudSessions(rawSessions) {
  if (!Array.isArray(rawSessions)) return [];
  const out = [];
  for (const item of rawSessions.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const idStr = String(item.id || '').slice(0, 120);
    const source = normalizeCloudSource(item.source, item.provider, idStr);
    const rawInp = item.input ?? item.inputTokens;
    const rawCr = item.cache_read ?? item.cacheReadTokens;
    const rawCc = item.cache_creation ?? item.cacheCreationTokens;
    const hasInp = rawInp !== undefined && rawInp !== null && Number.isFinite(Number(rawInp));
    const hasCr = rawCr !== undefined && rawCr !== null && Number.isFinite(Number(rawCr));
    const hasCc = rawCc !== undefined && rawCc !== null && Number.isFinite(Number(rawCc));
    const turns = Math.max(0, Number(item.turns) || 0);
    const inp = Math.max(0, Number(rawInp) || 0);
    const cr = Math.max(0, Number(rawCr) || 0);
    const cc = Math.max(0, Number(rawCc) || 0);
    const tot = Math.max(0, Number(item.total_tokens) || 0);
    const outTok = Math.max(0, Number(item.output) || 0);

    const explicitCumPct = parseOptionalPct(item.cache_hit_pct);
    const cumHitPct = explicitCumPct ?? computeCloudFallbackHit(source, inp, cr, cc, tot, outTok);
    if (turns <= 0 || cumHitPct === null) continue;

    const explicitLastPct = parseOptionalPct(item.last_turn_cache_hit_pct);
    let lastHitPct = explicitLastPct;
    if (lastHitPct === null) {
      const hasLastFields =
        (item.last_turn_input !== undefined && item.last_turn_input !== null) ||
        (item.last_turn_cache_read !== undefined && item.last_turn_cache_read !== null) ||
        (item.last_turn_cache_creation !== undefined && item.last_turn_cache_creation !== null);
      if (hasLastFields) {
        const lIn = Math.max(0, Number(item.last_turn_input) || 0);
        const lCr = Math.max(0, Number(item.last_turn_cache_read) || 0);
        const lCc = Math.max(0, Number(item.last_turn_cache_creation) || 0);
        const lOut = Math.max(0, Number(item.last_turn_output) || 0);
        const lTot = Math.max(0, Number(item.last_turn_total_tokens) || 0);
        if (lIn + lCr + lCc > 0) {
          lastHitPct = computeCloudFallbackHit(source, lIn, lCr, lCc, lTot, lOut);
        }
      }
    }

    const rawIdStr = String(item.raw_id || item.rawId || stripSourcePrefix(idStr) || '').trim().toLowerCase().slice(0, 120);
    const ts = typeof item.last_active === 'string' ? Date.parse(item.last_active) : 0;
    const contextLimit = Math.max(0, Number(item.context_limit ?? item.contextLimit ?? item.window_tokens ?? item.windowTokens) || 0);
    const row = {
      id: idStr,
      rawId: rawIdStr,
      source,
      provider: String(item.provider || source || '').toLowerCase().slice(0, 32),
      scope: 'cloud',
      host: String(item.host || '云端').slice(0, 32),
      bot: String(item.bot || '').slice(0, 48),
      title: String(item.title || '').slice(0, 80),
      model: String(item.model || '').slice(0, 64),
      turns,
      cumHitPct,
      lastHitPct,
      lastContextTokens: Math.max(0, Number(item.last_context) || 0),
      lastActiveMs: Number.isFinite(ts) ? ts : 0,
    };
    if (hasInp) row.inputTokens = inp;
    if (hasCr) row.cacheReadTokens = cr;
    if (hasCc) row.cacheCreationTokens = cc;
    if (contextLimit > 0) row.contextLimit = contextLimit;
    const orcaSessionIds = collectCloudOrcaIds(item);
    if (orcaSessionIds.length) row.orcaSessionIds = orcaSessionIds;
    const worktreePaths = collectCloudWorktreePaths(item);
    if (worktreePaths.length) row.worktreePaths = worktreePaths;
    out.push(row);
  }
  return out;
}

function listRecentFiles(rootDir, { matchFile, skipDir = null, maxDepth = 4, limit = 32, nowMs = Date.now(), pinnedIds = null } = {}) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const found = [];
  const pinnedSet = pinnedIds && pinnedIds.size > 0 ? pinnedIds : null;
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (typeof skipDir === 'function' && skipDir(ent.name, full)) continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && matchFile(ent.name, full)) {
        try {
          const st = fs.statSync(full);
          if (st.size <= 0 || st.size > MAX_FILE_BYTES) continue;
          const baseLower = ent.name.replace(/\.jsonl$/i, '').toLowerCase();
          const isPinned = Boolean(pinnedSet && pinnedSet.has(baseLower));
          if (!isPinned && nowMs - st.mtimeMs > MAX_AGE_MS) continue;
          found.push({ file: full, mtimeMs: st.mtimeMs, size: st.size, name: ent.name, pinned: isPinned });
        } catch {}
      }
    }
  }
  walk(rootDir, 0);
  found.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.mtimeMs - a.mtimeMs));
  return found.slice(0, limit);
}

/**
 * 创建带 mtime+size 增量缓存的本机会话 KV 目录扫描器（支持按硬 ID 定向定位 + Orca 托管 claude-profiles 多账号扫描）
 */
export function createLocalSessionKvScanner({
  homeDir = os.homedir(),
  agyBrainDir = path.join(homeDir, '.gemini', 'antigravity-cli', 'brain'),
  codexSessionsDir = path.join(homeDir, '.codex', 'sessions'),
  claudeProjectsDir = undefined,
  claudeProjectsDirs = null,
  discoverClaudeHomesFn = discoverClaudeHomes,
} = {}) {
  const fileCache = new Map();

  function resolveClaudeProjectDirs() {
    if (Array.isArray(claudeProjectsDirs)) {
      return claudeProjectsDirs.filter(Boolean);
    }
    if (typeof claudeProjectsDir === 'string') {
      return claudeProjectsDir ? [claudeProjectsDir] : [];
    }
    try {
      const homes = discoverClaudeHomesFn({ homeDir });
      return homes.map((h) => h.projectsDir).filter(Boolean);
    } catch {
      return [path.join(homeDir, '.claude', 'projects')];
    }
  }

  function parseCached(entry, parser) {
    const prev = fileCache.get(entry.file);
    if (prev && prev.mtimeMs === entry.mtimeMs && prev.size === entry.size) {
      return prev.record;
    }
    let record = null;
    try {
      const text = fs.readFileSync(entry.file, 'utf8');
      record = parser(text, entry);
    } catch {
      record = null;
    }
    fileCache.set(entry.file, { mtimeMs: entry.mtimeMs, size: entry.size, record });
    return record;
  }

  function scanLocalSessions(nowMs = Date.now(), { targetProviderIds = [] } = {}) {
    const records = [];
    const seenFiles = new Set();
    const pinnedSet = new Set();
    if (Array.isArray(targetProviderIds)) {
      for (const rawTarget of targetProviderIds) {
        const tid = normalizeSessionIdToken(String(rawTarget || ''));
        if (tid && !/[/\\.]/.test(tid)) pinnedSet.add(tid.toLowerCase());
      }
    }

    // 1. 本机 Antigravity (agy) 会话：直接定位 brain/<convId>/.system_generated/logs/transcript.jsonl
    if (agyBrainDir && fs.existsSync(agyBrainDir)) {
      const agyCandidates = [];
      const agySeenDirs = new Set();

      // 若调用方给出了明确活跃 providerSessionId，优先直达检查（突破时间窗与前 N 条截断）
      for (const tid of pinnedSet) {
        const directFile = path.join(agyBrainDir, tid, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          const st = fs.statSync(directFile);
          if (st.size > 0 && st.size <= MAX_FILE_BYTES) {
            agySeenDirs.add(tid.toLowerCase());
            agyCandidates.push({ file: directFile, mtimeMs: st.mtimeMs, size: st.size, convId: tid, pinned: true });
          }
        } catch {}
      }

      try {
        for (const ent of fs.readdirSync(agyBrainDir, { withFileTypes: true })) {
          if (!ent.isDirectory() || agySeenDirs.has(ent.name.toLowerCase())) continue;
          const tlog = path.join(agyBrainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
          try {
            const st = fs.statSync(tlog);
            if (st.size <= 0 || st.size > MAX_FILE_BYTES) continue;
            if (nowMs - st.mtimeMs > MAX_AGE_MS) continue;
            agyCandidates.push({ file: tlog, mtimeMs: st.mtimeMs, size: st.size, convId: ent.name, pinned: false });
          } catch {}
        }
      } catch {}
      agyCandidates.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.mtimeMs - a.mtimeMs));
      for (const entry of agyCandidates.slice(0, 40)) {
        seenFiles.add(entry.file);
        const rec = parseCached(entry, (text, e) => parseAgyTranscriptContent(text, e.convId, e.mtimeMs));
        if (rec) records.push(rec);
      }
    }

    // 2. 本机 Codex 会话
    const codexFiles = listRecentFiles(codexSessionsDir, {
      matchFile: (name) => name.endsWith('.jsonl'),
      maxDepth: 4,
      limit: 32,
      nowMs,
      pinnedIds: pinnedSet,
    });
    for (const entry of codexFiles) {
      seenFiles.add(entry.file);
      const fallbackId = entry.name.replace(/\.jsonl$/i, '');
      const rec = parseCached(entry, (text, e) => parseCodexRolloutContent(text, fallbackId, e.mtimeMs));
      if (rec) records.push(rec);
    }

    // 3. 本机 Claude 会话（覆盖 Orca 托管 claude-profiles/*/home/projects 与默认 ~/.claude/projects）
    const claudeFiles = [];
    for (const projDir of resolveClaudeProjectDirs()) {
      const files = listRecentFiles(projDir, {
        matchFile: (name) => name.endsWith('.jsonl'),
        skipDir: (dirName) => dirName === 'subagents',
        maxDepth: 3,
        limit: 48,
        nowMs,
        pinnedIds: pinnedSet,
      });
      for (const entry of files) {
        if (seenFiles.has(entry.file)) continue;
        seenFiles.add(entry.file);
        claudeFiles.push(entry);
      }
    }
    claudeFiles.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.mtimeMs - a.mtimeMs));
    for (const entry of claudeFiles.slice(0, 48)) {
      const fallbackId = entry.name.replace(/\.jsonl$/i, '');
      const rec = parseCached(entry, (text, e) => parseClaudeTranscriptContent(text, fallbackId, e.mtimeMs));
      if (rec) records.push(rec);
    }

    if (fileCache.size > 192) {
      for (const key of fileCache.keys()) {
        if (!seenFiles.has(key)) fileCache.delete(key);
      }
    }

    records.sort((a, b) => (b.lastActiveMs || 0) - (a.lastActiveMs || 0));
    return records.slice(0, 96);
  }

  return { scanLocalSessions };
}
