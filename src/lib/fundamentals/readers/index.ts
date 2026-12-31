// The one interface every filing reader implements. Types only, so readers can import it without pulling in each other.
import type postgres from "postgres";
import type { FilingSource, SecurityIdentity } from "../contracts";
import type { Statements } from "../periods";

export type ReaderDeps = {
  /** Injected in tests; a reader uses its own capped fetch otherwise. */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  now: Date;
  env?: NodeJS.ProcessEnv;
  sql?: ReturnType<typeof postgres>;
};

export type ReaderDocument = { key: string; title: string; url: string | null };
export type ReaderResult = Statements & { documents: ReaderDocument[] };
export type ReaderIdentity = { entity_scheme: SecurityIdentity["entity_scheme"]; entity_id: string; name: string };

export type FilingReader = {
  source: FilingSource;
  origin: "exchange_filing" | "report_pdf";
  /** Null when this source doesn't know the symbol. Exact codes only: no name guessing. Throws when it can't be asked. */
  identify(symbol: string, deps: ReaderDeps): Promise<ReaderIdentity | null>;
  /** Periods that passed `checkStatements`, newest first. */
  read(identity: SecurityIdentity, deps: ReaderDeps): Promise<ReaderResult>;
};

/** Why a reader has nothing, as a sentence a person can read. It becomes the source attempt's reason. */
export class ReaderError extends Error {}

/** Every request to a filing source names the app honestly. No personal details. */
export const READER_USER_AGENT = "PragmaResearch/0.2 (filing reader)";
