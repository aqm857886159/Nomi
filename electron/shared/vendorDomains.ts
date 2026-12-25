/** APIMart 官网与 API 共用的域名，备用域按探测优先级排列。 */
export const APIMART_PRIMARY_DOMAIN = "apimart.ai";
export const APIMART_MIRROR_DOMAINS = ["apib.ai", "aiuxu.com", "aishuch.com"] as const;

export function apimartApiOrigin(domain: typeof APIMART_PRIMARY_DOMAIN | (typeof APIMART_MIRROR_DOMAINS)[number]): string {
  return `https://api.${domain}`;
}
