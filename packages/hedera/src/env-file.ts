/** Sets one variable in the text of a .env file, leaving every other line as it was. */
export function setEnvValue(text: string, key: string, value: string): string {
  const line = new RegExp(`^${key}=.*$`, "m");
  if (line.test(text)) return text.replace(line, () => `${key}=${value}`);
  return `${text}${text.endsWith("\n") ? "" : "\n"}${key}=${value}\n`;
}
