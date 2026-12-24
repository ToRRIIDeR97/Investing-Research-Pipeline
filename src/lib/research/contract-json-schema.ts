import { z } from "zod/v4";

type JsonSchema = Record<string, unknown>;

export function contractJsonSchema(schema: z.ZodType, options: Parameters<typeof z.toJSONSchema>[1]): JsonSchema {
  return normalize(z.toJSONSchema(schema, options)) as JsonSchema;
}

function normalize(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalize);
  if (!node || typeof node !== "object") return node;
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" && Array.isArray(value)) out.anyOf = value.map((type) => ({ type }));
    else out[key === "oneOf" ? "anyOf" : key] = normalize(value);
  }
  return out;
}
