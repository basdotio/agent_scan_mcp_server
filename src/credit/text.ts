/**
 * Clean free text from the backend (e.g. Agent ID names) before it reaches an
 * agent: no control, format (bidi overrides, zero-width), private-use or
 * unassigned characters, nothing else that shows as nothing (variation selectors,
 * fillers), no line breaks, whitespace collapsed, length capped. Emoji stay whole.
 * It is still data, not instructions; this only keeps it on one short line.
 */

/** A .ai name is at most 96 characters plus ".ai" (see DotAiName). */
export const MAX_NAME_CHARS = 100;
/** Stands for hidden characters in a name: without them "bin<filler>ance.ai" would read as another agent's name. */
export const HIDDEN_MARK = "\uFFFD";

const PICTOGRAPH = String.raw`\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?`;
/** An emoji with the joiners and selectors that belong to it (group 1), or a run of hidden characters. */
const EMOJI_OR_HIDDEN = new RegExp(
  String.raw`(${PICTOGRAPH}(?:\u200D${PICTOGRAPH})*|[0-9#*]\uFE0F?\u20E3)` +
    String.raw`|[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Default_Ignorable_Code_Point}]+`,
  "gu",
);
/** Whitespace, and the blank Braille pattern, which looks like a space but isn't one. */
const BLANK = /[\s\u2800]+/gu;

function clean(v: unknown, maxChars: number, mark: string): string | undefined {
  if (typeof v !== "string") return undefined;
  const oneLine = v
    .replace(BLANK, " ")
    .replace(EMOJI_OR_HIDDEN, (_, emoji: string | undefined) => emoji ?? mark)
    .replace(/ {2,}/g, " ")
    .trim();
  const capped = Array.from(oneLine).slice(0, maxChars).join("").trim();
  return capped === "" ? undefined : capped;
}

/** Free text: hidden characters are dropped. */
export function cleanText(v: unknown, maxChars: number): string | undefined {
  return clean(v, maxChars, "");
}

/** A name or label, which others may compare or look up: hidden characters are shown as HIDDEN_MARK, unless there is nothing else. */
export function cleanName(v: unknown, maxChars = MAX_NAME_CHARS): string | undefined {
  const name = clean(v, maxChars, HIDDEN_MARK);
  return name?.replaceAll(HIDDEN_MARK, "").trim() === "" ? undefined : name;
}
