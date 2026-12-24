export interface ListedModel {
  id: string;
  created?: number;
}

const ALIAS = /^\s*latest\s*:\s*([a-z0-9][a-z0-9.\- ]{0,60})\s*$/i;
export const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-]{0,119}$/;
const VERSION_PREFIXES = new Set(["v", "k"]);

export function latestAliasWords(value: string | null | undefined): string[] | null {
  const match = ALIAS.exec(value || "");
  if (!match) return null;
  const words = modelTokens(match[1]).words;
  return words.length ? words : null;
}

export const isLatestAlias = (value: string | null | undefined) => latestAliasWords(value) !== null;

export function modelTokens(id: string): { words: string[]; version: number[] } {
  const parts = id.toLowerCase().split(/[^a-z0-9]+|(?<=[a-z])(?=[0-9])|(?<=[0-9])(?=[a-z])/).filter(Boolean);
  const words: string[] = [], version: number[] = [];
  for (const part of parts) {
    if (/^\d+$/.test(part)) { if (part.length !== 8) version.push(Number(part)); }
    else if (!VERSION_PREFIXES.has(part)) words.push(part);
  }
  return { words, version };
}

export function parseModelList(body: unknown): ListedModel[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: ListedModel[] = [];
  for (const item of data.slice(0, 2_000)) {
    const raw = item as { id?: unknown; created?: unknown; created_at?: unknown } | null;
    if (typeof raw?.id !== "string" || !SAFE_MODEL_ID.test(raw.id)) continue;
    const created = typeof raw.created === "number" && Number.isFinite(raw.created) ? raw.created * 1_000
      : typeof raw.created_at === "string" && Number.isFinite(Date.parse(raw.created_at)) ? Date.parse(raw.created_at) : undefined;
    out.push(created === undefined ? { id: raw.id } : { id: raw.id, created });
  }
  return out;
}

function compareVersions(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

const NEUTRAL_WORDS = new Set(["claude"]);

export function pickLatest<T extends ListedModel>(wanted: string[], models: readonly T[]): T | null {
  let best: { model: T; extras: number; version: number[] } | null = null;
  for (const model of models) {
    if (!SAFE_MODEL_ID.test(model.id)) continue;
    const { words, version } = modelTokens(model.id);
    if (!wanted.every((word) => words.includes(word))) continue;
    const extras = words.filter((word) => !wanted.includes(word) && !NEUTRAL_WORDS.has(word)).length;
    const better = !best
      || extras < best.extras
      || (extras === best.extras && (compareVersions(version, best.version) > 0
        || (compareVersions(version, best.version) === 0 && ((model.created ?? 0) > (best.model.created ?? 0)
          || ((model.created ?? 0) === (best.model.created ?? 0) && model.id.length < best.model.id.length)))));
    if (better) best = { model, extras, version };
  }
  return best?.model ?? null;
}
