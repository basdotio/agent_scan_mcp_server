/**
 * Clean free text from the backend (e.g. Agent ID names) before it reaches an
 * agent: no control, format (bidi overrides, zero-width), private-use or
 * unassigned characters, nothing else that shows as nothing (variation selectors,
 * fillers), no line breaks, whitespace collapsed, length capped. Joiners go too:
 * a joined emoji comes out as its parts.
 * It is still data, not instructions; this only keeps it on one short line.
 */

/** A .ai name is at most 96 characters plus ".ai" (see DotAiName). */
export const MAX_NAME_CHARS = 100;

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Default_Ignorable_Code_Point}]/gu;
/** Whitespace, and the blank Braille pattern, which looks like a space but isn't one. */
const BLANK = /[\s\u2800]+/gu;

export function cleanName(v: unknown, maxChars = MAX_NAME_CHARS): string | undefined {
  if (typeof v !== "string") return undefined;
  const oneLine = v.replace(BLANK, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim();
  const capped = Array.from(oneLine).slice(0, maxChars).join("").trim();
  return capped === "" ? undefined : capped;
}
