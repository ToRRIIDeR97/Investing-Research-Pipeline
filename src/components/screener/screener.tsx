"use client";
import { useRouter } from "next/navigation";
import { PageHead } from "@/components/kit/kit";
import { Segmented } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import { CompareView } from "./compare-view";
import { ScreenView } from "./screen-view";

const VIEWS = ["Screen", "Compare"] as const;

export function Screener({ view, symbols }: { view: (typeof VIEWS)[number]; symbols: string[] }) {
  const router = useRouter();
  const go = (next: (typeof VIEWS)[number], list = symbols) => {
    const query = next === "Compare" ? `?view=compare${list.length ? `&symbols=${list.map(encodeURIComponent).join(",")}` : ""}` : "";
    router.replace(`/screener${query}`, { scroll: false });
  };
  return <div className={ui.page}>
    <PageHead title="Screener" intro={view === "Screen"
      ? "Find companies by what they earn, owe and cost. Statements come from filings first, then Yahoo Finance."
      : "Put up to five companies side by side. The stronger figure in each row is in navy."}>
      <Segmented label="View" options={VIEWS} value={view} onChange={(v) => go(v)} />
    </PageHead>
    {view === "Screen" ? <ScreenView /> : <CompareView symbols={symbols} onChange={(list) => go("Compare", list)} />}
  </div>;
}
