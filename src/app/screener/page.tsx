import { Screener } from "@/components/screener/screener";

export const metadata = { title: "Screener" };

export default async function ScreenerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const symbols = typeof params.symbols === "string" ? params.symbols.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 5) : [];
  return <Screener view={params.view === "compare" ? "Compare" : "Screen"} symbols={symbols} />;
}
