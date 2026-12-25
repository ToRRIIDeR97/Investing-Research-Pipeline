export function newestFirst(el: HTMLElement | null) {
  if (!el) return;
  const observer = new ResizeObserver(() => {
    if (!el.clientWidth) return;
    el.scrollLeft = el.scrollWidth;
    observer.disconnect();
  });
  observer.observe(el);
  return () => observer.disconnect();
}
