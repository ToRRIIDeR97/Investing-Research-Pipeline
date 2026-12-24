"use client";
import {KpiHealthTable} from './report/kpi-health-table';
import {ValuationSummaryView} from './report/valuation-summary';
type Row=Record<string,any>;

export function KPIDashboard(props:{artifacts:Row[];compact?:boolean;onRefresh?:()=>void;refreshing?:boolean}) {
  return <KpiHealthTable {...props}/>;
}

export function ValuationDashboard({artifacts,conclusionStatus,hideHero}:{artifacts:Row[];conclusionStatus?:string;hideHero?:boolean}) {
  return <ValuationSummaryView artifacts={artifacts} conclusionStatus={conclusionStatus} hideHero={hideHero}/>;
}
