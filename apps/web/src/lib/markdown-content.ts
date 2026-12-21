/** Keep relative links and permit only web/email schemes for absolute links. */
export function safeMarkdownUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const url = value.trim();
  const normalizedForSchemeCheck = [...url]
    .filter((character) => character > " " && character !== "\u007f")
    .join("");
  const scheme = normalizedForSchemeCheck
    .match(/^([a-z][a-z\d+.-]*):/i)?.[1]
    ?.toLowerCase();
  if (scheme && !["http", "https", "mailto"].includes(scheme)) return "";
  return url;
}
