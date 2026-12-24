import type { ModelRequest } from "../types";

export type AnthropicCacheTtl = "5m" | "1h";

export interface AnthropicCacheSettings {
  enabled: boolean;
  promptBreakpoint: boolean;
  ttl: AnthropicCacheTtl;
}

export function anthropicCacheSettings(env: NodeJS.ProcessEnv = process.env): AnthropicCacheSettings {
  return {
    enabled: env.RESEARCH_ANTHROPIC_CACHE_CONTROL !== "0",
    promptBreakpoint: env.RESEARCH_ANTHROPIC_CACHE_PROMPT !== "0",
    ttl: env.RESEARCH_ANTHROPIC_CACHE_TTL === "1h" ? "1h" : "5m",
  };
}

export const isClaudeModel = (model: string) => /^claude-/i.test(model);

type TextBlock = { type: "text"; text: string; cache_control?: { type: "ephemeral"; ttl?: "1h" } };

export function anthropicPromptFields(request: ModelRequest, settings: AnthropicCacheSettings = anthropicCacheSettings()) {
  const claude = isClaudeModel(request.model);
  const marker = settings.enabled
    ? { type: "ephemeral" as const, ...(claude && settings.ttl === "1h" ? { ttl: "1h" as const } : {}) } : undefined;
  const system = request.system
    ? marker ? [{ type: "text", text: request.system, cache_control: marker } as TextBlock] : request.system
    : undefined;
  let content: string | TextBlock[] = request.prompt;
  if (marker && claude && settings.promptBreakpoint && request.prompt) {
    const at = Math.min(Math.max(0, request.cacheablePromptChars ?? request.prompt.length), request.prompt.length);
    const head = request.prompt.slice(0, at), tail = request.prompt.slice(at);
    content = head ? [{ type: "text", text: head, cache_control: marker }, ...(tail ? [{ type: "text" as const, text: tail }] : [])] : request.prompt;
  }
  return { ...(system ? { system } : {}), messages: [{ role: "user" as const, content }] };
}
