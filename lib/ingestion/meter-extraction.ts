import { AsyncLocalStorage } from 'node:async_hooks';
import type { ModelRuntime } from '@kontourai/relay';
import type { Attempt } from './response-budget';

// Scope counters to the page that made the call. Concurrent jobs may share
// a runtime. Cache hits and deterministic readers never invoke the model.
export const usage = new AsyncLocalStorage<Attempt>();
export function measured(runtime: ModelRuntime): ModelRuntime {
  return {
    id: runtime.id,
    capabilities: () => runtime.capabilities(),
    ...(runtime.invokeBatch ? { invokeBatch: runtime.invokeBatch.bind(runtime) } : {}),
    async invoke(request, options) {
      const stats = usage.getStore();
      if (!stats) return runtime.invoke(request, options);
      stats.calls++;
      try {
        const result = await runtime.invoke(request, options);
        if (result.stopReason === 'max_tokens' || result.stopReason === 'max_output_tokens') stats.cutoffs++;
        const { outputTokens, inputTokens, cacheReadTokens, cacheWriteTokens } = result.usage;
        if (inputTokens !== undefined) stats.input = (stats.input ?? 0) + inputTokens;
        if (cacheReadTokens !== undefined) stats.cached = (stats.cached ?? 0) + cacheReadTokens;
        if (cacheWriteTokens !== undefined) stats.cacheWrites = (stats.cacheWrites ?? 0) + cacheWriteTokens;
        if (outputTokens !== undefined) {
          stats.reported++;
          stats.tokens += outputTokens;
          stats.peak = Math.max(stats.peak, outputTokens);
        }
        return result;
      } catch (error) {
        stats.errors++;
        throw error;
      }
    },
  };
}
