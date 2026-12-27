"use client";
import { Card } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import type { QuantSnapshot } from "@/lib/api/quant";

export function QualityTab({ s }: { s: QuantSnapshot }) {
  return <Card title="Quality"><p className={ui.empty}>Nothing here for {s.ticker} yet.</p></Card>;
}
