/**
 * Typed answer matching. Accepts names and aliases in both languages, tolerates typos (about a
 * quarter of a long name), lets generic words such as "castle" or "empire" be left out or
 * mistyped, and rejects answers that are as close or closer to a different entity.
 */

const LETTER_FOLDS: [RegExp, string][] = [
  [/æ/g, "ae"],
  [/ø/g, "o"],
  [/å/g, "aa"],
  [/ß/g, "ss"],
  [/œ/g, "oe"],
  [/ł/g, "l"],
  [/đ/g, "d"],
  [/ı/g, "i"],
];

/** Lowercase, fold Nordic letters, strip diacritics and punctuation, drop a leading "the". */
export function normalizeAnswer(text: string): string {
  let result = text.toLowerCase();
  for (const [pattern, replacement] of LETTER_FOLDS) result = result.replace(pattern, replacement);
  return result
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['’ʻ`´.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "");
}

/** Optimal string alignment distance (Damerau-Levenshtein with adjacent transpositions). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const row = d[i] as number[];
      const prev = d[i - 1] as number[];
      let best = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, ((d[i - 2] as number[])[j - 2] as number) + 1);
      }
      row[j] = best;
    }
  }
  return (d[a.length] as number[])[b.length] as number;
}

/**
 * Typos allowed for a name of this normalized length: none up to 4 letters (Iran, Iraq), then
 * a quarter of the name, at least 1 from 5 letters and at least 2 from 9.
 */
export function typoThreshold(length: number): number {
  if (length <= 4) return 0;
  return Math.max(length <= 8 ? 1 : 2, Math.floor(length / 4));
}

/**
 * Words that say what kind of thing a name is, not which one. A name without them is accepted
 * too ("Neuschwanstein" for Neuschwanstein Castle), when what is left still names one thing.
 */
const GENERIC_WORDS = new Set([
  // English
  "castle",
  "palace",
  "gate",
  "cathedral",
  "church",
  "basilica",
  "temple",
  "mosque",
  "tower",
  "bridge",
  "mount",
  "mountain",
  "mountains",
  "lake",
  "river",
  "sea",
  "ocean",
  "desert",
  "island",
  "islands",
  "empire",
  "dynasty",
  "kingdom",
  "national",
  "park",
  "falls",
  "canal",
  "square",
  "statue",
  "wall",
  "of",
  "city",
  "great",
  // Norwegian
  "slott",
  "slottet",
  "borg",
  "porten",
  "port",
  "katedral",
  "katedralen",
  "kirke",
  "kirken",
  "tempel",
  "tempelet",
  "moske",
  "moskeen",
  "tarn",
  "tarnet",
  "bro",
  "broen",
  "fjell",
  "fjellet",
  "innsjo",
  "innsjoen",
  "elv",
  "elva",
  "elven",
  "havet",
  "hav",
  "orken",
  "orkenen",
  "oy",
  "oya",
  "oyene",
  "riket",
  "rike",
  "dynastiet",
  "kongeriket",
  "nasjonalpark",
  "fossen",
  "kanalen",
  "plassen",
  "statuen",
  "muren",
  "store",
  "av",
]);

/** The name without generic words, or null when that leaves less than four letters. */
export function withoutGenericWords(normalized: string): string | null {
  const kept = normalized.split(" ").filter((word) => !GENERIC_WORDS.has(word));
  const core = kept.join(" ");
  return core !== normalized && core.replace(/ /g, "").length >= 4 ? core : null;
}

/** Something that can be named: a country, a capital, a currency, a language. */
export type Answerable = { id: string; names: readonly string[] };

export type MatchResult =
  | { kind: "exact"; id: string; matched: string }
  | { kind: "typo"; id: string; matched: string; distance: number }
  | { kind: "wrong"; nearestId: string | null };

type Index = { id: string; name: string; normalized: string }[];

/** Every accepted name, and each one without its generic words, normalized. */
export function buildIndex(entities: readonly Answerable[]): Index {
  return entities.flatMap((entity) =>
    [...new Set(entity.names)].flatMap((name) => {
      const normalized = normalizeAnswer(name);
      const core = withoutGenericWords(normalized);
      return [
        { id: entity.id, name, normalized },
        ...(core ? [{ id: entity.id, name, normalized: core }] : []),
      ];
    }),
  );
}

/**
 * Matches typed input against the target's accepted names. Exact matches always win.
 * A typo is accepted when it is within the target name's threshold and strictly closer to the
 * target than to any other entity (Niger vs Nigeria, Austria vs Australia stay wrong). Generic
 * words may be left out of the input or the name ("nauschwanstein" for Neuschwanstein Castle).
 */
export function matchAnswer(input: string, targetId: string, index: Index): MatchResult {
  const typed = normalizeAnswer(input);
  if (typed === "") return { kind: "wrong", nearestId: null };
  const typedCore = withoutGenericWords(typed);
  const forms = typedCore ? [typed, typedCore] : [typed];

  for (const form of forms) {
    const exact = index.filter((entry) => entry.normalized === form);
    if (exact.length === 0) continue;
    const ids = new Set(exact.map((entry) => entry.id));
    const hit = exact.find((entry) => entry.id === targetId);
    // A bare core shared by two things ("Victoria" for a lake and falls) names neither.
    if (hit && ids.size === 1) return { kind: "exact", id: targetId, matched: hit.name };
    if (!hit) return { kind: "wrong", nearestId: exact[0]?.id ?? null };
  }

  let bestTarget: { name: string; distance: number } | null = null;
  let bestOther = Number.POSITIVE_INFINITY;
  for (const entry of index) {
    for (const form of forms) {
      const distance = editDistance(form, entry.normalized);
      if (entry.id === targetId) {
        if (distance > typoThreshold(entry.normalized.length)) continue;
        if (!bestTarget || distance < bestTarget.distance)
          bestTarget = { name: entry.name, distance };
      } else if (distance < bestOther) {
        bestOther = distance;
      }
    }
  }
  if (bestTarget && bestTarget.distance < bestOther) {
    return { kind: "typo", id: targetId, matched: bestTarget.name, distance: bestTarget.distance };
  }
  return { kind: "wrong", nearestId: resolveNearest(typed, index) };
}

/** Nearest entity within edit distance 2 of normalized input, for confusion tracking. */
export function resolveNearest(normalizedInput: string, index: Index): string | null {
  let best: { id: string; distance: number } | null = null;
  for (const entry of index) {
    const distance = editDistance(normalizedInput, entry.normalized);
    if (distance <= 2 && (!best || distance < best.distance)) best = { id: entry.id, distance };
  }
  return best?.id ?? null;
}
