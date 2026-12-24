import { useCallback, useState } from "react";

export function useWidth(initial: number): [(el: HTMLElement | null) => void, number] {
  const [width, setWidth] = useState(initial);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(() => { if (el.clientWidth) setWidth(Math.round(el.clientWidth)); });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
