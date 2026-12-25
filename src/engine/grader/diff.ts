import type { CharDiffSpan } from "./types";

function getCell(matrix: number[][], row: number, col: number): number {
  const rowArr = matrix[row];
  if (rowArr === undefined) {
    return 0;
  }
  return rowArr[col] ?? 0;
}

function setCell(matrix: number[][], row: number, col: number, value: number): void {
  const rowArr = matrix[row];
  if (rowArr !== undefined) {
    rowArr[col] = value;
  }
}

export function levenshteinDistance(a: string, b: string): number {
  const charsA = Array.from(a);
  const charsB = Array.from(b);
  const n = charsA.length;
  const m = charsB.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => 0)
  );

  for (let i = 0; i <= n; i += 1) {
    setCell(dp, i, 0, i);
  }
  for (let j = 0; j <= m; j += 1) {
    setCell(dp, 0, j, j);
  }

  for (let i = 1; i <= n; i += 1) {
    const charA = charsA[i - 1];
    for (let j = 1; j <= m; j += 1) {
      const charB = charsB[j - 1];
      const cost = charA === charB ? 0 : 1;
      const delCost = getCell(dp, i - 1, j) + 1;
      const insCost = getCell(dp, i, j - 1) + 1;
      const subCost = getCell(dp, i - 1, j - 1) + cost;
      setCell(dp, i, j, Math.min(delCost, insCost, subCost));
    }
  }

  return getCell(dp, n, m);
}

/**
 * Computes a minimal character-level diff from `expected` to `actual`.
 * - `equal`: characters present in both
 * - `removed`: expected characters missed or replaced by the learner
 * - `added`: extra/wrong characters typed by the learner
 */
export function diffChars(expected: string, actual: string): CharDiffSpan[] {
  const charsExp = Array.from(expected);
  const charsAct = Array.from(actual);
  const n = charsExp.length;
  const m = charsAct.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => 0)
  );

  for (let i = 0; i <= n; i += 1) {
    setCell(dp, i, 0, i);
  }
  for (let j = 0; j <= m; j += 1) {
    setCell(dp, 0, j, j);
  }

  for (let i = 1; i <= n; i += 1) {
    const expChar = charsExp[i - 1];
    for (let j = 1; j <= m; j += 1) {
      const actChar = charsAct[j - 1];
      if (expChar === actChar) {
        setCell(dp, i, j, getCell(dp, i - 1, j - 1));
      } else {
        const delCost = getCell(dp, i - 1, j) + 1;
        const insCost = getCell(dp, i, j - 1) + 1;
        const subCost = getCell(dp, i - 1, j - 1) + 1;
        setCell(dp, i, j, Math.min(delCost, insCost, subCost));
      }
    }
  }

  const rawOps: CharDiffSpan[] = [];
  let i = n;
  let j = m;

  while (i > 0 || j > 0) {
    const expChar = i > 0 ? charsExp[i - 1] : undefined;
    const actChar = j > 0 ? charsAct[j - 1] : undefined;

    if (i > 0 && j > 0 && expChar === actChar && expChar !== undefined) {
      rawOps.push({ type: "equal", text: expChar });
      i -= 1;
      j -= 1;
      continue;
    }

    const current = getCell(dp, i, j);
    if (i > 0 && j > 0 && current === getCell(dp, i - 1, j - 1) + 1 && expChar && actChar) {
      rawOps.push({ type: "added", text: actChar });
      rawOps.push({ type: "removed", text: expChar });
      i -= 1;
      j -= 1;
    } else if (i > 0 && current === getCell(dp, i - 1, j) + 1 && expChar) {
      rawOps.push({ type: "removed", text: expChar });
      i -= 1;
    } else if (j > 0 && actChar) {
      rawOps.push({ type: "added", text: actChar });
      j -= 1;
    } else {
      break;
    }
  }

  rawOps.reverse();

  const merged: CharDiffSpan[] = [];
  for (const op of rawOps) {
    const prev = merged[merged.length - 1];
    if (prev !== undefined && prev.type === op.type) {
      prev.text += op.text;
    } else {
      merged.push({ type: op.type, text: op.text });
    }
  }
  return merged;
}

export function findClosestAnswer(
  userInput: string,
  candidates: readonly string[]
): string {
  const first = candidates[0] ?? "";
  if (candidates.length <= 1) {
    return first;
  }

  const normInput = userInput.trim().toLowerCase();
  let best = first;
  let bestDist = levenshteinDistance(normInput, first.toLowerCase());

  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (candidate === undefined) {
      continue;
    }
    const dist = levenshteinDistance(normInput, candidate.toLowerCase());
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }

  return best;
}
