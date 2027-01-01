"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { readApi, warmApi } from "@/lib/ui/api-read";
import { isAppPage, readsFor, readsThatFollow } from "@/lib/ui/page-data";

const HOVER_MS = 60;

/** Loads a page's code ahead of a click. The pages are client components, so this fetches code and an empty shell, never data. */
export function prefetchPage(router: ReturnType<typeof useRouter>, href: string) {
  if (process.env.NODE_ENV !== "production") return;
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin || !isAppPage(url.pathname)) return;
  router.prefetch(url.pathname + url.search, { kind: "full" } as Parameters<typeof router.prefetch>[1]);
}

/** Starts the database reads another page opens with. An answer older than a second is asked for again by the page. */
export function warmPage(href: string) {
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
  warmApi(readsFor(url.pathname, url.searchParams));
  const next = readsThatFollow(url.pathname, url.searchParams);
  if (next) readApi(next.after).then((reply) => { if (reply.ok) warmApi(next.reads(reply.body)); }, () => undefined);
}

/** Resting on a link, or pressing it, loads its page's code and starts its database reads. Focus and touch load only the code. */
export function useLinkIntent() {
  const router = useRouter();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, seen: HTMLAnchorElement | null = null;
    const linkOf = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      return link && !link.target && !link.hasAttribute("download") ? link : null;
    };
    const over = (event: Event) => {
      const link = linkOf(event);
      if (link === seen) return;
      seen = link;
      clearTimeout(timer);
      if (link) timer = setTimeout(() => { prefetchPage(router, link.href); if ((event as PointerEvent).pointerType === "mouse") warmPage(link.href); }, HOVER_MS);
    };
    const press = (event: PointerEvent) => {
      const link = linkOf(event);
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      clearTimeout(timer);
      prefetchPage(router, link.href);
      if (event.pointerType === "mouse") warmPage(link.href);
    };
    const focus = (event: Event) => { const link = linkOf(event); if (link) prefetchPage(router, link.href); };
    document.addEventListener("pointerover", over, { passive: true });
    document.addEventListener("pointerdown", press, { passive: true });
    document.addEventListener("focusin", focus);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("focusin", focus);
    };
  }, [router]);
}
