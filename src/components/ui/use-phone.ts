"use client";
import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 600px)";
function watch(change: () => void) {
  const query = window.matchMedia(QUERY);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
/** True at phone width; false while rendering on the server. */
export const usePhone = () => useSyncExternalStore(watch, () => window.matchMedia(QUERY).matches, () => false);
