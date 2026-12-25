"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ui from "@/components/research-ui.module.css";
import { CompanyLogo } from "@/components/company/company";
import styles from "./themes.module.css";
import { Fold } from "@/components/ui/fold";
import { InlineLoading } from "@/components/ui/loading";
import { Card, Tag, type TagTone } from "@/components/ui/primitives";

function themeStatus(status: string): [string, TagTone] {
  if (status === "completed") return ["Completed", "good"];
  if (status === "failed" || status === "cancelled") return ["Stopped", "bad"];
  if (status === "running" || status === "queued" || status === "pending") return ["Researching", "neutral"];
  return ["Not started", "neutral"];
}

type Theme = { id: string; theme: string; status: string; created_at: string; shortlist: { ticker: string; title?: string }[]; error: string | null };
const OBJECTIVES = [["growth", "Growth"], ["quality", "Healthy margins"], ["value", "A low price for its earnings"], ["balance_sheet", "Little debt"]] as const;
const WEIGHTS = ["Ignore", "A little", "Some", "A lot", "Most"];
const ROLES = [["supplier", "Suppliers (picks and shovels)"], ["operator", "Operators (they run the thing itself)"], ["other", "Anything else"]] as const;

export default function ThemesPage() {
  const router = useRouter();
  const [themes, setThemes] = useState<Theme[] | null>(null);
  const [listFailed, setListFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const [theme, setTheme] = useState("");
  const [horizon, setHorizon] = useState(15);
  const [roles, setRoles] = useState<string[]>(["supplier"]);
  const [minExposure, setMinExposure] = useState(50);
  const [usOnly, setUsOnly] = useState(true);
  const [objectives, setObjectives] = useState<Record<string, number>>({ growth: 1, quality: 0.5, value: 0.5, balance_sheet: 0.5 });
  const [tickers, setTickers] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { fetch("/api/themes", { cache: "no-store" }).then((r) => r.ok ? r.json() : Promise.reject(new Error())).then((list) => { setThemes(list); setListFailed(false); }).catch(() => setListFailed(true)); }, [attempt]);

  async function create(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const list = tickers.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
      const res = await fetch("/api/themes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        theme, horizon_years: horizon, roles, min_exposure: minExposure / 100, us_only: usOnly,
        objectives: { growth: objectives.growth, quality: objectives.quality, value: objectives.value, balance_sheet: objectives.balance_sheet }, ...(list.length ? { tickers: list } : {}) }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const field = body?.details?.fieldErrors ? Object.values(body.details.fieldErrors as Record<string, string[]>).flat()[0] : undefined;
        throw new Error(body?.details?.formErrors?.[0] ?? field ?? body?.error ?? "Unable to create the theme.");
      }
      router.push(`/themes/${body.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to create the theme."); } finally { setBusy(false); }
  }

  return <div className={ui.page}>
    <header className={ui.heading}><div className={ui.titleGroup}><h1>Themes</h1></div></header>
    <p className={ui.intro}>Find the companies behind a trend, such as grid equipment or obesity drugs.</p>
    {error && <p role="alert" className={ui.error}>{error}</p>}
    <div className={ui.grid}>
      <Card title="New theme" className={ui.s7}>
        <form onSubmit={create} className={ui.form}>
          <label className={ui.field}>Theme<input required minLength={3} maxLength={200} placeholder="The future of electricity" value={theme} onChange={(e) => setTheme(e.target.value)} /></label>
          <fieldset className={styles.fieldset}><legend>Look for</legend>
            {ROLES.map(([key, label]) => <label key={key} className={styles.check}><input type="checkbox" checked={roles.includes(key)}
              onChange={(e) => setRoles((r) => e.target.checked ? [...r, key] : r.filter((x) => x !== key))} />{label}</label>)}
          </fieldset>
          <Fold title="Fine-tune" hint="years, exposure and what matters most"><div className={ui.form}>
            <div className={styles.row}>
              <label className={ui.field}>Years ahead<input type="number" min={3} max={30} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))} /></label>
              <label className={ui.field}>Smallest share of sales from the theme (%)<input type="number" min={0} max={100} value={minExposure} onChange={(e) => setMinExposure(Number(e.target.value))} /></label>
            </div>
            <fieldset className={styles.fieldset}><legend>What matters most</legend>
              {OBJECTIVES.map(([key, label]) => <label key={key} className={styles.slider}><span>{label}</span>
                <input type="range" min={0} max={1} step={0.25} value={objectives[key]} onChange={(e) => setObjectives((o) => ({ ...o, [key]: Number(e.target.value) }))} />
                <span>{WEIGHTS[objectives[key] * 4]}</span></label>)}
            </fieldset>
            <label className={styles.check}><input type="checkbox" checked={usOnly} onChange={(e) => setUsOnly(e.target.checked)} />US-listed stocks only</label>
            <label className={ui.field}>Companies to include (optional)<textarea rows={2} placeholder="Tickers, such as PWR, HUBB, ETN" value={tickers} onChange={(e) => setTickers(e.target.value)} /></label>
          </div></Fold>
          <div><button className={ui.primary} disabled={busy || !roles.length}>{busy ? "Creating…" : "Create theme"}</button></div>
          <p className={ui.muted}>Researching a theme costs a little, within a set budget. Nothing is bought or traded.</p>
        </form>
      </Card>
      <Card title="Your themes" className={ui.s5}>
        {listFailed ? <p role="alert" className={ui.empty}>Your past themes couldn’t be loaded. <button type="button" className={ui.textLink} onClick={() => { setListFailed(false); setAttempt((n) => n + 1); }}>Try again</button></p>
          : !themes ? <InlineLoading label="Loading your themes" lines={4} />
          : themes.length ? <div className={ui.list}>{themes.map((t) => <Link key={t.id} href={`/themes/${t.id}`} className={ui.row}>
          <div><div className={ui.rowTitle}>{t.theme}</div><div className={styles.meta}><Tag tone={themeStatus(t.status)[1]}>{themeStatus(t.status)[0]}</Tag>{t.shortlist.length ? <span>{t.shortlist.map((s) => s.ticker).join(", ")}</span> : null}<span>{new Date(t.created_at).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" })}</span></div></div>
          {t.shortlist.length > 0 && <div className={styles.logoStack} aria-hidden="true">{t.shortlist.slice(0, 4).map((s) => <CompanyLogo key={s.ticker} subject={{ name: s.title || s.ticker, ticker: s.ticker, kind: "equity" }} name={s.title || s.ticker} ticker={s.ticker} size={30} shape="round" />)}</div>}
        </Link>)}</div> : <p className={ui.empty}>No themes yet. The first one you create shows up here.</p>}
      </Card>
    </div>
  </div>;
}
