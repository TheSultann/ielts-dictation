"""Extraction of dictation segments, spelling items, answer items, and distractors."""

from extract.answers import (
    expand_ielts_brackets,
    extract_answer_items,
    locate_answer_window,
    parse_word_limit,
)
from extract.distractors import detect_distractor_in_window, extract_distractors
from extract.segments import build_dictation_segments, is_instruction_text
from extract.spelling import extract_spelling_items

__all__ = [
    "build_dictation_segments",
    "detect_distractor_in_window",
    "expand_ielts_brackets",
    "extract_answer_items",
    "extract_distractors",
    "extract_spelling_items",
    "is_instruction_text",
    "locate_answer_window",
    "parse_word_limit",
]
