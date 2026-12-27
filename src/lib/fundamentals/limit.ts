// Bound concurrency to each upstream host, shared by every caller in this process.
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const PARALLEL = 4;
const lanes = new Map<string, { busy: number; waiting: (() => void)[] }>();

export async function inLane<T>(name: string, work: () => Promise<T>): Promise<T> {
  let lane = lanes.get(name);
  if (!lane) lanes.set(name, (lane = { busy: 0, waiting: [] }));
  if (lane.busy >= PARALLEL) await new Promise<void>((resolve) => lane.waiting.push(resolve));
  else lane.busy++;
  try {
    return await work();
  } finally {
    const next = lane.waiting.shift();
    if (next) next(); else lane.busy--;
  }
}

const laneOf = (url: string) => {
  const host = new URL(url).hostname;
  return host.endsWith("yahoo.com") ? "yahoo" : host.endsWith("sec.gov") ? "sec" : host;
};

export const limited = (fetchImpl: FetchLike): FetchLike => (url, init) => inLane(laneOf(url), () => fetchImpl(url, init));
