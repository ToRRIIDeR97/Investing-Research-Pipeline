"use client";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import ui from "@/components/research-ui.module.css";
import { Fold } from "@/components/ui/fold";
import { Card } from "@/components/ui/primitives";
import { PageLoading } from "@/components/ui/loading";
import styles from "./settings.module.css";

type View = {
  values: Record<string, string>;
  secrets: Record<string, { set: boolean; last4: string | null }>;
  env: Record<string, string>;
  env_secrets: Record<string, boolean>;
  ignored: boolean;
  latest: Record<string, { model: string | null; error?: string }>;
  provider_types: string[];
  efforts: string[];
  max_agent_concurrency: number;
  agents: string[];
  file: string;
};

const TYPE_NAME: Record<string, string> = {
  "opencode-go-direct": "OpenCode Go",
  "anthropic-direct": "Anthropic",
  "direct-openai-compatible": "OpenAI-compatible",
  "local-openai-compatible": "Local (OpenAI-compatible)",
  mock: "Test mode (free, made-up answers)",
};
const SLOTS = ["1", "2", "3", "4", "5", "6", "7", "8"];
const TIERS = [["CHEAP", "Routine work", "Reading sources and copying figures"], ["MID", "Analysis", "Building the case and writing the report"], ["PREMIUM", "Hard judgement", "Valuation and the final verdict"]] as const;
const agentKey = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ""; } };
const words = (s: string) => s.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
const FIELD_NAME: Record<string, string> = { BASE_URL: "Base URL", API_KEY: "API key", LABEL: "Name", TYPE: "Type", ALLOWED_HOSTS: "Allowed hosts" };
const readable = (message: string) => message
  .replace(/PRAGMA_PROVIDER_\d+_([A-Z_]+)/g, (key, field) => FIELD_NAME[field] ?? key)
  .replace(/RESEARCH_([A-Z0-9_]+?)_(MODEL|EFFORT)\b/g, (_, name, kind) => `The ${String(name).toLowerCase().replace(/_/g, " ")} ${String(kind).toLowerCase()}`);

type Draft = { slot: string; label: string; type: string; base_url: string; api_key: string };

export default function SettingsPage() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [where, setWhere] = useState<"providers" | "models">("providers");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [models, setModels] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/settings/models", { cache: "no-store" });
      const body = await r.json();
      if (!r.ok) throw new Error(body?.error ?? "Settings could not be loaded.");
      setView(body); setModels({}); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async (set: Record<string, string>, clear: string[], done: string, from: "providers" | "models" = "providers") => {
    setWhere(from); setBusy(true); setSaved(""); setError("");
    try {
      const r = await fetch("/api/settings/models", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ set, clear }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body?.error ?? "Settings could not be saved.");
      setView(body); setSaved(done);
      return true;
    } catch (e) { setError(e instanceof Error ? readable(e.message) : "Settings could not be saved."); return false; }
    finally { setBusy(false); }
  };

  const providers = useMemo(() => {
    if (!view) return [];
    return SLOTS.filter((n) => view.values[`PRAGMA_PROVIDER_${n}_TYPE`]).map((n) => ({
      slot: n, label: view.values[`PRAGMA_PROVIDER_${n}_LABEL`] || TYPE_NAME[view.values[`PRAGMA_PROVIDER_${n}_TYPE`]] || "Provider",
      type: view.values[`PRAGMA_PROVIDER_${n}_TYPE`], base_url: view.values[`PRAGMA_PROVIDER_${n}_BASE_URL`] ?? "",
      key: view.secrets[`PRAGMA_PROVIDER_${n}_API_KEY`] ?? null,
    }));
  }, [view]);

  if (!view) return <div className={ui.page}>
    <header className={ui.heading}><div className={ui.titleGroup}><h1>Settings</h1></div></header>
    {error ? <p className={ui.error} role="alert">{error}<button type="button" onClick={() => void load()}>Try again</button></p> : <PageLoading shape="panel" label="Loading settings" />}
  </div>;

  const active = view.values.PRAGMA_ACTIVE_PROVIDER ?? null;
  const envProvider = view.env.RESEARCH_MODEL_PROVIDER;
  const freeSlot = SLOTS.find((n) => !view.values[`PRAGMA_PROVIDER_${n}_TYPE`]);

  const submitProvider = async (e: FormEvent, use: boolean) => {
    e.preventDefault();
    if (!draft) return;
    const p = `PRAGMA_PROVIDER_${draft.slot}_`;
    const set: Record<string, string> = { [`${p}TYPE`]: draft.type, [`${p}LABEL`]: draft.label.trim() || TYPE_NAME[draft.type] };
    const clear: string[] = [];
    if (draft.type === "mock") clear.push(`${p}BASE_URL`, `${p}ALLOWED_HOSTS`);
    else {
      set[`${p}BASE_URL`] = draft.base_url.trim();
      if (draft.type !== "local-openai-compatible" && hostOf(draft.base_url)) set[`${p}ALLOWED_HOSTS`] = hostOf(draft.base_url);
    }
    if (draft.api_key.trim()) set[`${p}API_KEY`] = draft.api_key.trim();
    if (use) set.PRAGMA_ACTIVE_PROVIDER = draft.slot;
    if (await save(set, clear, use ? `${set[`${p}LABEL`]} saved and in use.` : `${set[`${p}LABEL`]} saved.`)) setDraft(null);
  };

  const removeProvider = (slot: string, label: string) => {
    if (!window.confirm(`Remove ${label}? Its saved API key is deleted too.`)) return;
    const p = `PRAGMA_PROVIDER_${slot}_`;
    const clear = ["TYPE", "LABEL", "BASE_URL", "ALLOWED_HOSTS", "API_KEY"].map((f) => p + f);
    if (active === slot) clear.push("PRAGMA_ACTIVE_PROVIDER");
    void save({}, clear, "Provider removed.");
  };

  const modelValue = (key: string) => (key in models ? models[key] : view.values[key] ?? "");
  const setModel = (key: string, value: string) => setModels((m) => ({ ...m, [key]: value }));
  const saveModels = async () => {
    const set: Record<string, string> = {}, clear: string[] = [];
    for (const [k, v] of Object.entries(models)) { if (v.trim()) set[k] = v.trim(); else clear.push(k); }
    if (await save(set, clear, "Choices saved.", "models")) setModels({});
  };
  const hint = (key: string) => view.env[key] ? `Set on this computer: ${view.env[key]}` : "Default";
  const unset = (key: string, fallback: string) => view.env[key] ? `Set here: ${view.env[key]}` : `Default (${fallback})`;
  const resolved = (key: string) => {
    const value = (view.values[key] ?? view.env[key] ?? "").trim();
    const hit = view.latest?.[value];
    if (!hit) return null;
    return <small className={styles.resolved}>{hit.model ? <>Now <code>{hit.model}</code></> : `Not resolved: ${hit.error ?? "unknown error"}`}</small>;
  };

  return <div className={ui.page}>
    <header className={ui.heading}><div className={ui.titleGroup}><h1>Settings</h1></div></header>
    <p className={styles.lede}>Which AI models do the research. Changes apply to the next run.</p>
    {view.ignored && <p className={styles.callout} role="note">The app is in test mode, so these choices aren’t used right now. They apply once it runs with a real provider.</p>}

    <div className={styles.grid}>
      <Card title="Where the models come from" action={freeSlot && !draft ? <button type="button" className={ui.secondary} onClick={() => setDraft({ slot: freeSlot, label: "", type: "direct-openai-compatible", base_url: "", api_key: "" })}>Add provider</button> : undefined}>
        {where === "providers" && error && <p className={ui.error} role="alert">{error}</p>}
        {where === "providers" && saved && <p className={styles.saved} role="status">{saved}</p>}
        <div className={styles.providers} role="radiogroup" aria-label="Provider in use">
          <label className={styles.provider} data-on={!active ? "" : undefined}>
            <input type="radio" name="provider" checked={!active} disabled={busy} onChange={() => void save({}, ["PRAGMA_ACTIVE_PROVIDER"], "Using the provider set up on this computer.")} />
            <span className={styles.providerText}><strong>Set up on this computer</strong>
              <small>{envProvider ? `${TYPE_NAME[envProvider] ?? envProvider}${view.env.RESEARCH_MODEL_BASE_URL ? ` · ${hostOf(view.env.RESEARCH_MODEL_BASE_URL)}` : ""}` : "Nothing set up yet"}</small></span>
          </label>
          {providers.map((p) => <div key={p.slot} className={styles.provider} data-on={active === p.slot ? "" : undefined}>
            <label className={styles.pickProvider}><input type="radio" name="provider" aria-label={`Use ${p.label}`} checked={active === p.slot} disabled={busy} onChange={() => void save({ PRAGMA_ACTIVE_PROVIDER: p.slot }, [], `Using ${p.label}.`)} />
              <span className={styles.providerText}><strong>{p.label}</strong>
                <small>{[TYPE_NAME[p.type] ?? p.type, hostOf(p.base_url), p.key ? `key set${p.key.last4 ? ` · …${p.key.last4}` : ""}` : p.type === "mock" || p.type === "local-openai-compatible" ? null : "no key"].filter(Boolean).join(" · ")}</small></span></label>
            <span className={styles.providerActions}>
              <button type="button" className={ui.textLink} onClick={() => setDraft({ slot: p.slot, label: p.label, type: p.type, base_url: p.base_url, api_key: "" })}>Edit</button>
              <button type="button" className={ui.textLink} onClick={() => removeProvider(p.slot, p.label)}>Remove</button>
            </span>
          </div>)}
        </div>

        {draft && <form className={styles.form} onSubmit={(e) => void submitProvider(e, (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") !== "keep")} aria-label={view.values[`PRAGMA_PROVIDER_${draft.slot}_TYPE`] ? "Edit provider" : "Add a provider"}>
          <h3>{view.values[`PRAGMA_PROVIDER_${draft.slot}_TYPE`] ? "Edit provider" : "Add a provider"}</h3>
          <div className={styles.row2}>
            <label className={styles.field}><span>Name</span><input value={draft.label} placeholder={TYPE_NAME[draft.type]} maxLength={60} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></label>
            <label className={styles.field}><span>Type</span><select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
              {view.provider_types.map((t) => <option key={t} value={t}>{TYPE_NAME[t] ?? t}</option>)}</select></label>
          </div>
          {draft.type !== "mock" && <label className={styles.field}><span>Base URL</span>
            <input value={draft.base_url} required type="url" placeholder={draft.type === "anthropic-direct" ? "https://api.anthropic.com" : "https://openrouter.ai/api/v1"} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} />
            <small>{draft.type === "local-openai-compatible" ? "A server on this machine (loopback)." : "Its host is added to the allowed hosts."}</small></label>}
          {draft.type !== "mock" && <label className={styles.field}><span>API key</span>
            <input value={draft.api_key} type="password" autoComplete="off" placeholder={view.secrets[`PRAGMA_PROVIDER_${draft.slot}_API_KEY`] ? "Leave empty to keep the saved key" : "Paste the key"} onChange={(e) => setDraft({ ...draft, api_key: e.target.value })} />
            <small>Stored only in {view.file}; never sent back to this page.</small></label>}
          <div className={styles.actions}>
            <button type="submit" className={ui.primary} disabled={busy}>Save and use</button>
            <button type="submit" value="keep" className={ui.secondary} disabled={busy}>Save</button>
            <button type="button" className={ui.textLink} onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </form>}
      </Card>

      <Card title="Models">
        {where === "models" && error && <p className={ui.error} role="alert">{error}</p>}
        {where === "models" && saved && !Object.keys(models).length && <p className={styles.saved} role="status">{saved}</p>}
        <table className={styles.tiers}>
          <thead><tr><th scope="col">Kind of work</th><th scope="col">Model</th><th scope="col">Thinking</th></tr></thead>
          <tbody>{TIERS.map(([k, name, use]) => <tr key={k}>
            <th scope="row">{name}<small>{use}</small></th>
            <td><input aria-label={`${name} model`} value={modelValue(`RESEARCH_${k}_MODEL`)} placeholder={hint(`RESEARCH_${k}_MODEL`)} onChange={(e) => setModel(`RESEARCH_${k}_MODEL`, e.target.value)} />{resolved(`RESEARCH_${k}_MODEL`)}</td>
            <td><select aria-label={`${name} effort`} value={modelValue(`RESEARCH_${k}_EFFORT`)} onChange={(e) => setModel(`RESEARCH_${k}_EFFORT`, e.target.value)}>
              <option value="">{view.env[`RESEARCH_${k}_EFFORT`] ? `Set here: ${view.env[`RESEARCH_${k}_EFFORT`]}` : "Default"}</option>
              {view.efforts.map((x) => <option key={x} value={x}>{words(x)}</option>)}</select></td>
          </tr>)}</tbody>
        </table>
        <label className={styles.field}><span>Every other task </span>
          <input value={modelValue("RESEARCH_ALL_AGENTS_MODEL")} placeholder={hint("RESEARCH_ALL_AGENTS_MODEL")} onChange={(e) => setModel("RESEARCH_ALL_AGENTS_MODEL", e.target.value)} />
          <small>Used where no model is set above.</small>{resolved("RESEARCH_ALL_AGENTS_MODEL")}</label>
        <h3 className={styles.subhead}>Speed and depth</h3>
        <label className={styles.field}><span>AI calls at once</span>
          <select value={modelValue("RESEARCH_AGENT_CONCURRENCY")} onChange={(e) => setModel("RESEARCH_AGENT_CONCURRENCY", e.target.value)}>
            <option value="">{unset("RESEARCH_AGENT_CONCURRENCY", "4")}</option>
            {Array.from({ length: view.max_agent_concurrency }, (_, i) => String(i + 1)).map((n) => <option key={n} value={n}>{n}</option>)}</select>
          <small>More is faster, but your provider may turn calls away if it’s set too high.</small></label>
        <label className={styles.field}><span>Thinking while reading sources</span>
          <select value={modelValue("RESEARCH_SOURCE_READER_THINKING")} onChange={(e) => setModel("RESEARCH_SOURCE_READER_THINKING", e.target.value)}>
            <option value="">{unset("RESEARCH_SOURCE_READER_THINKING", "on")}</option>
            <option value="on">On</option><option value="off">Off</option></select>
          <small>Off is faster and cheaper but may miss facts. Only DeepSeek models can turn it off.</small></label>
        <label className={styles.field}><span>Thinking for forecasts</span>
          <select value={modelValue("RESEARCH_STAGE_OPERATING_SCENARIOS_EFFORT")} onChange={(e) => setModel("RESEARCH_STAGE_OPERATING_SCENARIOS_EFFORT", e.target.value)}>
            <option value="">{unset("RESEARCH_STAGE_OPERATING_SCENARIOS_EFFORT", "medium")}</option>
            {view.efforts.map((x) => <option key={x} value={x}>{words(x)}</option>)}</select>
          <small>Forecasts use this instead of the hard judgement level above.</small></label>
        <Fold title="How to write a model name" hint="exact names, or always the newest">
          <p className={styles.note}>Use the name your provider uses, such as <code>claude-sonnet-5-5</code> or <code>deepseek-v4.1-flash</code>. To follow the newest model in a family, write <code>latest:</code> and the family, such as <code>latest:sonnet</code>. Choices are saved on this computer in <code>{view.file}</code>, and keys are never shown again.</p>
        </Fold>
        <Fold title="One-off choices" hint={`a model for each of ${view.agents.length} specialists`}>
          <p className={styles.note}>Used only when the kind of work above has no model.</p>
          <div className={styles.agentGrid}>{view.agents.map((a) => {
            const key = `RESEARCH_${agentKey(a)}_MODEL`;
            return <label key={a} className={styles.field}><span>{words(a)}</span>
              <input value={modelValue(key)} placeholder={hint(key)} onChange={(e) => setModel(key, e.target.value)} />{resolved(key)}</label>;
          })}</div>
        </Fold>
        {Object.keys(models).length > 0 && <div className={styles.saveRow}><span>You have unsaved changes.</span><button type="button" className={ui.primary} disabled={busy} onClick={() => void saveModels()}>{busy ? "Saving…" : "Save choices"}</button></div>}
      </Card>
    </div>
  </div>;
}
