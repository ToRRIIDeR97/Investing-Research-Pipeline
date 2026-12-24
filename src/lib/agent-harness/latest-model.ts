import { ProviderError } from "./errors";
import { latestAliasWords, pickLatest, type ListedModel } from "./model-family";
import type { ModelProvider } from "./types";

interface CacheEntry { models: ListedModel[]; fetchedAt: number }
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<ListedModel[]>>();

function ttlMs() {
  const value = Number(process.env.RESEARCH_MODEL_LIST_TTL_MS);
  return Number.isFinite(value) && value >= 0 ? value : 60 * 60 * 1_000;
}

const cacheKey = (provider: ModelProvider) => `${provider.id}|${provider.endpoint ?? ""}`;

export async function providerModels(provider: ModelProvider, now = Date.now()): Promise<ListedModel[]> {
  if (!provider.listModels) throw new ProviderError(`${provider.id} cannot list its models, so latest: aliases can't be resolved`, "invalid_request");
  const key = cacheKey(provider);
  const hit = cache.get(key);
  if (hit && now - hit.fetchedAt < ttlMs()) return hit.models;
  const pending = inflight.get(key) ?? provider.listModels().then((models) => {
    if (!models.length) throw new ProviderError("The provider listed no models", "server_error");
    cache.set(key, { models, fetchedAt: Date.now() });
    return models;
  }).finally(() => inflight.delete(key));
  inflight.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    if (hit) return hit.models;
    throw error;
  }
}

export async function resolveModel(model: string, provider: ModelProvider): Promise<string> {
  const words = latestAliasWords(model);
  if (!words) return model;
  if (provider.id === "mock") return model;
  const found = pickLatest(words, await providerModels(provider));
  if (!found) throw new ProviderError(`No model the provider lists matches ${model.trim()}`, "invalid_request");
  return found.id;
}

export async function resolveModels(models: string[], provider: ModelProvider): Promise<string[]> {
  const resolved = new Map<string, string>();
  for (const model of new Set(models)) resolved.set(model, await resolveModel(model, provider));
  return models.map((model) => resolved.get(model)!);
}

export function clearModelListCache() {
  cache.clear();
  inflight.clear();
}
