"use client";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import ui from "@/components/research-ui.module.css";

/**
 * A panel whose code loads apart from its page. Once loaded it renders at once, with no fallback frame, so a panel
 * preloaded on hover or while the page is idle opens like one that shipped with the page.
 */
export function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>, fallback: ReactNode) {
  let Ready: ComponentType<P> | null = null, asked: Promise<void> | null = null;
  const preload = () => asked ??= load().then((panel) => { Ready = panel; }, (error) => { asked = null; throw error; });
  function LazyPanel(props: P) {
    const [failed, setFailed] = useState(false), [, show] = useState(false);
    useEffect(() => {
      if (Ready) return;
      let live = true;
      preload().then(() => { if (live) show(true); }, () => { if (live) setFailed(true); });
      return () => { live = false; };
    }, []);
    // The file is gone when the app was updated under an open tab: only a reload finds the new one.
    if (failed) return <p className={ui.error} role="alert">This part couldn’t be loaded.<button type="button" onClick={() => window.location.reload()}>Try again</button></p>;
    return Ready ? <Ready {...props} /> : <>{fallback}</>;
  }
  LazyPanel.preload = () => { preload().catch(() => undefined); };
  return LazyPanel;
}
