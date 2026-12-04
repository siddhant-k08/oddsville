import { describe, expect, it } from "vitest";
import { agentCard, interoperableAddress, registrationFile, registrationKey } from "./identity";

const facts = { id: "dev", name: "Dev", job: "Co-baker", ensName: "dev.oddsville.eth", base: "https://town.example", account: "0.0.2", asset: "0.0.429274", price: "0.10 USDC" };

describe("agent identity", () => {
  it("encodes registry addresses as ENSIP-25's example does", () => {
    expect(interoperableAddress(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432")).toBe("0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432");
    expect(registrationKey(7)).toBe("agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e][7]");
  });

  it("points the registration back at the ENS name and states the agent id once known", () => {
    expect(registrationFile(facts).registrations).toEqual([]);
    const file = registrationFile({ ...facts, agentId: 3 });
    expect(file.services).toContainEqual({ name: "ENS", endpoint: "dev.oddsville.eth" });
    expect(file.registrations).toEqual([{ agentId: 3, agentRegistry: "eip155:296:0x8004A818BFB912233c491871b3d84c89A494BD9e" }]);
  });

  it("gives the card every field A2A requires", () => {
    const card = agentCard(facts);
    for (const key of ["name", "description", "supportedInterfaces", "version", "capabilities", "defaultInputModes", "defaultOutputModes", "skills"]) expect(card).toHaveProperty(key);
    expect(card.supportedInterfaces[0]?.protocolBinding).toMatch(/PAY\.md$/);
  });
});
