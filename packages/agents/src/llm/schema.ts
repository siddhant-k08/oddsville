import { z } from "zod";

const UNSUPPORTED = new Set(["$schema", "pattern", "minLength", "maxLength", "exclusiveMinimum", "exclusiveMaximum"]);
/** Keys whose children are names chosen by us, not JSON Schema keywords. */
const NAME_MAPS = new Set(["properties", "$defs"]);

function rewrite(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewrite);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED.has(key)) continue;
    if (NAME_MAPS.has(key)) {
      out[key] = Object.fromEntries(Object.entries(value as object).map(([name, child]) => [name, rewrite(child)]));
    } else if (key === "oneOf") out.anyOf = rewrite(value);
    else if (key === "const") out.enum = [value];
    else out[key] = rewrite(value);
  }
  return out;
}

/**
 * JSON Schema in the form models actually enforce: with `oneOf` and `const` they invented
 * action types. The reply is still parsed with zod, so dropped limits are checked there.
 */
export const toModelSchema = (schema: z.ZodType): unknown => rewrite(z.toJSONSchema(schema));
