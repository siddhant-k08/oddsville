/** Words a visitor's name may not contain. Matched on letters only, so spacing and symbols do not hide them. */
const BLOCKED = [
  "fuck", "shit", "cunt", "bitch", "nigg", "fag", "retard", "whore", "slut", "rape", "nazi", "hitler", "porn",
  "penis", "vagina", "dick", "cock", "pussy", "asshole", "kike", "spic", "chink", "tranny",
];

export const isBlocked = (text: string): boolean => {
  const letters = text.toLowerCase().replace(/[^a-z]/g, "");
  return BLOCKED.some((word) => letters.includes(word));
};

export type NameCheck = { ok: true; name: string } | { ok: false; reason: string };

/** A display name: 2 to 20 letters, digits, spaces, dots, dashes or underscores, nothing rude. */
export function checkName(raw: string): NameCheck {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 20) return { ok: false, reason: "Use 2 to 20 characters." };
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(name)) return { ok: false, reason: "Use letters, digits, spaces, dots or dashes." };
  if (isBlocked(name)) return { ok: false, reason: "Pick another name." };
  return { ok: true, name };
}

/** What a guest is called until they choose. */
export const guestName = (address: string) => `Guest ${address.slice(2, 6).toLowerCase()}`;
