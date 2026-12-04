/**
 * Clean free text from the backend (e.g. Agent ID names) before it reaches an
 * agent: no control, format (bidi overrides, zero-width), private-use or
 * unassigned characters, no line breaks, whitespace collapsed, length capped.
 * It is still data, not instructions; this only keeps it on one short line.
 */

/** A .ai name is at most 96 characters plus ".ai" (see DotAiName). */
export const MAX_NAME_CHARS = 100;

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}]/gu;

export function cleanName(v: unknown, maxChars = MAX_NAME_CHARS): string | undefined {
  if (typeof v !== "string") return undefined;
  const oneLine = v.replace(/\s+/gu, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim();
  const capped = Array.from(oneLine).slice(0, maxChars).join("").trim();
  return capped === "" ? undefined : capped;
}
