"use client";
import { useEffect, useSyncExternalStore } from "react";
import { readReply, send } from "@/components/markets/use-json";
import type { Alert } from "@/lib/alerts/rules";

type State = { alerts: Alert[] | null; error: string };
let state: State = { alerts: null, error: "" };
const listeners = new Set<() => void>();
const set = (next: State) => { state = next; listeners.forEach((l) => l()); };

export async function loadAlerts() {
  try { set({ alerts: await readReply<Alert[]>(await fetch("/api/alerts", { cache: "no-store" })), error: "" }); }
  catch (error) { set({ alerts: state.alerts, error: (error as Error).message }); }
}

let asked = 0;
/** Two parts of a page mount one after the other and show the same list; the second doesn't ask again. */
function askForAlerts() {
  if (Date.now() - asked < 1000) return;
  asked = Date.now();
  void loadAlerts();
}

let checked = 0;
/** Once per visit to a page with the watchlist; the server also limits each rule to every 15 minutes. */
export function checkAlertsSoon() {
  if (Date.now() - checked < 60_000) return;
  checked = Date.now();
  void send("/api/alerts/check", "POST").then(loadAlerts, () => { /* the next visit checks again */ });
}

export async function changeAlert(url: string, method: string, body?: unknown) {
  await send(url, method, body);
  await loadAlerts();
}

export function useAlerts(): State {
  const snapshot = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
  useEffect(() => { askForAlerts(); checkAlertsSoon(); }, []);
  return snapshot;
}
