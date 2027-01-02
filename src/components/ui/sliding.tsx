"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

const ACTIVE = ':is([aria-pressed="true"], [aria-current]:not([aria-current="false"]), [aria-selected="true"])';
const DRAG_THRESHOLD_PX = 4;
const PENDING_MS = 1500;

type Options = {
  item?: string;
  dragTouch?: boolean;
};

export function useSlidingIndicator<T extends HTMLElement>({ item = ":scope > :is(button, a)", dragTouch = true }: Options = {}): (el: T | null) => void {
  const options = useRef({ item, dragTouch });
  useEffect(() => { options.current = { item, dragTouch }; });
  const [bar, setBar] = useState<T | null>(null);

  useEffect(() => {
    if (!bar) return;
    const items = () => Array.from(bar.querySelectorAll<HTMLElement>(options.current.item)).filter((el) => !(el as HTMLButtonElement).disabled);
    const itemOf = (target: EventTarget | null) => {
      const el = target instanceof Element ? target.closest<HTMLElement>(options.current.item.replace(":scope > ", "")) : null;
      return el && bar.contains(el) && items().includes(el) ? el : null;
    };
    const set = (layer: "pill" | "ghost", x: number, w: number) => {
      bar.style.setProperty(`--${layer}-x`, `${x}px`);
      bar.style.setProperty(`--${layer}-w`, `${w}px`);
    };
    const flag = (name: string, on: boolean) => { if (on) bar.setAttribute(`data-slide-${name}`, ""); else bar.removeAttribute(`data-slide-${name}`); };

    let pending: { el: HTMLElement; until: number } | null = null;
    let swallow = false;
    let shown: Element | null = null;
    let drag: { id: number; startX: number; moved: boolean; over: HTMLElement | null } | null = null;

    const rest = () => {
      if (drag?.moved) return;
      const active = bar.querySelector<HTMLElement>(`${options.current.item}${ACTIVE}`);
      if (pending && (pending.el === active || Date.now() > pending.until || !bar.contains(pending.el))) pending = null;
      const target = pending?.el ?? active;
      flag("has", !!target);
      if (target) set("pill", target.offsetLeft, target.offsetWidth);
    };

    const reveal = () => {
      if (options.current.dragTouch) return;
      const active = bar.querySelector<HTMLElement>(`${options.current.item}${ACTIVE}`);
      if (!active || active === shown) return;
      shown = active;
      if (active.offsetLeft < bar.scrollLeft || active.offsetLeft + active.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollTo({ left: active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2 });
    };

    bar.setAttribute("data-slide", "");
    if (!options.current.dragTouch) bar.setAttribute("data-slide-scroll", "");
    reveal();
    rest();
    const ready = requestAnimationFrame(() => flag("ready", true));

    const resize = new ResizeObserver(rest);
    resize.observe(bar);
    items().forEach((el) => { resize.observe(el); if (el instanceof HTMLAnchorElement) el.draggable = false; });
    const mutations = new MutationObserver(() => { items().forEach((el) => resize.observe(el)); reveal(); rest(); });
    mutations.observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-pressed", "aria-current", "aria-selected", "disabled"] });

    const hover = (el: HTMLElement | null) => {
      const show = !!el && !el.matches(ACTIVE) && el !== pending?.el;
      if (show && el) set("ghost", el.offsetLeft, el.offsetWidth);
      flag("hover", show);
    };
    const nearest = (clientX: number) => {
      const list = items();
      let best: HTMLElement | null = null, bestD = Infinity;
      for (const el of list) {
        const r = el.getBoundingClientRect();
        const d = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
        if (d < bestD) { best = el; bestD = d; }
      }
      return { best, list };
    };
    const endDrag = () => {
      if (drag?.moved) { try { bar.releasePointerCapture(drag.id); } catch { /* already released */ } }
      drag = null;
      flag("drag", false);
    };

    const onDown = (e: PointerEvent) => {
      swallow = false;
      if (e.button !== 0 || (e.pointerType === "touch" && !options.current.dragTouch)) return;
      if (!itemOf(e.target)) return;
      drag = { id: e.pointerId, startX: e.clientX, moved: false, over: null };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) { if (e.pointerType !== "touch") hover(itemOf(e.target)); return; }
      if (e.pointerId !== drag.id) return;
      if (e.buttons === 0) { endDrag(); rest(); return; }
      if (!drag.moved) {
        if (Math.abs(e.clientX - drag.startX) < DRAG_THRESHOLD_PX) return;
        drag.moved = true;
        try { bar.setPointerCapture(e.pointerId); } catch { /* pointer gone */ }
        flag("drag", true);
        flag("hover", false);
      }
      const { best, list } = nearest(e.clientX);
      if (!best || !list.length) return;
      const barLeft = bar.getBoundingClientRect().left - bar.scrollLeft;
      const first = list[0], last = list[list.length - 1];
      const w = best.offsetWidth;
      const x = Math.min(Math.max(e.clientX - barLeft - w / 2, first.offsetLeft), last.offsetLeft + last.offsetWidth - w);
      set("pill", x, w);
      drag.over = best;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { moved, over } = drag;
      endDrag();
      if (!moved) return;
      if (over && !over.matches(ACTIVE)) over.click();
      else rest();
    };
    const onCancel = () => { endDrag(); rest(); };
    const onLeave = () => { if (!drag) flag("hover", false); };
    const onWindowUp = (e: PointerEvent) => { if (drag && !drag.moved && e.pointerId === drag.id) drag = null; };
    const onClickCapture = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const onClick = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      const el = itemOf(e.target);
      if (!el || el.matches(ACTIVE)) return;
      pending = { el, until: Date.now() + PENDING_MS };
      flag("hover", false);
      set("pill", el.offsetLeft, el.offsetWidth);
      setTimeout(rest, PENDING_MS + 50);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && drag?.moved) { swallow = true; endDrag(); rest(); } };
    const onDragStart = (e: DragEvent) => e.preventDefault();

    bar.addEventListener("pointerdown", onDown);
    bar.addEventListener("pointermove", onMove);
    bar.addEventListener("pointerup", onUp);
    bar.addEventListener("pointercancel", onCancel);
    bar.addEventListener("pointerleave", onLeave);
    bar.addEventListener("click", onClickCapture, true);
    bar.addEventListener("click", onClick);
    bar.addEventListener("dragstart", onDragStart);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerup", onWindowUp);
    window.addEventListener("pointercancel", onWindowUp);
    return () => {
      cancelAnimationFrame(ready);
      ["data-slide", "data-slide-ready", "data-slide-has", "data-slide-hover", "data-slide-drag", "data-slide-scroll"].forEach((a) => bar.removeAttribute(a));
      resize.disconnect();
      mutations.disconnect();
      bar.removeEventListener("pointerdown", onDown);
      bar.removeEventListener("pointermove", onMove);
      bar.removeEventListener("pointerup", onUp);
      bar.removeEventListener("pointercancel", onCancel);
      bar.removeEventListener("pointerleave", onLeave);
      bar.removeEventListener("click", onClickCapture, true);
      bar.removeEventListener("click", onClick);
      bar.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerup", onWindowUp);
      window.removeEventListener("pointercancel", onWindowUp);
    };
  }, [bar]);
  return setBar;
}

export function SlideLayers() {
  return <>
    <span data-slide-ghost="" aria-hidden="true" />
    <span data-slide-pill="" aria-hidden="true" />
  </>;
}

export function SlideGroup({ className, label, scroll, children }: { className?: string; label: string; scroll?: boolean; children: ReactNode }) {
  const bar = useSlidingIndicator<HTMLSpanElement>({ dragTouch: !scroll });
  return <span ref={bar} className={className} role="group" aria-label={label}><SlideLayers />{children}</span>;
}
