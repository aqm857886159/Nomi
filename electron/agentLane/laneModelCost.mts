import { calculateCost } from '@earendil-works/pi-ai/models';
import type { Api, Model } from '@earendil-works/pi-ai';
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig.js';
import type { TokenCostUsd } from '../shared/agentLane/modelCallPort.js';

/** 每百万 token 的美元价 → pi `ModelCost` 的每百万单价（`calculateCost` 自己除以 1e6）。 */
export function modelCost(pricing: NomiModelConfig['tokenPricing']): Model<Api>['cost'] {
  // 没有价目就填零——pi 的类型不给我们「不填」这个选项。零在这里**不是一个断言**，
  // 是一个占位；真正的断言由 `pricingBasis` 带出去，投影层只信它。
  if (!pricing) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  return {
    input: pricing.inputPerMTokUsd,
    output: pricing.outputPerMTokUsd,
    // 供应商不单列缓存价时，缓存读写就是按输入价结算的——`?? 0` 会把它白送出去。
    cacheRead: pricing.cacheReadPerMTokUsd ?? pricing.inputPerMTokUsd,
    cacheWrite: pricing.cacheWritePerMTokUsd ?? pricing.inputPerMTokUsd,
  };
}

/** 还没发的一次调用约多少美元：乘法就是助手面板那一行花费用的 pi `calculateCost`。 */
export const tokenCostUsd: TokenCostUsd = (pricing, { input, output }) => calculateCost(
  { cost: modelCost(pricing) } as Model<Api>,
  {
    input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
).total;
