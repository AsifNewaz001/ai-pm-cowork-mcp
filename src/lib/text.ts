// Text helpers shared by the document, feedback and knowledge tools.

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its just me my no not of on or " +
    "our she so than that the their them then there these they this to too us very was we were what when where which who why will with would you your " +
    "about after again all also am any because before being both each few get got more most much need now only other out over same should some such up " +
    "use used using want wants while still even really please thanks thank hi hello"
  ).split(" ")
);

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 80);
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
}

export function contentWords(text: string): string[] {
  return tokenize(text).filter((word) => word.length > 2 && !STOPWORDS.has(word) && !/^\d+$/.test(word));
}

/** True when `phrase` appears in `text` on word boundaries, ignoring case. */
export function containsPhrase(text: string, phrase: string): boolean {
  const escaped = phrase.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  if (!escaped) return false;
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text.toLowerCase());
}

/** Numbers in a sentence, normalised so "1,200" and "1200" compare equal. Keeps a trailing percent sign. */
export function numericTokens(sentence: string): string[] {
  const withoutListMarker = sentence.replace(/^\s*(?:[-*]\s+)?\d+[.)]\s+/, "");
  const tokens = withoutListMarker.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  return [...new Set(tokens.map((token) => token.replace(/,/g, "")))];
}

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = Number(digits[i]);
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

export interface ScrubResult {
  text: string;
  categories: string[];
}

/** Remove emails, payment card numbers and phone numbers from free text before it is quoted. */
export function scrubPii(text: string): ScrubResult {
  const categories = new Set<string>();
  let out = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, () => {
    categories.add("email");
    return "[email]";
  });
  out = out.replace(/\b(?:\d[ -]?){13,19}\b/g, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      categories.add("card_number");
      return "[card number]";
    }
    return match;
  });
  out = out.replace(/(?<![\w-])\+?\(?\d[\d\s().-]{8,}\d(?![\w-])/g, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 10 && digits.length <= 15) {
      categories.add("phone");
      return "[phone]";
    }
    return match;
  });
  return { text: out, categories: [...categories] };
}

/**
 * Most frequent two and three word phrases across a set of texts, counted once per text.
 * A phrase is dropped when most of the texts it appears in are already covered by a phrase kept earlier,
 * so the list names distinct topics instead of overlapping fragments of one sentence.
 */
export function frequentPhrases(texts: string[], minCount = 2, limit = 8): Array<{ phrase: string; count: number }> {
  const where = new Map<string, Set<number>>();
  texts.forEach((text, index) => {
    const words = contentWords(text);
    for (const size of [2, 3]) {
      for (let i = 0; i + size <= words.length; i += 1) {
        const phrase = words.slice(i, i + size).join(" ");
        if (!where.has(phrase)) where.set(phrase, new Set());
        (where.get(phrase) as Set<number>).add(index);
      }
    }
  });
  const ranked = [...where.entries()]
    .filter(([, found]) => found.size >= minCount)
    .sort((a, b) => b[1].size - a[1].size || b[0].length - a[0].length);
  const covered = new Set<number>();
  const kept: Array<{ phrase: string; count: number }> = [];
  for (const [phrase, found] of ranked) {
    const fresh = [...found].filter((index) => !covered.has(index)).length;
    if (fresh < Math.max(minCount, Math.ceil(found.size / 2))) continue;
    kept.push({ phrase, count: found.size });
    found.forEach((index) => covered.add(index));
    if (kept.length >= limit) break;
  }
  return kept;
}
