import { ProviderError } from "../errors";
import { parseModelList, type ListedModel } from "../model-family";

export const MODEL_LIST_TIMEOUT_MS = 15_000;

export async function fetchModelList(url: string, headers: Record<string, string>, timeoutMs = MODEL_LIST_TIMEOUT_MS): Promise<ListedModel[]> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, { headers, redirect: "error", signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError(`Model list: HTTP ${response.status}`, response.status === 401 || response.status === 403 ? "authentication" : "server_error", { status: response.status });
    }
    return parseModelList(await response.json().catch((error) => { if (signal.aborted) throw error; return {}; }));
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (signal.aborted) throw new ProviderError(`Model list: no answer within ${timeoutMs / 1000} s`, "provider_timeout");
    throw new ProviderError(`Model list: failed to connect: ${error instanceof Error ? error.message : String(error)}`, "connection");
  }
}
