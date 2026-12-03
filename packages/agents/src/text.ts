const LONG_DASH = new RegExp(`\\s*${String.fromCharCode(0x2014)}\\s*`, "g");

/** Town copy never uses long dashes, whatever a model writes. */
export const plainText = (text: string): string => text.replace(LONG_DASH, ", ");
