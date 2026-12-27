"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Segmented } from "@/components/ui/primitives";
import { PageHead } from "@/components/kit/kit";
import ui from "@/components/research-ui.module.css";
import { REPORTING_CURRENCIES } from "@/lib/portfolio/types";
import { ActivityTab } from "./activity-tab";
import { AllocationTab } from "./allocation-tab";
import { HoldingsTab } from "./holdings-tab";
import styles from "./portfolio.module.css";
import { StrategyTab } from "./strategy-tab";

const TABS = { holdings: "Holdings", allocation: "Allocation", tests: "Strategy tests", activity: "Activity" } as const;
type Tab = keyof typeof TABS;
const LABELS = Object.values(TABS);

export function PortfolioView({ tab: initial }: { tab: string }) {
  const [tab, setTab] = useState<Tab>(Object.hasOwn(TABS, initial) ? (initial as Tab) : "holdings");
  const [prefs, setPrefs] = useState<{ currency: string; hidden: boolean } | null>(null);
  const router = useRouter();
  useEffect(() => {
    let currency = "SGD", hidden = false;
    try {
      const stored = localStorage.getItem("portfolio-currency");
      if (stored && (REPORTING_CURRENCIES as readonly string[]).includes(stored)) currency = stored;
      hidden = localStorage.getItem("portfolio-hidden") === "1";
    } catch { /* storage may be blocked */ }
    setPrefs({ currency, hidden });
  }, []);
  const save = (next: { currency: string; hidden: boolean }) => {
    setPrefs(next);
    try { localStorage.setItem("portfolio-currency", next.currency); localStorage.setItem("portfolio-hidden", next.hidden ? "1" : "0"); } catch { /* not kept */ }
  };
  const go = (label: string) => {
    const next = (Object.keys(TABS) as Tab[]).find((k) => TABS[k] === label)!;
    setTab(next);
    router.replace(`/portfolio?tab=${next}`, { scroll: false });
  };
  return <div className={ui.page}>
    <PageHead title="Portfolio">
      <Segmented label="Portfolio view" options={LABELS} value={TABS[tab]} onChange={go} />
      {prefs && <>
        <select className={styles.select} aria-label="Reporting currency" value={prefs.currency} onChange={(e) => save({ ...prefs, currency: e.target.value })}>{REPORTING_CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
        <button type="button" className={ui.secondary} aria-pressed={prefs.hidden} onClick={() => save({ ...prefs, hidden: !prefs.hidden })}>{prefs.hidden ? "Show amounts" : "Hide amounts"}</button>
      </>}
    </PageHead>
    {prefs && (tab === "holdings" ? <HoldingsTab currency={prefs.currency} hidden={prefs.hidden} />
      : tab === "allocation" ? <AllocationTab /> : tab === "tests" ? <StrategyTab /> : <ActivityTab hidden={prefs.hidden} />)}
  </div>;
}
