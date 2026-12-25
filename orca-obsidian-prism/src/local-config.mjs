// 本地可选私有配置文件与环境变量读取模块（严禁将私有地址或主机名硬编码入开源源码）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
export const LOCAL_CONFIG_PATH = path.join(ROOT_DIR, 'local.config.json');
export const DEFAULT_CLOUD_LABEL = '云端遥测';

/**
 * 规范化别名数组（支持数组或逗号分隔字符串）
 */
function parseAliasList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * 规范化可选 HTTP/HTTPS 地址，非法或空白一律返回空字符串
 */
function normalizeOptionalUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return /^https?:$/i.test(parsed.protocol) ? parsed.toString().replace(/\/$/, '') : '';
  } catch {
    return '';
  }
}

/**
 * 读取本地可选配置（优先级：环境变量 > local.config.json > 开源安全默认值）
 */
export function readLocalConfig({
  configPath = LOCAL_CONFIG_PATH,
  env = process.env,
} = {}) {
  let fileCfg = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      fileCfg = parsed;
    }
  } catch {
    fileCfg = {};
  }

  const telemetryEndpoint = normalizeOptionalUrl(
    env?.ORCA_PRISM_TELEMETRY_URL ?? fileCfg.telemetryEndpoint ?? ''
  );
  const cloudHealthUrl = normalizeOptionalUrl(
    env?.ORCA_PRISM_CLOUD_HEALTH_URL ?? fileCfg.cloudHealthUrl ?? ''
  );
  const cloudLabel = String(
    env?.ORCA_PRISM_CLOUD_LABEL ?? fileCfg.cloudLabel ?? DEFAULT_CLOUD_LABEL
  ).trim() || DEFAULT_CLOUD_LABEL;

  const cloudHostAliases = parseAliasList(
    env?.ORCA_PRISM_CLOUD_HOSTS !== undefined ? env.ORCA_PRISM_CLOUD_HOSTS : fileCfg.cloudHostAliases
  );
  const localHostAliases = parseAliasList(
    env?.ORCA_PRISM_LOCAL_HOSTS !== undefined ? env.ORCA_PRISM_LOCAL_HOSTS : fileCfg.localHostAliases
  );

  return {
    telemetryEndpoint,
    cloudHealthUrl,
    cloudLabel,
    cloudHostAliases,
    localHostAliases,
  };
}
