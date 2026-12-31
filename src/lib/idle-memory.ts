// Gives memory back while a process waits. V8 collects when a program allocates, so a server or worker that has gone
// quiet keeps everything its last busy spell left behind: often several hundred MB, for hours.
// It needs `node --expose-gc`, which the start commands pass; without it nothing happens.
const CHECK_MS = 15_000;
/** Less than 3% of one core since the last check counts as waiting. */
const QUIET_SHARE = 0.03;

type Collect = (options: { type: "major"; execution: "async" }) => unknown;

/** Decides when to collect: twice after each busy spell, since V8 hands back the pages of one collection at the next. */
export function idleCollector(collect: () => void, share = QUIET_SHARE): (cpuShare: number) => void {
  let due = 2;
  return (cpuShare) => {
    if (cpuShare >= share) { due = 2; return; }
    if (due === 0) return;
    due -= 1;
    collect();
  };
}

export function releaseMemoryWhenIdle(checkMs = CHECK_MS): void {
  const gc = (globalThis as { gc?: Collect }).gc;
  if (!gc) return;
  const check = idleCollector(() => { void gc({ type: "major", execution: "async" }); });
  let cpu = process.cpuUsage(), at = performance.now();
  setInterval(() => {
    const used = process.cpuUsage(cpu), now = performance.now();
    check((used.user + used.system) / 1000 / (now - at));
    cpu = process.cpuUsage();
    at = now;
  }, checkMs).unref();
}
