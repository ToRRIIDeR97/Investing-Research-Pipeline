"use client";
import { Card } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import type { QuantSnapshot } from "@/lib/api/quant";

export function CalculatorTab({ s }: { s: QuantSnapshot }) {
  return <Card title="Calculator"><p className={ui.empty}>Nothing here for {s.ticker} yet.</p></Card>;
}
