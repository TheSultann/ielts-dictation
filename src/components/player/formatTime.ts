/**
 * Formats a duration in seconds as `mm:ss`.
 * Negative or non-finite inputs safely return `"00:00"`.
 */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "00:00";
  }

  const totalSeconds = Math.floor(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function buildFallbackBars(bucketCount: number): number[] {
  const bars: number[] = [];
  for (let i = 0; i < bucketCount; i += 1) {
    const wave = 0.25 + 0.35 * Math.abs(Math.sin(i * 0.45 + 0.4));
    bars.push(Math.round(wave * 1000) / 1000);
  }
  return bars;
}

/**
 * Deterministically downsamples waveform peaks into `bucketCount` normalized bars in `[0, 1]`.
 * Returns clean deterministic fallback bars when `peaks` is empty or contains no finite values.
 */
export function downsamplePeaks(
  peaks: readonly number[],
  bucketCount: number
): number[] {
  if (!Number.isFinite(bucketCount) || bucketCount <= 0) {
    return [];
  }

  const count = Math.floor(bucketCount);
  if (count <= 0) {
    return [];
  }

  if (peaks.length === 0) {
    return buildFallbackBars(count);
  }

  let maxRaw = 0;
  let hasFinite = false;

  for (let i = 0; i < peaks.length; i += 1) {
    const raw = peaks[i];
    if (raw !== undefined && Number.isFinite(raw)) {
      hasFinite = true;
      const abs = Math.abs(raw);
      if (abs > maxRaw) {
        maxRaw = abs;
      }
    }
  }

  if (!hasFinite) {
    return buildFallbackBars(count);
  }

  const scale = maxRaw > 1 ? 1 / maxRaw : 1;
  const result: number[] = [];
  const total = peaks.length;

  for (let i = 0; i < count; i += 1) {
    const startIdx = Math.floor((i * total) / count);
    const nextBoundary = Math.floor(((i + 1) * total) / count);
    const endIdx = Math.min(total, Math.max(startIdx + 1, nextBoundary));

    let bucketMax = 0;
    for (let j = startIdx; j < endIdx; j += 1) {
      const raw = peaks[j];
      if (raw !== undefined && Number.isFinite(raw)) {
        const normalized = Math.min(1, Math.max(0, Math.abs(raw) * scale));
        if (normalized > bucketMax) {
          bucketMax = normalized;
        }
      }
    }

    result.push(Math.round(bucketMax * 10000) / 10000);
  }

  return result;
}

/**
 * Maps a normalized scrub click ratio `[0, 1]` onto `[clipStart, Math.max(clipStart, clipEnd - 0.05)]`.
 */
export function computeScrubTargetTime(
  ratio: number,
  clipStart: number,
  clipEnd: number
): number {
  const safeStart = Number.isFinite(clipStart) ? Math.max(0, clipStart) : 0;
  const safeEnd = Number.isFinite(clipEnd) ? Math.max(safeStart, clipEnd) : safeStart;
  const maxTarget = Math.max(safeStart, safeEnd - 0.05);
  const clampedRatio = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;

  return safeStart + clampedRatio * (maxTarget - safeStart);
}
