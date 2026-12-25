"""Automated QA checks and repair for aligned segments and word timestamps."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field

from align.types import AlignedSegment, AlignedWord


@dataclass(frozen=True, slots=True)
class QaRepairConfig:
    """Thresholds enforced by automated alignment QA."""

    min_token_sec: float = 0.04
    min_segment_sec: float = 0.15
    max_segment_sec: float = 15.0


@dataclass(slots=True)
class QaReport:
    """Summary of automated QA repairs applied before export."""

    fixed_inverted: int = 0
    fixed_zero_duration: int = 0
    fixed_short_tokens: int = 0
    split_long_segments: int = 0
    clamped_bounds: int = 0
    dropped_empty: int = 0
    warnings: list[str] = field(default_factory=list)


def _repair_tokens(
    tokens: Sequence[AlignedWord],
    seg_start: float,
    seg_end: float,
    audio_duration_sec: float,
    cfg: QaRepairConfig,
    report: QaReport,
) -> list[AlignedWord]:
    repaired: list[AlignedWord] = []
    min_tok = cfg.min_token_sec
    cursor = max(0.0, min(seg_start, audio_duration_sec))

    raw_tokens = [t for t in tokens if t.text.strip()]
    for idx, tok in enumerate(raw_tokens):
        s = float(tok.start)
        e = float(tok.end)

        if e < s:
            s, e = e, s
            report.fixed_inverted += 1
        elif e == s:
            e = s + min_tok
            report.fixed_zero_duration += 1

        if s < 0.0:
            s = 0.0
            report.clamped_bounds += 1
        if e > audio_duration_sec:
            e = audio_duration_sec
            report.clamped_bounds += 1

        if s < cursor:
            shift = cursor - s
            s = cursor
            e = max(e, s + min_tok)
            if shift > 0.001:
                report.clamped_bounds += 1

        if (e - s) < min_tok:
            e = s + min_tok
            report.fixed_short_tokens += 1

        if e > audio_duration_sec:
            e = audio_duration_sec
            # Pull start back slightly if near EOF so end > start holds strictly.
            if e <= s:
                remaining = len(raw_tokens) - idx
                s = max(0.0, e - min_tok * remaining)
                if repaired and s < repaired[-1].end:
                    # Compress prior tokens cleanly within remaining tail.
                    s = max(0.0, e - 0.01)
                report.clamped_bounds += 1

        repaired.append(
            AlignedWord(
                text=tok.text.strip(),
                start=round(s, 3),
                end=round(max(e, s + 0.005), 3),
                alternates=list(tok.alternates),
            )
        )
        cursor = repaired[-1].end

    if repaired:
        needs_tail_rescale = repaired[-1].end > audio_duration_sec or any(
            repaired[i].start < repaired[i - 1].end for i in range(1, len(repaired))
        )
        if needs_tail_rescale:
            min_span = 0.005 * len(repaired)
            scale_start = min(repaired[0].start, max(0.0, audio_duration_sec - min_span))
            span = max(min_span, audio_duration_sec - scale_start)
            step = span / len(repaired)
            for i, tok in enumerate(repaired):
                tok_start = round(scale_start + i * step, 3)
                tok_end = (
                    round(audio_duration_sec, 3)
                    if i == len(repaired) - 1
                    else round(scale_start + (i + 1) * step, 3)
                )
                if tok_end <= tok_start:
                    tok_end = round(min(audio_duration_sec, tok_start + 0.005), 3)
                tok.start = tok_start
                tok.end = tok_end

    return repaired


def _find_split_index(tokens: Sequence[AlignedWord], max_segment_sec: float) -> int:
    """Choose best token index to split an oversized segment (> max_segment_sec)."""
    n = len(tokens)
    if n <= 1:
        return 1

    seg_start = tokens[0].start
    # Candidates whose prefix stays <= max_segment_sec (at least 1 token).
    valid_indices = [
        i for i in range(1, n) if (tokens[i - 1].end - seg_start) <= max_segment_sec
    ]
    if not valid_indices:
        return max(1, n // 2)

    # Prefer clause/sentence punctuation near the midpoint of valid prefix.
    mid = valid_indices[len(valid_indices) // 2]
    best_idx = valid_indices[-1]
    best_score = -1.0
    for i in valid_indices:
        prev_tok = tokens[i - 1]
        pause = max(0.0, tokens[i].start - prev_tok.end)
        punct_bonus = 0.0
        if prev_tok.text.endswith((".", "?", "!")):
            punct_bonus = 2.0
        elif prev_tok.text.endswith((",", ";", ":")):
            punct_bonus = 1.0
        balance_bonus = 1.0 - abs(i - mid) / max(1.0, float(n))
        score = pause + punct_bonus + 0.25 * balance_bonus
        if score > best_score:
            best_score = score
            best_idx = i
    return best_idx


def _split_long_segment(
    seg: AlignedSegment,
    cfg: QaRepairConfig,
    report: QaReport,
) -> list[AlignedSegment]:
    if (seg.end - seg.start) <= cfg.max_segment_sec or len(seg.tokens) <= 1:
        if (seg.end - seg.start) > cfg.max_segment_sec:
            report.warnings.append(
                f"Segment '{seg.display_text[:30]}' exceeds {cfg.max_segment_sec}s with 1 token."
            )
        return [seg]

    report.split_long_segments += 1
    queue: list[AlignedSegment] = [seg]
    finished: list[AlignedSegment] = []

    while queue:
        current = queue.pop(0)
        if (current.end - current.start) <= cfg.max_segment_sec or len(current.tokens) <= 1:
            finished.append(current)
            continue

        split_at = _find_split_index(current.tokens, cfg.max_segment_sec)
        left_tokens = current.tokens[:split_at]
        right_tokens = current.tokens[split_at:]

        left_start = (
            left_tokens[0].start
            if (left_tokens[-1].end - current.start) > cfg.max_segment_sec
            else min(current.start, left_tokens[0].start)
        )
        right_end = (
            right_tokens[-1].end
            if (current.end - right_tokens[0].start) > cfg.max_segment_sec
            else max(current.end, right_tokens[-1].end)
        )

        left_seg = AlignedSegment(
            index=current.index,
            speaker=current.speaker,
            is_instruction=current.is_instruction,
            start=round(left_start, 3),
            end=round(left_tokens[-1].end, 3),
            display_text=" ".join(t.text for t in left_tokens),
            tokens=left_tokens,
            spoken_text=current.spoken_text,
        )
        right_seg = AlignedSegment(
            index=current.index,
            speaker=current.speaker,
            is_instruction=current.is_instruction,
            start=round(right_tokens[0].start, 3),
            end=round(right_end, 3),
            display_text=" ".join(t.text for t in right_tokens),
            tokens=right_tokens,
            spoken_text=current.spoken_text,
        )
        queue.insert(0, right_seg)
        queue.insert(0, left_seg)

    return finished


def repair_segments(
    segments: Sequence[AlignedSegment],
    audio_duration_sec: float,
    config: QaRepairConfig | None = None,
) -> tuple[list[AlignedSegment], QaReport]:
    """Repair inverted/zero-duration spans, short tokens, bounds, and >15s segments."""
    if audio_duration_sec <= 0:
        raise ValueError(f"audio_duration_sec must be > 0, got {audio_duration_sec}")

    cfg = config or QaRepairConfig()
    report = QaReport()
    repaired_list: list[AlignedSegment] = []

    for seg in segments:
        display_text = " ".join(seg.display_text.split())
        if not display_text:
            report.dropped_empty += 1
            continue

        s = float(seg.start)
        e = float(seg.end)
        if e < s:
            s, e = e, s
            report.fixed_inverted += 1

        if s < 0.0:
            s = 0.0
            report.clamped_bounds += 1
        elif s > audio_duration_sec:
            s = max(0.0, audio_duration_sec - cfg.min_segment_sec)
            report.clamped_bounds += 1
        if e > audio_duration_sec:
            e = audio_duration_sec
            report.clamped_bounds += 1
        elif e < 0.0:
            e = min(audio_duration_sec, cfg.min_segment_sec)
            report.clamped_bounds += 1

        if e <= s:
            e = min(audio_duration_sec, s + cfg.min_segment_sec)
            if e <= s:
                s = max(0.0, e - cfg.min_segment_sec)
            report.fixed_zero_duration += 1

        tokens = seg.tokens
        if not tokens:
            words = display_text.split()
            step = max(cfg.min_token_sec, (e - s) / max(1, len(words)))
            tokens = [
                AlignedWord(
                    text=w,
                    start=round(s + i * step, 3),
                    end=round(s + (i + 1) * step, 3),
                )
                for i, w in enumerate(words)
            ]

        clean_tokens = _repair_tokens(tokens, s, e, audio_duration_sec, cfg, report)
        if not clean_tokens:
            report.dropped_empty += 1
            continue

        seg_start = round(max(0.0, min(s, clean_tokens[0].start)), 3)
        seg_end = round(min(audio_duration_sec, max(e, clean_tokens[-1].end)), 3)
        if (
            (seg_end - seg_start) < cfg.min_segment_sec
            and audio_duration_sec >= cfg.min_segment_sec
        ):
            seg_end = round(min(audio_duration_sec, seg_start + cfg.min_segment_sec), 3)
            if seg_end <= seg_start:
                seg_start = round(max(0.0, seg_end - cfg.min_segment_sec), 3)

        fixed_seg = AlignedSegment(
            index=seg.index,
            speaker=seg.speaker.strip() or "A",
            is_instruction=seg.is_instruction,
            start=seg_start,
            end=max(seg_end, round(seg_start + 0.01, 3)),
            display_text=display_text,
            tokens=clean_tokens,
            spoken_text=seg.spoken_text,
        )
        repaired_list.extend(_split_long_segment(fixed_seg, cfg, report))

    for new_idx, item in enumerate(repaired_list, start=1):
        item.index = new_idx

    return repaired_list, report
