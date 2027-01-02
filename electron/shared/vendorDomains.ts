/** The connect page saves credentials for this account alone, never its sibling connections. */
export const APIMART_CONNECT_VENDOR_KEY = "apimart";

/** APIMart 官网与 API 共用的域名，备用域按探测优先级排列。 */
export const APIMART_PRIMARY_DOMAIN = "apimart.ai";
export const APIMART_MIRROR_DOMAINS = ["apib.ai", "aiuxu.com", "aishuch.com"] as const;

export function apimartApiOrigin(domain: typeof APIMART_PRIMARY_DOMAIN | (typeof APIMART_MIRROR_DOMAINS)[number]): string {
  return `https://api.${domain}`;
}

/** 官方内置供应商的唯一充值入口（发送键缺额态、失败卡与任务中心「去充值」共用同一份）。 */
export const APIMART_TOP_UP_URL = `https://${APIMART_PRIMARY_DOMAIN}/register?aff=t55VtP`;
/** APIMart 账户内页面：沿用注册链接的域名与推荐码，只换路径。 */
export function buildApimartUrl(path: "/keys" | "/billing"): string {
  const url = new URL(APIMART_TOP_UP_URL);
  url.pathname = path;
  return url.href;
}
export const APIMART_BILLING_URL = buildApimartUrl("/billing");
export const METASO_TOP_UP_URL = "https://metaso.cn/minimax-h3-console";
export const OFFICIAL_VENDOR_TOP_UP_URLS: Readonly<Record<string, string>> = {
  apimart: APIMART_TOP_UP_URL,
  metaso: METASO_TOP_UP_URL,
};
