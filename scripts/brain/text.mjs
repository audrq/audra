// Turns text into comparable words. Offsets always refer to the original text.

// Letters, digits and marks, joined by underscores inside the word only, so __bold__ gives bold.
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:_+[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;
// Where a name such as plan_gate, planGate or HTMLPage splits. The lookaheads come first to keep long runs of marks fast.
const BREAK = /_+|(?=\p{Lu})(?<=[\p{Ll}\p{N}]\p{M}*)|(?=\p{Lu}\p{M}*\p{Ll})(?<=\p{Lu}\p{M}*)/gu;

/** Makes case, accents and the Turkish dotted and dotless i equal. The length may change. */
export const fold = text => text.replace(/ı/g, "i").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Lists the folded words as { word, start, end }, where text.slice(start, end) is the original.
 * A compound name comes first as a whole and then as its parts, so entries can overlap.
 */
export function words(text) {
  const found = [];
  const add = (start, end) => found.push({ word: fold(text.slice(start, end)), start, end });
  for (const { 0: whole, index } of text.matchAll(WORD)) {
    add(index, index + whole.length);
    const breaks = [...whole.matchAll(BREAK)];
    if (!breaks.length) continue;
    let from = 0;
    for (const at of [...breaks, { 0: "", index: whole.length }]) {
      // Single characters, as in iPhone, would only add noise.
      if (at.index - from > 1) add(index + from, index + at.index);
      from = at.index + at[0].length;
    }
  }
  return found;
}
