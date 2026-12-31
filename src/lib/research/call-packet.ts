import { cappedArtifactView } from "./reporting/packet";
import { leanClaim } from "./evidence-selection";

type Row = Record<string, any>;

export const ANALYSIS_PACKET_BYTES = 160_000;
export const PER_CALL_RESERVE_BYTES = 24_000;
export const ANALYSIS_PACKET_STAGES: ReadonlySet<string> = new Set(["historical_record", "company_genesis", "historical_diagnosis",
  "business_process_analysis", "moat_analysis", "operating_model", "operating_scenarios", "asset_valuation", "decision_synthesis", "financial_analysis", "signal_design"]);

const FIXED_KEYS = new Set(["asset", "output_contract", "output_schema", "artifact_shape", "research_framing", "request", "role",
  "source_search_attempted", "required_modules", "required_scenario_drivers", "required_process_nodes", "forecast_period"]);
const EVIDENCE_KEYS = ["evidence_claims", "evidence"];
const MIN_CLAIMS = 20;
const MIN_TABLE_ROWS = 3;

export const CAPPED_PACKET_RULE = "This packet was shortened to fit the prompt size limit. packet_cap lists what was left out: "
  + "omitted_fields on an artifact or in packet_cap.omitted_inputs name fields not sent, omitted_artifacts names artifacts not sent, "
  + "and omitted_claims counts accepted evidence claims not sent. Do not treat an omitted input as empty or missing from the research; "
  + "rely on what is supplied and say so where an omitted input would matter. An array shown as {columns, rows} is a table: each row "
  + "holds one item's values in column order. An upstream artifact with content_in carries no content because the packet already holds it at that key.";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value ?? null));
const isPlain = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isPlain(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

export function tabulateRows(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(tabulateRows);
    if (items.length < MIN_TABLE_ROWS || !items.every(isPlain)) return items;
    const columns = Object.keys(items[0] as Row);
    const same = (items as Row[]).every(item => Object.keys(item).length === columns.length && columns.every(column => column in item));
    return same && columns.length ? { columns, rows: (items as Row[]).map(item => columns.map(column => item[column])) } : items;
  }
  if (!isPlain(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, tabulateRows(child)]));
}

type Lists = { top: boolean; upstream: boolean };
const isArtifact = (value: unknown): value is Row & { content_json: any } => isPlain(value) && "content_json" in value;

export function fitAnalysisPacket<P extends Record<string, any>>(packet: P, budget = ANALYSIS_PACKET_BYTES): P {
  let current: Row = packet;
  const cap: Row = {};
  if (bytes(current) <= budget) return packet;
  const fits = () => bytes({ ...current, packet_cap: cap }) <= budget;
  const done = () => ({ ...current, packet_cap: cap }) as unknown as P;
  const lists: Lists = { top: Array.isArray(current.artifacts), upstream: Array.isArray(current.team_context?.upstream_artifacts) };
  const mapArtifacts = (map: (list: any[]) => any[]) => {
    if (lists.top) current = { ...current, artifacts: map(current.artifacts) };
    if (lists.upstream) current = { ...current, team_context: { ...current.team_context, upstream_artifacts: map(current.team_context.upstream_artifacts) } };
  };
  const inputKeys = () => Object.keys(current).filter(key => !FIXED_KEYS.has(key) && !EVIDENCE_KEYS.includes(key)
    && key !== "artifacts" && key !== "team_context" && key !== "packet_cap");

  const carried = new Map<string, string>();
  const named = new Map<string, string>();
  for (const key of inputKeys()) {
    const value = current[key];
    if (isPlain(value) || Array.isArray(value)) { carried.set(canonical(value), key); named.set(key, key); }
    if (isPlain(value)) for (const [child, inner] of Object.entries(value)) if (isPlain(inner) || Array.isArray(inner)) {
      carried.set(canonical(inner), `${key}.${child}`);
      if (!named.has(child)) named.set(child, `${key}.${child}`);
    }
  }
  mapArtifacts(list => list.map(artifact => {
    if (!isArtifact(artifact)) return artifact;
    const at = carried.get(canonical(artifact.content_json)) ?? named.get(String(artifact.artifact_type));
    if (!at) return artifact;
    const { content_json: _, ...rest } = artifact; // eslint-disable-line @typescript-eslint/no-unused-vars
    return { ...rest, content_in: at };
  }));
  if (fits()) return done();

  for (const key of inputKeys()) current = { ...current, [key]: tabulateRows(current[key]) };
  mapArtifacts(list => list.map(artifact => isArtifact(artifact) ? { ...artifact, content_json: tabulateRows(artifact.content_json) } : artifact));
  if (fits()) return done();

  const evidenceKey = EVIDENCE_KEYS.find(key => Array.isArray(current[key]));
  if (evidenceKey) current = { ...current, [evidenceKey]: current[evidenceKey].map((claim: any) => isPlain(claim) ? leanClaim(claim) : claim) };
  if (fits()) return done();

  for (const fieldBytes of [8192, 2048]) {
    mapArtifacts(list => list.map(artifact => isArtifact(artifact) ? cappedArtifactView(artifact, fieldBytes) : artifact));
    if (fits()) return done();
  }

  if (evidenceKey) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const claims: any[] = current[evidenceKey].map((claim: any) => isPlain(claim) ? (({ quote, ...rest }) => rest)(claim) : claim);
    const withClaims = (count: number) => ({ ...current, [evidenceKey]: claims.slice(0, count) });
    current = withClaims(claims.length);
    cap.claim_quotes_omitted = true;
    if (!fits() && claims.length > MIN_CLAIMS) {
      let [low, high] = [MIN_CLAIMS, claims.length - 1];
      const base = current;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        current = { ...base, [evidenceKey]: claims.slice(0, mid) };
        cap.omitted_claims = claims.length - mid;
        if (fits()) low = mid; else high = mid - 1;
      }
      current = { ...base, [evidenceKey]: claims.slice(0, low) };
      cap.omitted_claims = claims.length - low;
    }
    if (fits()) return done();
  }

  const all = ([...(lists.top ? current.artifacts : []), ...(lists.upstream ? current.team_context.upstream_artifacts : [])] as any[])
    .filter(artifact => !(isPlain(artifact) && "content_in" in artifact));
  const dropped = new Set<any>();
  for (const artifact of [...all].sort((a, b) => bytes(b) - bytes(a))) {
    if (fits()) break;
    dropped.add(artifact);
    mapArtifacts(list => list.filter(item => item !== artifact));
    cap.omitted_artifacts = [...dropped].map(item => item?.artifact_type ?? item?.id);
  }
  if (fits()) return done();

  for (const fieldBytes of [8192, 2048]) {
    for (const key of inputKeys().sort((a, b) => bytes(current[b]) - bytes(current[a]))) {
      if (bytes(current[key]) <= fieldBytes) continue;
      const omitted: string[] = [];
      current = { ...current, [key]: capNested(current[key], fieldBytes, key, omitted) };
      if (omitted.length) cap.omitted_inputs = [...(cap.omitted_inputs ?? []), ...omitted];
      if (fits()) return done();
    }
  }
  return done();
}

function capNested(value: unknown, limit: number, path: string, omitted: string[]): unknown {
  if (bytes(value) <= limit) return value;
  if (Array.isArray(value)) {
    const kept: unknown[] = [];
    let size = 2;
    for (const item of value) {
      size += bytes(item) + 1;
      if (size > limit) break;
      kept.push(item);
    }
    omitted.push(`${path} (${value.length - kept.length} of ${value.length} entries)`);
    return kept;
  }
  if (!isPlain(value)) {
    omitted.push(path);
    return undefined;
  }
  const out: Row = {};
  for (const [field, child] of Object.entries(value)) {
    const capped = isPlain(child) || Array.isArray(child) ? capNested(child, limit, `${path}.${field}`, omitted)
      : bytes(child) <= limit ? child : (omitted.push(`${path}.${field}`), undefined);
    if (capped !== undefined) out[field] = capped;
  }
  return out;
}

export function fitCallPacket(packet: Record<string, unknown>, perCallKeys: string[] = [], budget = ANALYSIS_PACKET_BYTES) {
  const perCall = perCallKeys.filter(key => key in packet);
  if (!perCall.length) return fitAnalysisPacket(packet, budget);
  const shared = Object.fromEntries(Object.entries(packet).filter(([key]) => !perCall.includes(key)));
  const fitted = fitAnalysisPacket(shared, budget - PER_CALL_RESERVE_BYTES);
  return fitted === shared ? packet : { ...fitted, ...Object.fromEntries(perCall.map(key => [key, packet[key]])) };
}
