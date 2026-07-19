export interface MatchableItem {
  id: string;
  name: string;
}

export interface ScoredItem {
  id: string;
  name: string;
  score: number;
}

export type MatchStatus = "match" | "ambiguous" | "candidates" | "not_found";

export interface MatchResult {
  status: MatchStatus;
  item?: MatchableItem;
  score?: number;
  candidates?: ScoredItem[];
  detectedSize?: string;
  detectedNegations: string[];
}

const SIZE_WORDS = ["small", "medium", "large", "xl", "personal", "family"];

const STOP_WORDS = new Set([
  "a", "an", "the", "of", "with", "and", "please", "me", "get", "i", "want",
  "like", "can", "have", "order", "one", "two", "three", "some", "gimme",
  "lemme", "add", "for", "to", "extra", "your", "my", "that", "uh", "um",
]);

const SYNONYMS: Record<string, string> = {
  za: "pizza",
  pie: "pizza",
  pop: "soda",
  coke: "cola",
  hoagie: "sub",
  hero: "sub",
  grinder: "sub",
  sammich: "sandwich",
  burg: "burger",
};

const NEGATION_PATTERNS = [
  /\bno\s+([a-z]+)\b/g,
  /\bwithout\s+([a-z]+)\b/g,
  /\bhold the\s+([a-z]+)\b/g,
  /\bminus\s+([a-z]+)\b/g,
];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractNegations(text: string): { text: string; negations: string[] } {
  const negations: string[] = [];
  let result = text;
  for (const pattern of NEGATION_PATTERNS) {
    result = result.replace(pattern, (_match, word: string) => {
      negations.push(word);
      return " ";
    });
  }
  return { text: result.replace(/\s+/g, " ").trim(), negations };
}

function processQuery(raw: string): { tokens: string[]; detectedSize?: string; detectedNegations: string[] } {
  const normalized = normalize(raw);
  const { text: withoutNegations, negations } = extractNegations(normalized);

  const rawTokens = withoutNegations.split(" ").filter(Boolean);
  let detectedSize: string | undefined;
  const tokens: string[] = [];

  for (const rawToken of rawTokens) {
    const token = SYNONYMS[rawToken] ?? rawToken;
    if (SIZE_WORDS.includes(token)) {
      if (!detectedSize) detectedSize = token;
      continue;
    }
    if (STOP_WORDS.has(token)) continue;
    tokens.push(token);
  }

  return { tokens, detectedSize, detectedNegations: negations };
}

function tokenizeName(name: string): string[] {
  return normalize(name).split(" ").filter(Boolean);
}

/** Small Levenshtein distance; caller should early-exit on large length differences. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
    }
  }
  return dp[m]![n]!;
}

function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1.0;

  const lenDiff = Math.abs(a.length - b.length);
  if (lenDiff <= 3) {
    const dist = levenshtein(a, b);
    const minLen = Math.min(a.length, b.length);
    if (dist === 1 && minLen >= 4) return 0.85;
    if (dist === 2 && minLen >= 6) return 0.8;
  }

  const minLen = Math.min(a.length, b.length);
  if (minLen >= 3 && (a.startsWith(b) || b.startsWith(a))) return 0.7;

  return 0;
}

function bestSimilarity(token: string, others: string[]): number {
  let best = 0;
  for (const other of others) {
    const sim = tokenSimilarity(token, other);
    if (sim > best) best = sim;
  }
  return best;
}

export function matchMenuItem(raw: string, items: MatchableItem[]): MatchResult {
  const { tokens: queryTokens, detectedSize, detectedNegations } = processQuery(raw);

  const scored: ScoredItem[] = items.map((item) => {
    const nameTokens = tokenizeName(item.name);
    if (nameTokens.length === 0 || queryTokens.length === 0) {
      return { id: item.id, name: item.name, score: 0 };
    }

    const nameCoverage =
      nameTokens.reduce((sum, t) => sum + bestSimilarity(t, queryTokens), 0) / nameTokens.length;
    const queryCoverage =
      queryTokens.reduce((sum, t) => sum + bestSimilarity(t, nameTokens), 0) / queryTokens.length;

    // Weighted so a query that names only the distinguishing words of an item
    // (e.g. "meat lovers" for "Meat Lovers Pizza") still scores confidently,
    // while extra descriptive words in the query (toppings, filler that slips
    // past the stop-word list) don't get averaged away from the name match.
    const score = Math.round(100 * (0.75 * queryCoverage + 0.25 * nameCoverage));
    return { id: item.id, name: item.name, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const top = scored[0];
  const second = scored[1];

  if (!top || top.score < 45) {
    return { status: "not_found", detectedSize, detectedNegations };
  }

  if (top.score >= 70) {
    if (second && second.score >= 70 && top.score - second.score <= 12) {
      return {
        status: "ambiguous",
        candidates: scored.slice(0, 2),
        score: top.score,
        detectedSize,
        detectedNegations,
      };
    }
    return {
      status: "match",
      item: { id: top.id, name: top.name },
      score: top.score,
      detectedSize,
      detectedNegations,
    };
  }

  return {
    status: "candidates",
    candidates: scored.slice(0, 3),
    score: top.score,
    detectedSize,
    detectedNegations,
  };
}
