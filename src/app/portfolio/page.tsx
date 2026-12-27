import { PortfolioView } from "@/components/portfolio/portfolio-view";

export const metadata = { title: "Portfolio" };

export default async function PortfolioPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tab = (await searchParams).tab;
  return <PortfolioView tab={typeof tab === "string" ? tab : ""} />;
}
