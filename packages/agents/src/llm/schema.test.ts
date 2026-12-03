import { TownAction } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toModelSchema } from "./schema";

describe("toModelSchema", () => {
  const text = JSON.stringify(toModelSchema(z.object({ action: TownAction })));

  it("uses anyOf and enum, which the models enforce", () => {
    expect(text).toContain('"anyOf"');
    expect(text).toContain('"enum":["move"]');
    expect(text).not.toContain('"oneOf"');
    expect(text).not.toContain('"const"');
  });

  it("drops keywords the models do not support", () => {
    for (const keyword of ["$schema", "pattern", "minLength", "maxLength", "exclusiveMinimum"]) {
      expect(text).not.toContain(`"${keyword}"`);
    }
  });

  it("keeps properties that happen to share a keyword's name", () => {
    const schema = toModelSchema(z.object({ pattern: z.string(), const: z.string() }));
    expect(schema).toMatchObject({ properties: { pattern: { type: "string" }, const: { type: "string" } } });
  });
});
