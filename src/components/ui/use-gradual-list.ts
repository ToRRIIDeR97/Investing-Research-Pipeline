"use client";
import { startTransition, useEffect, useState } from "react";

/** Shows the first screens of a long list at once and the rest right after, in slices that leave the page responsive. */
export function useGradualList<T>(list: readonly T[], first = 40): readonly T[] {
  const [whole, setWhole] = useState(false);
  const long = list.length > first;
  useEffect(() => { if (long && !whole) startTransition(() => setWhole(true)); }, [long, whole]);
  return whole || !long ? list : list.slice(0, first);
}
