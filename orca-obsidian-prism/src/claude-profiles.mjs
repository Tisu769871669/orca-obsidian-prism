// ============================================================================
// Orca Obsidian Prism — Orca 托管 Claude Pro 目录、凭证与显式代理发现模块（纯只读）
// 安全边界：
//   1. 优先读取 %APPDATA%\Orca\claude-profiles\selected-host 指向的托管账号；
//   2. 其次按最近修改时间（mtime 降序）扫描其余托管账号，最后回落默认 ~/.claude/；
//   3. 绝不在日志、返回值摘要或错误文本中打印/回传任何 OAuth Token 或代理凭据；
//   4. 严格 Fail-Closed：仅读取显式代理配置（user-config.state.json / local.config.json /
//      托管账号 settings.json env / 环境变量），无显式代理时返回 null，严禁直连回落。
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 解析 Orca 托管 claude-profiles 根目录
 */
export function resolveOrcaClaudeProfilesDirs({
  platform = process.platform,
  homeDir = os.homedir(),
  appData = process.env.APPDATA || '',
  xdgConfigHome = process.env.XDG_CONFIG_HOME || '',
} = {}) {
  const dirs = [];
  if (platform === 'win32') {
    const baseAppData = appData || path.join(homeDir, 'AppData', 'Roaming');
    dirs.push(path.join(baseAppData, 'Orca', 'claude-profiles'));
  } else if (platform === 'darwin') {
    dirs.push(path.join(homeDir, 'Library', 'Application Support', 'Orca', 'claude-profiles'));
    const cfgBase = xdgConfigHome || path.join(homeDir, '.config');
    dirs.push(path.join(cfgBase, 'orca', 'claude-profiles'));
  } else {
    const cfgBase = xdgConfigHome || path.join(homeDir, '.config');
    dirs.push(path.join(cfgBase, 'orca', 'claude-profiles'));
  }
  return dirs;
}

function safeStatMtimeMs(targetPath) {
  try {
    return fs.statSync(targetPath).mtimeMs || 0;
  } catch {
    return 0;
  }
}

function isExistingDir(dirPath) {
  try {
    return Boolean(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function normalizeDirKey(dirPath, platform = process.platform) {
  const resolved = path.resolve(dirPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function computeHomeFreshnessMs(homePath) {
  return Math.max(
    safeStatMtimeMs(homePath),
    safeStatMtimeMs(path.join(homePath, '.credentials.json')),
    safeStatMtimeMs(path.join(homePath, 'settings.json')),
    safeStatMtimeMs(path.join(homePath, 'projects'))
  );
}

function hasClaudeProfileArtifacts(homePath) {
  return (
    fs.existsSync(path.join(homePath, '.credentials.json')) ||
    isExistingDir(path.join(homePath, 'projects')) ||
    fs.existsSync(path.join(homePath, 'settings.json'))
  );
}

/**
 * 仅只读提取 Claude 账号的非敏感展示标识（如邮箱与托管账号 ID），绝不读取任何凭据字段
 */
export function readClaudeProfileMeta(homePath, { isDefault = false } = {}) {
  if (!homePath) return { email: null, accountId: null };
  const resolved = path.resolve(homePath);
  const claudeJsonCandidates = [path.join(resolved, '.claude.json')];
  if (isDefault) {
    claudeJsonCandidates.push(path.join(path.dirname(resolved), '.claude.json'));
  }

  let email = null;
  for (const cand of claudeJsonCandidates) {
    const obj = readJsonSafe(cand);
    const rawEmail = obj?.oauthAccount?.emailAddress ?? obj?.oauthAccount?.email;
    if (typeof rawEmail === 'string' && rawEmail.trim()) {
      email = rawEmail.trim();
      break;
    }
  }

  let accountId = null;
  if (!isDefault) {
    const profileJsonCandidates = [
      path.join(path.dirname(resolved), 'profile.json'),
      path.join(resolved, 'profile.json'),
    ];
    for (const cand of profileJsonCandidates) {
      const obj = readJsonSafe(cand);
      if (typeof obj?.accountId === 'string' && obj.accountId.trim()) {
        accountId = obj.accountId.trim();
        break;
      }
    }
  }

  return { email, accountId };
}

/**
 * 解析 selected-host 文件指向的托管账号 home 目录
 */
function resolveSelectedHostHome(profilesRoot) {
  const markerPath = path.join(profilesRoot, 'selected-host');
  let raw = '';
  try {
    raw = fs.readFileSync(markerPath, 'utf8').trim();
  } catch {
    return null;
  }
  if (!raw) return null;

  const candidates = [];
  if (path.isAbsolute(raw)) {
    candidates.push(raw);
    candidates.push(path.join(raw, 'home'));
  } else {
    candidates.push(path.join(profilesRoot, raw, 'home'));
    candidates.push(path.join(profilesRoot, raw));
  }

  for (const cand of candidates) {
    if (!isExistingDir(cand)) continue;
    if (path.basename(cand).toLowerCase() === 'home' || hasClaudeProfileArtifacts(cand)) {
      const parentName = path.basename(path.dirname(cand));
      const selfName = path.basename(cand);
      const profileId = selfName.toLowerCase() === 'home' ? parentName : selfName;
      return { homeDir: path.resolve(cand), profileId };
    }
  }
  return null;
}

/**
 * 发现全部本机 Claude home 目录（优先级：selected-host > 其余托管账号按 mtime 降序 > 默认 ~/.claude）
 */
export function discoverClaudeHomes({
  platform = process.platform,
  homeDir = os.homedir(),
  appData = process.env.APPDATA || '',
  xdgConfigHome = process.env.XDG_CONFIG_HOME || '',
  profilesRoots = null,
  defaultClaudeDir = path.join(homeDir, '.claude'),
} = {}) {
  const roots = Array.isArray(profilesRoots)
    ? profilesRoots
    : resolveOrcaClaudeProfilesDirs({ platform, homeDir, appData, xdgConfigHome });

  const results = [];
  const seen = new Set();

  const pushHome = (dirPath, { profileId = '', sourceType = 'managed', mtimeMs = 0 } = {}) => {
    if (!isExistingDir(dirPath)) return;
    const resolved = path.resolve(dirPath);
    const key = normalizeDirKey(resolved, platform);
    if (seen.has(key)) return;
    seen.add(key);

    const projectsDir = path.join(resolved, 'projects');
    const credentialsPath = path.join(resolved, '.credentials.json');
    const settingsPath = path.join(resolved, 'settings.json');
    const meta = readClaudeProfileMeta(resolved, { isDefault: sourceType === 'default' });
    results.push({
      homeDir: resolved,
      profileId: meta.accountId || profileId || path.basename(resolved),
      sourceType,
      selected: sourceType === 'managed-selected',
      accountEmail: meta.email,
      mtimeMs: mtimeMs || computeHomeFreshnessMs(resolved),
      projectsDir: isExistingDir(projectsDir) ? projectsDir : '',
      credentialsPath: fs.existsSync(credentialsPath) ? credentialsPath : '',
      settingsPath: fs.existsSync(settingsPath) ? settingsPath : '',
    });
  };

  // 1. 优先置顶 selected-host 指向的托管账号
  for (const root of roots) {
    if (!isExistingDir(root)) continue;
    const selected = resolveSelectedHostHome(root);
    if (selected) {
      pushHome(selected.homeDir, {
        profileId: selected.profileId,
        sourceType: 'managed-selected',
      });
    }
  }

  // 2. 扫描其余托管账号并按最近修改时间降序排列
  const managedCandidates = [];
  for (const root of roots) {
    if (!isExistingDir(root)) continue;
    let ents = [];
    try {
      ents = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of ents) {
      if (!ent.isDirectory()) continue;
      const profileDir = path.join(root, ent.name);
      const subHome = path.join(profileDir, 'home');
      const homeCand = isExistingDir(subHome)
        ? subHome
        : hasClaudeProfileArtifacts(profileDir)
        ? profileDir
        : '';
      if (!homeCand) continue;
      managedCandidates.push({
        homeDir: homeCand,
        profileId: ent.name,
        mtimeMs: computeHomeFreshnessMs(homeCand),
      });
    }
  }
  managedCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const cand of managedCandidates) {
    pushHome(cand.homeDir, {
      profileId: cand.profileId,
      sourceType: 'managed',
      mtimeMs: cand.mtimeMs,
    });
  }

  // 3. 最后回落默认 ~/.claude/
  if (defaultClaudeDir && isExistingDir(defaultClaudeDir)) {
    pushHome(defaultClaudeDir, {
      profileId: 'default',
      sourceType: 'default',
    });
  }

  return results;
}

/**
 * 只读解析 Claude OAuth 凭证文件（绝不记录或返回可泄露的原文结构）
 */
export function readClaudeCredentials(credentialsPath, nowMs = Date.now()) {
  if (!credentialsPath) return null;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const oauth = raw.claudeAiOauth && typeof raw.claudeAiOauth === 'object' ? raw.claudeAiOauth : raw;
  const accessToken = typeof oauth.accessToken === 'string' ? oauth.accessToken.trim() : '';
  if (!accessToken) return null;
  const expiresAt = Number(oauth.expiresAt);
  const expired = Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= nowMs;
  const subscriptionType = typeof oauth.subscriptionType === 'string' ? oauth.subscriptionType.trim() : '';
  const rateLimitTier = typeof oauth.rateLimitTier === 'string' ? oauth.rateLimitTier.trim() : '';
  return {
    accessToken,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
    expired,
    subscriptionType: subscriptionType || null,
    rateLimitTier: rateLimitTier || null,
  };
}

/**
 * 解析显式代理 URL（支持 http:// / https:// / socks5h:// / socks5://）
 */
export function parseExplicitProxyUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  // 兼容 Windows 多协议串如 "http=127.0.0.1:7890;https=127.0.0.1:7890"
  if (candidate.includes('=') && !/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    const entries = new Map();
    for (const part of candidate.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const scheme = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (val) entries.set(scheme, val);
    }
    candidate = entries.get('https') || entries.get('socks5h') || entries.get('socks5') || entries.get('http') || '';
    if (!candidate) return null;
  }

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = 'http://' + candidate;
  }
  try {
    const parsed = new URL(candidate);
    const proto = parsed.protocol.toLowerCase();
    if (!['http:', 'https:', 'socks5h:', 'socks5:'].includes(proto)) return null;
    if (!parsed.hostname) return null;
    const defaultPort = proto === 'https:' ? 443 : proto === 'http:' ? 80 : 1080;
    const port = parsed.port ? Number(parsed.port) : defaultPort;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    const kind = proto === 'socks5h:' || proto === 'socks5:' ? 'socks5h' : proto === 'https:' ? 'https' : 'http';
    return {
      kind,
      protocol: proto,
      host: parsed.hostname,
      port,
      username: parsed.username ? decodeURIComponent(parsed.username) : '',
      password: parsed.password ? decodeURIComponent(parsed.password) : '',
      // 脱敏后的展示用摘要（绝不包含用户名密码）
      safeLabel: `${proto}//${parsed.hostname}:${port}`,
    };
  } catch {
    return null;
  }
}

function readJsonSafe(filePath) {
  if (!filePath) return null;
  try {
    const obj = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

/**
 * 解析用于 CC Pro OAuth 查额的显式代理（严禁读取系统注册表或做无代理直连回落）
 * 优先级：
 *   1. user-config.state.json -> ccProProxyUrl
 *   2. local.config.json -> ccProProxyUrl
 *   3. 环境变量 ORCA_PRISM_CC_PRO_PROXY
 *   4. 托管账号 settings.json -> env.HTTPS_PROXY / https_proxy / HTTP_PROXY / http_proxy / ALL_PROXY
 *   5. 进程环境变量 HTTPS_PROXY / https_proxy / HTTP_PROXY / http_proxy
 */
export function resolveExplicitCcProProxy({
  userConfigPath = '',
  localConfigPath = '',
  claudeHomes = [],
  env = process.env,
} = {}) {
  const candidates = [];

  const userCfg = readJsonSafe(userConfigPath);
  if (userCfg && typeof userCfg.ccProProxyUrl === 'string' && userCfg.ccProProxyUrl.trim()) {
    candidates.push({ raw: userCfg.ccProProxyUrl, source: 'user-config' });
  }

  const localCfg = readJsonSafe(localConfigPath);
  if (localCfg && typeof localCfg.ccProProxyUrl === 'string' && localCfg.ccProProxyUrl.trim()) {
    candidates.push({ raw: localCfg.ccProProxyUrl, source: 'local-config' });
  }

  if (env?.ORCA_PRISM_CC_PRO_PROXY) {
    candidates.push({ raw: env.ORCA_PRISM_CC_PRO_PROXY, source: 'env:ORCA_PRISM_CC_PRO_PROXY' });
  }

  for (const home of Array.isArray(claudeHomes) ? claudeHomes : []) {
    const settingsObj = readJsonSafe(home?.settingsPath);
    const sEnv = settingsObj?.env && typeof settingsObj.env === 'object' ? settingsObj.env : null;
    if (!sEnv) continue;
    for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
      if (typeof sEnv[k] === 'string' && sEnv[k].trim()) {
        candidates.push({ raw: sEnv[k], source: `claude-settings:${home.profileId || 'profile'}` });
      }
    }
  }

  for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']) {
    if (typeof env?.[k] === 'string' && env[k].trim()) {
      candidates.push({ raw: env[k], source: `env:${k}` });
    }
  }

  for (const item of candidates) {
    const parsed = parseExplicitProxyUrl(item.raw);
    if (parsed) {
      return { ...parsed, source: item.source };
    }
  }
  return null;
}
