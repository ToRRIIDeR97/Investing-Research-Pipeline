import { MarketsView } from "@/components/markets/markets-view";

export const metadata = { title: "Markets" };

export default async function MarketsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  return <MarketsView view={one(query.view)} symbols={one(query.symbols)} />;
}
