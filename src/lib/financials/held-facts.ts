// One company's SEC figures are some 20 to 80 MB as objects, and the financials pages keep 24 companies for hours. They
// stay as objects while a page is being put together, then are packed, which takes about a fiftieth of the room.
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

type Facts = Record<string, Record<string, unknown>>;
type Packed = { taxonomy: string; tags: Buffer }[];

const HOT_MS = 60_000;
/** Packed in pieces, so other requests are answered in between. */
const TAGS_PER_PIECE = 50;
const zip = promisify(gzip), unzip = promisify(gunzip);

async function pack(facts: Facts): Promise<Packed> {
  const out: Packed = [];
  for (const [taxonomy, tags] of Object.entries(facts)) {
    const entries = Object.entries(tags);
    for (let at = 0; at === 0 || at < entries.length; at += TAGS_PER_PIECE) {
      out.push({ taxonomy, tags: await zip(JSON.stringify(entries.slice(at, at + TAGS_PER_PIECE)), { level: 1 }) });
    }
  }
  return out;
}

async function unpack(pieces: Packed): Promise<Facts> {
  const facts: Facts = {};
  for (const piece of pieces) {
    const tags = facts[piece.taxonomy] ??= {};
    for (const [tag, entry] of JSON.parse((await unzip(piece.tags)).toString("utf8")) as [string, unknown][]) tags[tag] = entry;
  }
  return facts;
}

/** Returns a way to read the figures, which must not be changed by the reader. */
export function holdFacts<T extends Record<string, any>>(facts: T, hotMs = HOT_MS): () => Promise<T> {
  let live: Promise<Facts> | null = Promise.resolve(facts), packed: Packed | null = null, reads = 0;
  const cool = () => {
    const seen = ++reads;
    setTimeout(() => {
      if (seen !== reads || !live) return;
      void live.then(async (held) => {
        packed ??= await pack(held);
        // Read again meanwhile: the later timer lets it go.
        if (seen === reads) live = null;
      }).catch(() => undefined);
    }, hotMs).unref();
  };
  cool();
  return () => {
    live ??= unpack(packed!);
    cool();
    return live as Promise<T>;
  };
}
