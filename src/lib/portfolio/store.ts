// Every change to the holdings goes through `write`: it locks, applies, records before and after, and can be undone.
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { ApiError } from "@/lib/api/errors";
import { averageCost, canonical, parseDecimal, plain } from "./decimal";
import type { HoldingInput } from "./input";
import { HOLDING_FIELDS, MAX_HOLDINGS, positionKey, type Change, type Holding } from "./types";

type Sql = ReturnType<typeof postgres>;
type Tx = postgres.TransactionSql;
type Row = Record<string, unknown>;

const text = (v: unknown) => (v === null || v === undefined ? null : String(v));
const toHolding = (r: Row): Holding => ({
  id: String(r.id), symbol: String(r.symbol), name: String(r.name), broker: String(r.broker), currency: String(r.currency), asset_class: String(r.asset_class),
  quantity: canonical(String(r.quantity))!, unit_cost: canonical(text(r.unit_cost)), manual_price: canonical(text(r.manual_price)), priced_on: text(r.priced_on),
});

export async function listHoldings(sql: Sql | Tx): Promise<Holding[]> {
  const rows = await sql`
    SELECT id, symbol, name, broker, currency, asset_class, quantity::text, unit_cost::text, manual_price::text, priced_on::text
    FROM portfolio_holdings ORDER BY symbol, broker, currency`;
  return rows.map(toHolding);
}

const sameHolding = (a: Holding, b: Holding) => HOLDING_FIELDS.every((f) => a[f] === b[f]);

/** Removes, then changes, then adds, so a position can move onto a key another row is leaving. */
async function applyChanges(tx: Tx, changes: Change[]) {
  for (const { before, after } of changes) if (before && !after) await tx`DELETE FROM portfolio_holdings WHERE id = ${before.id}`;
  for (const { before, after } of changes) {
    if (!before || !after) continue;
    await tx`UPDATE portfolio_holdings SET symbol = ${after.symbol}, name = ${after.name}, broker = ${after.broker}, currency = ${after.currency},
      asset_class = ${after.asset_class}, quantity = ${after.quantity}, unit_cost = ${after.unit_cost}, manual_price = ${after.manual_price},
      priced_on = ${after.priced_on}::text::date, updated_at = NOW() WHERE id = ${after.id}`;
  }
  for (const { before, after } of changes) {
    if (before || !after) continue;
    await tx`INSERT INTO portfolio_holdings (id, symbol, name, broker, currency, asset_class, quantity, unit_cost, manual_price, priced_on)
      VALUES (${after.id}, ${after.symbol}, ${after.name}, ${after.broker}, ${after.currency}, ${after.asset_class}, ${after.quantity},
        ${after.unit_cost}, ${after.manual_price}, ${after.priced_on}::text::date)`;
  }
}

async function locked<T>(sql: Sql, work: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('portfolio'))`;
    return work(tx);
  }) as Promise<T>;
}

export type WriteResult = { event_id: string | null; summary: string; changed: number };

export async function write(sql: Sql, kind: string, plan: (current: Holding[]) => { summary: string; changes: Change[] }): Promise<WriteResult> {
  return locked(sql, async (tx) => {
    const current = await listHoldings(tx);
    const { summary, changes: planned } = plan(current);
    const changes = planned.filter((c) => !(c.before && c.after && sameHolding(c.before, c.after)));
    if (!changes.length) return { event_id: null, summary: "Nothing changed", changed: 0 };
    const keys = new Set(current.map((h) => h.id));
    for (const c of changes) { if (c.before) keys.delete(c.before.id); }
    for (const c of changes) { if (c.after) keys.add(c.after.id); }
    if (keys.size > MAX_HOLDINGS) throw new ApiError(`A portfolio holds at most ${MAX_HOLDINGS} positions.`, 409, "TOO_MANY_HOLDINGS");
    await applyChanges(tx, changes);
    const [event] = await tx`INSERT INTO portfolio_events (kind, summary, changes_json) VALUES (${kind}, ${summary.slice(0, 300)}, ${tx.json(changes as never)}) RETURNING id`;
    return { event_id: String(event.id), summary, changed: changes.length };
  });
}

const missing = () => new ApiError("That holding no longer exists. Reload the page.", 404, "NOT_FOUND");
const clash = (h: Holding) => new ApiError(`You already hold ${h.symbol} at ${h.broker || "no broker"} in ${h.currency}.`, 409, "DUPLICATE_POSITION");

/** A new position, or more of one already held: the average cost is worked out, and stays unknown if either part is. */
export function addHolding(sql: Sql, input: HoldingInput): Promise<WriteResult> {
  return write(sql, "add", (current) => {
    const held = current.find((h) => positionKey(h) === positionKey(input));
    if (!held) return { summary: `Added ${input.quantity} ${input.symbol}`, changes: [{ before: null, after: { id: randomUUID(), ...input } }] };
    const old = parseDecimal(held.quantity)!, added = parseDecimal(input.quantity)!;
    const cost = averageCost(old, held.unit_cost === null ? null : parseDecimal(held.unit_cost), added, input.unit_cost === null ? null : parseDecimal(input.unit_cost));
    const after: Holding = { ...held, quantity: plain(old + added), unit_cost: cost === null ? null : plain(cost),
      manual_price: input.manual_price ?? held.manual_price, priced_on: input.manual_price === null ? held.priced_on : input.priced_on };
    return { summary: `Bought ${input.quantity} more ${input.symbol}`, changes: [{ before: held, after }] };
  });
}

export function editHolding(sql: Sql, id: string, input: HoldingInput): Promise<WriteResult> {
  return write(sql, "edit", (current) => {
    const held = current.find((h) => h.id === id);
    if (!held) throw missing();
    const after = { id, ...input };
    if (current.some((h) => h.id !== id && positionKey(h) === positionKey(after))) throw clash(after);
    return { summary: `Edited ${after.symbol}`, changes: [{ before: held, after }] };
  });
}

export function removeHolding(sql: Sql, id: string): Promise<WriteResult> {
  return write(sql, "remove", (current) => {
    const held = current.find((h) => h.id === id);
    if (!held) throw missing();
    return { summary: `Removed ${held.symbol}`, changes: [{ before: held, after: null }] };
  });
}

/** Sets each listed position to the given state. With `replace`, positions not listed are removed. */
export function setPositions(current: Holding[], rows: Omit<Holding, "id">[], replace = false): Change[] {
  const byKey = new Map(current.map((h) => [positionKey(h), h]));
  const changes: Change[] = rows.map((row) => {
    const held = byKey.get(positionKey(row));
    byKey.delete(positionKey(row));
    return { before: held ?? null, after: { ...row, id: held?.id ?? randomUUID() } };
  });
  return replace ? changes.concat([...byKey.values()].map((h) => ({ before: h, after: null }))) : changes;
}

export type ActivityItem = { id: string; kind: string; summary: string; created_at: string; undone_at: string | null; can_undo: boolean };

export async function listActivity(sql: Sql): Promise<ActivityItem[]> {
  const rows = await sql`SELECT id, kind, summary, created_at, undone_at FROM portfolio_events ORDER BY sequence DESC LIMIT 100`;
  const newest = rows.find((r) => !r.undone_at)?.id;
  return rows.map((r) => ({ id: String(r.id), kind: String(r.kind), summary: String(r.summary), created_at: new Date(r.created_at).toISOString(),
    undone_at: r.undone_at ? new Date(r.undone_at).toISOString() : null, can_undo: r.id === newest }));
}

/** Undoes the newest change that hasn't been undone, and only if nothing it touched has changed since. */
export async function undo(sql: Sql, eventId?: string): Promise<WriteResult> {
  return locked(sql, async (tx) => {
    const [event] = await tx`SELECT id, summary, changes_json FROM portfolio_events WHERE undone_at IS NULL ORDER BY sequence DESC LIMIT 1`;
    if (!event) throw new ApiError("There is nothing to undo.", 404, "NOTHING_TO_UNDO");
    if (eventId && event.id !== eventId) throw new ApiError("Only the newest change can be undone. Undo the newer ones first.", 409, "UNDO_CONFLICT");
    const changes = event.changes_json as Change[];
    const current = await listHoldings(tx);
    const conflict = () => new ApiError("These holdings have changed since that update, so undoing it would overwrite the later change.", 409, "UNDO_CONFLICT");
    const leaving = new Set(changes.flatMap((c) => (c.after ? [c.after.id] : [])));
    for (const { before, after } of changes) {
      if (after) {
        const now = current.find((h) => h.id === after.id);
        if (!now || !sameHolding(now, after)) throw conflict();
      } else if (current.some((h) => h.id === before!.id)) throw conflict();
      if (before && current.some((h) => h.id !== before.id && !leaving.has(h.id) && positionKey(h) === positionKey(before))) throw conflict();
    }
    await applyChanges(tx, changes.map((c) => ({ before: c.after, after: c.before })));
    await tx`UPDATE portfolio_events SET undone_at = NOW() WHERE id = ${event.id}`;
    return { event_id: String(event.id), summary: `Undid: ${event.summary}`, changed: changes.length };
  });
}

export type Snapshot = { day: string; value: string; cost: string | null; holdings: number };

export async function listSnapshots(sql: Sql, currency: string): Promise<Snapshot[]> {
  const rows = await sql`SELECT day::text, value::text, cost::text, holdings FROM portfolio_snapshots WHERE currency = ${currency} ORDER BY day DESC LIMIT 1830`;
  return rows.reverse().map((r) => ({ day: String(r.day), value: String(r.value), cost: text(r.cost), holdings: Number(r.holdings) }));
}

export async function saveSnapshot(sql: Sql, currency: string, snapshot: Snapshot) {
  await sql`
    INSERT INTO portfolio_snapshots (day, currency, value, cost, holdings)
    VALUES (${snapshot.day}::text::date, ${currency}, ${snapshot.value}, ${snapshot.cost}, ${snapshot.holdings})
    ON CONFLICT (day, currency) DO UPDATE SET value = EXCLUDED.value, cost = EXCLUDED.cost, holdings = EXCLUDED.holdings`;
}
