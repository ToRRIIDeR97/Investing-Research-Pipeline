"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Segmented } from "@/components/ui/primitives";
import { PageHead } from "@/components/kit/kit";
import ui from "@/components/research-ui.module.css";
import { Overview } from "./overview-tab";
import { Compare } from "./compare-tab";
import { News } from "./news-tab";

const VIEWS = ["Overview", "Compare", "News"] as const;
type View = (typeof VIEWS)[number];

export function MarketsView({ view: initial, symbols }: { view: string; symbols: string }) {
  const [view, setView] = useState<View>(VIEWS.find((v) => v.toLowerCase() === initial) ?? "Overview");
  const router = useRouter();
  const go = (next: View) => { setView(next); router.replace(`/markets?view=${next.toLowerCase()}`, { scroll: false }); };
  return <div className={ui.page}>
    <PageHead title="Markets" intro="How the main indices and sectors are doing, and whether the market looks cheap or fearful.">
      <Segmented label="Markets view" options={VIEWS} value={view} onChange={go} />
    </PageHead>
    {view === "Overview" ? <Overview /> : view === "Compare" ? <Compare initial={symbols} /> : <News />}
  </div>;
}
