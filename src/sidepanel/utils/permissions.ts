// utils/permissions.ts — 按需主机授权(optional_host_permissions)

/** baseUrl 对应的主机匹配模式,如 https://api.openai.com/*(匹配模式不含端口) */
function originPattern(baseUrl: string): string | null {
  try {
    const u = new URL(baseUrl);
    if (!/^https?:$/.test(u.protocol)) return null;
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

/**
 * 确保一组主机匹配模式均已授权,缺失时合并成一次弹窗请求。
 * 合并很重要:一次用户手势通常只够弹一个授权框,分开请求会导致第二个静默失败。
 * chrome.permissions.request 必须在用户手势(点击/按键)的调用链里,
 * 非手势场景会失败——此处吞掉并返回 false,由后续 fetch 的错误提示兜底。
 */
async function ensurePatterns(patterns: string[]): Promise<boolean> {
  if (!patterns.length) return false;
  if (await chrome.permissions.contains({ origins: patterns })) return true;
  try {
    return await chrome.permissions.request({ origins: patterns });
  } catch {
    return false;
  }
}

/** 确保已获得访问一组 URL 所在域名的授权 */
export async function ensureOriginPermissions(urls: string[]): Promise<boolean> {
  const patterns = [
    ...new Set(urls.map(originPattern).filter((p): p is string => p !== null)),
  ];
  return ensurePatterns(patterns);
}

/** 单 URL 版本(接口域名授权等场景) */
export async function ensureHostPermission(baseUrl: string): Promise<boolean> {
  return ensureOriginPermissions([baseUrl]);
}

/** ensureActiveTabPermission 的结果 */
export type TabPermissionState =
  /** 已授权(含本次弹窗授权成功),可直接注入脚本 */
  | 'granted'
  /** 弹出了授权请求但用户拒绝 */
  | 'denied'
  /** 页面授权状态未知(URL 不可见且用户拒绝了全站授权),交给后续流程兜底 */
  | 'unknown';

/**
 * 确保已获得当前活动标签页所在网站的持久授权,未授权则弹出请求。
 * extraUrls 里的域名(如 API baseUrl)会合并进同一次弹窗。
 *
 * 授权阶梯:
 * - URL 可见(该站已授权 / activeTab 生效中)→ 只请求该站点,弹窗文案温和;
 * - URL 不可见(切到了从未授权的网站,manifest 无 tabs 权限读不到 URL,
 *   无法定向请求)→ 升级为一次性请求所有 http(s) 网站,同意后今后
 *   任何网站都不再弹窗;拒绝则返回 'unknown',仍可通过点击工具栏
 *   图标(activeTab)对单个页面临时授权。
 */
export async function ensureActiveTabPermission(
  extraUrls: string[] = []
): Promise<TabPermissionState> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.url) {
    const ok = await ensurePatterns(['http://*/*', 'https://*/*']);
    return ok ? 'granted' : 'unknown';
  }

  // 非 http(s) 页面(chrome:// 内置页、file: 等)不在 optional_host_permissions
  // 范围内,页面部分直接放行,由后续注入流程给出准确报错;只补齐接口域名授权
  if (!/^https?:/.test(tab.url)) {
    if (extraUrls.length) await ensureOriginPermissions(extraUrls);
    return 'granted';
  }

  return (await ensureOriginPermissions([tab.url, ...extraUrls]))
    ? 'granted'
    : 'denied';
}
