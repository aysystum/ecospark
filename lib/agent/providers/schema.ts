import "server-only";

import { z } from "zod";

/**
 * JSON Schema for provider payloads, generated from the zod schemas that
 * also validate every model output on the way back in — one source of truth.
 */

/** Tool input schema: zod's output minus the $schema marker. Constraints stay (they guide the model). */
export function toolInputSchema(schema: z.ZodType): Record<string, unknown> {
  const json = { ...(z.toJSONSchema(schema) as Record<string, unknown>) };
  delete json.$schema;
  return json;
}

/** Plain JSON Schema for a JSON-output request. */
export function jsonOutputSchema(schema: z.ZodType): Record<string, unknown> {
  return toolInputSchema(schema);
}

/**
 * Structured outputs accept a subset of JSON Schema: no numeric or string
 * length constraints, no complex array constraints. Those keywords are
 * removed from the request; the zod schema still enforces them on the result.
 */
const UNSUPPORTED = new Set([
  "$schema",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "uniqueItems",
  "pattern",
  "default",
  "examples",
]);

export function structuredOutputSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return strip(schema) as Record<string, unknown>;
}

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (UNSUPPORTED.has(key)) continue;
    if ((key === "properties" || key === "$defs" || key === "definitions") && value && typeof value === "object" && !Array.isArray(value)) {
      // Keys here are property names, not keywords: keep every one.
      const mapped: Record<string, unknown> = {};
      for (const [name, sub] of Object.entries(value as Record<string, unknown>)) mapped[name] = strip(sub);
      out[key] = mapped;
    } else {
      out[key] = strip(value);
    }
  }
  return out;
}

/**
 * Pulls the first JSON object out of model text: tolerates code fences and
 * prose around it, which providers without structured outputs often add.
 */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to scanning.
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      // Fall through to brace matching.
    }
  }
  const start = trimmed.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(trimmed.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
