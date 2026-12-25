// 纯原生 Node.js Orca CDP（Chrome DevTools Protocol）传输层（零外部依赖）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CDP_UNAVAILABLE = '当前 Orca 实例未开启本地调试端口，请通过已修补的快捷方式重启 Orca';

export function summarizeCdpError(message) {
  if (typeof message !== 'string') return '';
  const headline = message.trim().split(/\r?\n/, 1)[0];
  return headline
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\b(?:authorization|cookie|set-cookie)["']?\s*[:=].*$/i, '[认证信息已隐藏]')
    .replace(/\b(token|(?:access|refresh|id|oauth)[ _-]?token|api[ _-]?key|password|passwd|secret)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1=[已隐藏]')
    .replace(/\b(?:Basic|Bearer)\s+[A-Za-z0-9._~+\/=-]+/gi, '[认证信息已隐藏]')
    .replace(/\b(?:ya29\.|ghp_|sk-)[A-Za-z0-9._-]+|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[凭据已隐藏]')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '[链接已隐藏]')
    .replace(/[\w.%+-]+(?:@|%40)[\w.-]+\.[a-z]{2,}/gi, '[邮箱已隐藏]')
    .slice(0, 200);
}

/**
 * 解析 Orca 用户数据目录下的 DevToolsActivePort 文件路径
 */
export function resolveOrcaDevToolsPortFile() {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'orca', 'DevToolsActivePort');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'orca', 'DevToolsActivePort');
  }
  const cfg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(cfg, 'orca', 'DevToolsActivePort');
}

/**
 * 读取当前 Orca 正在监听的 CDP 端口号
 */
export function readOrcaCdpPort() {
  const portFile = resolveOrcaDevToolsPortFile();
  if (!fs.existsSync(portFile)) return null;
  try {
    const raw = fs.readFileSync(portFile, 'utf8').trim();
    const firstLine = raw.split(/\r?\n/)[0]?.trim();
    const port = Number(firstLine);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

/**
 * 判断 CDP target 是否为 Orca 主渲染窗口（严格排除 devtools、插件 iframe、空白页等）
 */
export function isEligibleOrcaPage(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  let url;
  try { url = new URL(target.url); } catch { return false; }
  if (url.username || url.password) return false;
  // desktopRendererHtmlPath 与 app-window-factory 的三种入口，查询参数与片段不参与匹配。
  if (url.protocol === 'file:') {
    return !url.host && /\/out\/renderer\/(index|space|popout)\.html$/.test(url.pathname);
  }
  return ['http:', 'https:'].includes(url.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && /^\/(?:(index|space|popout)\.html)?$/.test(url.pathname);
}

// 安装版的页面都在 app.asar 里，只有 Orca 自己打得开，网址就足够确认；不能让整个外观押在一个接口名上。
export const isPackagedOrcaEntry = (entry) => /^file:\/\/\/.*\/app\.asar\/out\/renderer\/(index|space|popout)\.html$/.test(entry);

// 列表和执行之间可能换页。每一次注入、推送、拆除都在同一条脚本内核对当前文档。
// 开发版根路径很常见，额外确认桌面预加载接口，避免普通本机网页收到数据。
export function guardRendererScript(target, script) {
  if (!isEligibleOrcaPage(target)) throw new Error('非 Orca 渲染入口');
  // 比较完整的规范化入口，避免只看 host 时遗漏导航后新增的 URL 用户信息。
  const entry = new URL(target.url).href.split(/[?#]/, 1)[0];
  const check = 'location.href.split(/[?#]/, 1)[0] === ' + JSON.stringify(entry)
    + (isPackagedOrcaEntry(entry) ? '' : ' && typeof window.api?.runtime?.subscribe === "function"');
  // 重载期间预加载接口可能尚未就绪。仍然阻止脚本执行，让守护进程短暂退避重试。
  return 'if (!(' + check + ')) throw new Error(typeof document !== "undefined" && document.readyState === "loading"'
    + ' ? "PRISM_RENDERER_LOADING" : "PRISM_RENDERER_CHANGED");\n' + script;
}

export function createRejectionReporter(log) {
  const seen = new Set();
  return (target) => {
    if (target?.type !== 'page') return;
    let url;
    try { url = new URL(target.url); } catch { return; }
    const file = url.pathname.split('/').pop();
    if (!/\borca\b/i.test(target.title || '') && !/\/renderer\/|\/(index|space|popout)\.html$/i.test(url.pathname)) return;
    // 非文件型协议可能把整个页面或参数放在 pathname 中。
    const name = /^[a-z0-9._-]{1,64}\.html$/i.test(file) ? file : '(无入口文件)';
    const key = [target.id || target.targetId, url.protocol, name].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    if (seen.size > 128) seen.delete(seen.values().next().value);
    log('[warn] 跳过非 Orca 渲染页 ' + url.protocol + ' ' + name
      + (isEligibleOrcaPage({ webSocketDebuggerUrl: 'ws', ...target }) ? '（已离开该页，或页面没有 window.api.runtime.subscribe）' : ''));
  };
}

/**
 * 拉取 Orca 当前所有可注入的渲染窗口列表
 */
export async function listOrcaPages(port, onRejected) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2000),
  }).catch((err) => {
    if (err.cause?.code === 'ECONNREFUSED') throw new Error(CDP_UNAVAILABLE, { cause: err });
    throw err;
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const targets = await res.json();
  if (!Array.isArray(targets)) throw new Error('Orca 本地调试端口未返回 CDP 页面列表');
  return targets.filter((target) => {
    if (isEligibleOrcaPage(target)) return true;
    onRejected?.(target);
    return false;
  });
}

/**
 * 读取浏览器级调试端点（用于订阅窗口新建 / 重载 / 关闭事件）
 */
export async function readBrowserEndpoint(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const url = (await res.json())?.webSocketDebuggerUrl;
  if (typeof url !== 'string' || !/^ws:\/\/(?:127\.0\.0\.1|localhost):/.test(url)) throw new Error('本地调试端口未提供浏览器级端点');
  return url;
}

/**
 * 轻量 CDP WebSocket 会话封装
 */
export class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    this.onClose = null;

    ws.addEventListener('message', (evt) => {
      let msg;
      try {
        msg = JSON.parse(String(evt.data));
      } catch {
        return;
      }
      if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) {
          for (const cb of list) {
            try {
              cb(msg.params);
            } catch {}
          }
        }
        return;
      }
      const p = msg.id && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    });

    const handleEnd = (reason) => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(reason || 'CDP 连接已关闭'));
      }
      this.pending.clear();
      this.listeners.clear();
      if (typeof this.onClose === 'function') {
        try {
          this.onClose();
        } catch {}
      }
    };

    ws.addEventListener('close', () => handleEnd('closed'));
    ws.addEventListener('error', () => handleEnd('error'));
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(cb);
    return () => this.listeners.get(method)?.delete(cb);
  }

  send(method, params = {}, timeoutMs = 10000) {
    if (this.closed) return Promise.reject(new Error('CDP 会话已关闭'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 调用超时: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    if (this.closed) return;
    try {
      this.ws.close();
    } catch {}
  }
}

/**
 * 连接到指定 WebSocket Debugger URL
 */
export function connectCdp(wsUrl, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error('连接 CDP WebSocket 超时'));
    }, timeoutMs);

    ws.addEventListener('close', () => {
      clearTimeout(timer);
      reject(new Error('CDP WebSocket 在连接完成前已关闭'));
    }, { once: true });
    ws.addEventListener(
      'open',
      () => {
        clearTimeout(timer);
        resolve(new CdpClient(ws));
      },
      { once: true }
    );
    ws.addEventListener(
      'error',
      (e) => {
        clearTimeout(timer);
        reject(new Error(e?.message || '连接 CDP WebSocket 失败'));
      },
      { once: true }
    );
  });
}
