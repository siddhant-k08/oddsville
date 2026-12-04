import { describe, expect, it } from "vitest";
import { Deployment } from "./deployment";
import { directoryOf } from "./directory";

const wallet = `0x${"a".repeat(40)}`;

describe("the town's directory", () => {
  it("lists residents with a finished name who still live in town", () => {
    const deployment = Deployment.parse({
      parent: "oddsville.eth",
      residents: {
        mara: { wallet, subname: true, granted: true },
        half: { wallet, subname: true, granted: false },
        gone: { wallet, subname: true, granted: true, movedAway: true },
        ada: { wallet, subname: true, granted: true },
      },
    });
    expect(directoryOf(deployment)).toEqual(["mara", "ada"]);
  });
});
