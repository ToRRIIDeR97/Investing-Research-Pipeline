// Which readers are installed. A source without one is reported as such and the next in line is tried.
import type { FilingSource } from "../contracts";
import { cninfoReader } from "./cninfo";
import { cvmReader } from "./cvm";
import type { FilingReader } from "./index";

/** Keyed by filing source; "report" is a document the reader dropped into the inbox or uploaded. */
export const READERS: Partial<Record<FilingSource, FilingReader>> = {
  cvm: cvmReader,
  cninfo: cninfoReader,
};

/** Why a source with no reader has nothing. */
export const NO_READER: Partial<Record<FilingSource, string>> = {
  idx: "The Indonesia exchange blocks automated downloads, so its filings aren't read automatically.",
  bmv: "The Mexican exchange's site can't be read automatically.",
};
