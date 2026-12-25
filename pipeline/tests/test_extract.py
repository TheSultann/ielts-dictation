"""Tests for segment, spelling, answer-only (bracket expansion & word limits), and distractors."""

from __future__ import annotations

import pytest

from align import AlignedSegment, AlignedWord
from extract import (
    build_dictation_segments,
    expand_ielts_brackets,
    extract_answer_items,
    extract_distractors,
    extract_spelling_items,
    is_instruction_text,
    parse_word_limit,
)


def _seg(
    index: int,
    speaker: str,
    start: float,
    end: float,
    text: str,
    is_instruction: bool = False,
) -> AlignedSegment:
    words = text.split()
    step = (end - start) / max(1, len(words))
    tokens = [
        AlignedWord(
            text=w,
            start=round(start + i * step, 3),
            end=round(start + (i + 1) * step, 3),
        )
        for i, w in enumerate(words)
    ]
    return AlignedSegment(
        index=index,
        speaker=speaker,
        is_instruction=is_instruction,
        start=start,
        end=end,
        display_text=text,
        tokens=tokens,
    )


def test_instruction_detection_and_dictation_segments() -> None:
    assert is_instruction_text("You will hear a telephone conversation.", "A") is True
    assert is_instruction_text("Now listen carefully and answer questions 1 to 5.", "A") is True
    assert is_instruction_text("Hello, I'd like to book a tour.", "Narrator") is True
    assert is_instruction_text("Altogether the park covers 170 acres.", "A") is False

    segs = [
        _seg(1, "Narrator", 0.5, 4.0, "You will hear a conversation."),
        _seg(2, "A", 5.0, 8.0, "Altogether the park covers 170 acres."),
    ]
    built = build_dictation_segments(segs)
    assert built[0]["isInstruction"] is True
    assert built[1]["isInstruction"] is False
    assert built[1]["index"] == 2


def test_extract_real_ielts_spelling_items() -> None:
    segs = [
        _seg(1, "Narrator", 0.5, 5.0, "First, you have some time to look at questions 1 to 5."),
        _seg(2, "A", 10.0, 14.0, "My surname is Caulfield, that's C-A-U-L-F-I-E-L-D."),
        _seg(3, "A", 15.0, 18.5, "The postcode is SW1A 1AA."),
        _seg(4, "A", 19.0, 23.0, "You can call my mobile on 07741 290184."),
        _seg(5, "B", 24.0, 27.0, "Cost per child is £4.95."),
        _seg(6, "B", 28.0, 31.0, "We open on 14th May at 9:30 am."),
        _seg(7, "B", 32.0, 35.0, "Your booking reference is AB-124."),
        _seg(8, "B", 36.0, 39.0, "Doors close at 9:10 pm."),
    ]
    items = extract_spelling_items(segs, duration_sec=40.0)
    by_kind = {item["kind"]: item for item in items}
    time_items = [item for item in items if item["kind"] == "time"]
    assert [t["answer"] for t in time_items] == ["9:30 am", "9:10 pm"]

    assert "name" in by_kind
    assert by_kind["name"]["answer"] == "Caulfield"
    assert by_kind["name"]["prompt"] == "Surname"

    assert by_kind["postcode"]["answer"] == "SW1A 1AA"
    assert "SW1A1AA" in by_kind["postcode"]["acceptedAnswers"]

    assert by_kind["phone"]["answer"] == "07741 290184"
    assert "07741290184" in by_kind["phone"]["acceptedAnswers"]

    assert by_kind["price"]["answer"] == "£4.95"
    assert "4.95" in by_kind["price"]["acceptedAnswers"]

    assert by_kind["date"]["answer"] == "14th May"
    assert "14 May" in by_kind["date"]["acceptedAnswers"]

    assert time_items[0]["answer"] == "9:30 am"
    assert by_kind["code"]["answer"] == "AB-124"

    # Non-overlapping span tracking must not skip 140 when £1400 is in the same sentence,
    # and 21st May must not emit '21th May'. International +44 phone numbers must preserve '+'.
    extra_segs = [
        _seg(1, "A", 1.0, 4.0, "Ticket 140 costs £1400 on 21st May."),
        _seg(2, "A", 5.0, 9.0, "Contact +44 7700 900077 for enquiries."),
    ]
    extra_items = extract_spelling_items(extra_segs, duration_sec=12.0)
    extra_by_kind = {item["kind"]: item for item in extra_items}
    assert extra_by_kind["price"]["answer"] == "£1400"
    assert extra_by_kind["number"]["answer"] == "140"
    assert "21th May" not in extra_by_kind["date"]["acceptedAnswers"]
    assert extra_by_kind["phone"]["answer"] == "+44 7700 900077"
    assert "+447700900077" in extra_by_kind["phone"]["acceptedAnswers"]
    assert "447700900077" in extra_by_kind["phone"]["acceptedAnswers"]
    assert [it for it in extra_items if it["kind"] == "number" and it["answer"] == "44"] == []


def test_expand_ielts_brackets_and_parse_word_limit() -> None:
    assert expand_ielts_brackets("detail(s)") == ["detail", "details"]
    assert expand_ielts_brackets("(the) library") == ["library", "the library"]
    assert expand_ielts_brackets("14(th) May") == ["14 May", "14th May"]
    assert expand_ielts_brackets("(a) (small) garden") == [
        "garden",
        "small garden",
        "a garden",
        "a small garden",
    ]
    assert expand_ielts_brackets("cinema / movie theatre") == ["cinema", "movie theatre"]
    assert expand_ielts_brackets("detail(s)/information") == [
        "detail",
        "details",
        "information",
    ]
    assert expand_ielts_brackets("km/h") == ["km/h"]

    for key in ("detail(s)", "(the) library", "14(th) May"):
        for ans in expand_ielts_brackets(key):
            assert "(" not in ans and ")" not in ans

    with pytest.raises(ValueError, match="Unbalanced"):
        expand_ielts_brackets("detail(s")
    with pytest.raises(ValueError, match="Nested"):
        expand_ielts_brackets("(the (old)) hall")

    assert parse_word_limit("ONE WORD ONLY") == {
        "maxWords": 1,
        "allowNumber": False,
        "label": "ONE WORD ONLY",
    }
    assert parse_word_limit("ONE WORD AND/OR A NUMBER") == {
        "maxWords": 1,
        "allowNumber": True,
        "label": "ONE WORD AND/OR A NUMBER",
    }
    assert parse_word_limit("NO MORE THAN TWO WORDS AND/OR A NUMBER") == {
        "maxWords": 2,
        "allowNumber": True,
        "label": "NO MORE THAN TWO WORDS AND/OR A NUMBER",
    }
    assert parse_word_limit("NO MORE THAN THREE WORDS") == {
        "maxWords": 3,
        "allowNumber": False,
        "label": "NO MORE THAN THREE WORDS",
    }
    assert parse_word_limit("A WORD ONLY") == {
        "maxWords": 1,
        "allowNumber": False,
        "label": "A WORD ONLY",
    }
    assert parse_word_limit("NO MORE THAN TWO NUMBERS") == {
        "maxWords": 2,
        "allowNumber": True,
        "label": "NO MORE THAN TWO NUMBERS",
    }


def test_answer_items_and_distractor_patterns() -> None:
    segs = [
        _seg(1, "A", 10.0, 14.0, "The ticket price is £5.50 for adults."),
        _seg(2, "A", 14.2, 18.0, "Sorry, I mean for children it is £4.95."),
        _seg(3, "A", 30.0, 33.0, "Let's meet on Tuesday morning."),
        _seg(4, "B", 33.2, 36.5, "Actually, the museum is closed then, so Wednesday is better."),
        _seg(5, "A", 50.0, 53.0, "Last year we charged £12 for parking."),
        _seg(6, "A", 53.2, 56.5, "Now the fee is £15 per day."),
    ]
    raw_questions = [
        {
            "questionNumber": 1,
            "questionType": "note_completion",
            "wordLimit": "ONE WORD AND/OR A NUMBER",
            "promptWithBlank": "Cost per child: £____",
            "answer": "4.95 / £4.95",
        },
        {
            "questionNumber": 2,
            "questionType": "form_completion",
            "wordLimit": "ONE WORD ONLY",
            "promptWithBlank": "Preferred day: ____",
            "answer": "Wednesday",
        },
        {
            "questionNumber": 3,
            "questionType": "table_completion",
            "wordLimit": "ONE WORD AND/OR A NUMBER",
            "promptWithBlank": "Current parking fee: £____",
            "answer": "£15",
        },
        {
            "questionNumber": 4,
            "questionType": "short_answer",
            "wordLimit": "NO MORE THAN TWO WORDS",
            "promptWithBlank": "Bring ____",
            "answer": "(extra) detail(s)",
            "windowStart": 55.0,
            "windowEnd": 65.0,
        },
    ]
    items = extract_answer_items(raw_questions, segs, duration_sec=70.0)
    assert len(items) == 4
    assert items[0]["distractor"]["trapText"] == "£5.50"
    assert items[0]["distractor"]["pattern"] == "self_correction"
    assert items[1]["distractor"]["trapText"] == "Tuesday"
    assert items[1]["distractor"]["pattern"] == "cross_speaker_correction"
    assert items[2]["distractor"]["trapText"] == "£12"
    assert items[2]["distractor"]["pattern"] == "time_shift"
    assert items[3]["acceptedAnswers"] == ["detail", "details", "extra detail", "extra details"]

    cards = extract_distractors(items)
    assert len(cards) == 3

    # Bare numeric answer ("4.95") must still match sentence-ending "£4.95.", month distractors,
    # and same-month full-date distractors ("12th May" -> "14th May").
    edge_segs = [
        _seg(1, "A", 5.0, 8.0, "The price used to be £5.50."),
        _seg(2, "A", 8.2, 11.5, "Sorry, now it is £4.95."),
        _seg(3, "A", 20.0, 23.0, "The camp opens in June."),
        _seg(4, "B", 23.2, 26.0, "Wait, we moved it to July."),
        _seg(5, "A", 30.0, 33.0, "Let's book the hall for 12th May."),
        _seg(6, "A", 33.2, 36.5, "Sorry, I mean 14th May instead."),
        _seg(7, "A", 40.0, 43.0, "The exam is on 14th May."),
        _seg(8, "A", 50.0, 54.0, "Originally in April, sorry, I mean 14th May."),
    ]
    edge_qs = [
        {
            "questionNumber": 5,
            "questionType": "note_completion",
            "wordLimit": "ONE WORD AND/OR A NUMBER",
            "promptWithBlank": "Fee: £____",
            "answer": "4.95",
        },
        {
            "questionNumber": 6,
            "questionType": "note_completion",
            "wordLimit": "ONE WORD ONLY",
            "promptWithBlank": "Month: ____",
            "answer": "July",
        },
        {
            "questionNumber": 7,
            "questionType": "note_completion",
            "wordLimit": "ONE WORD AND/OR A NUMBER",
            "promptWithBlank": "Booking date: ____",
            "answer": "14(th) May",
            "windowStart": 29.5,
            "windowEnd": 37.0,
        },
        {
            "questionNumber": 8,
            "questionType": "note_completion",
            "wordLimit": "ONE WORD AND/OR A NUMBER",
            "promptWithBlank": "Exam date: ____",
            "answer": "14 May",
            "windowStart": 39.5,
            "windowEnd": 44.0,
        },
        {
            "questionNumber": 9,
            "questionType": "note_completion",
            "wordLimit": "ONE WORD AND/OR A NUMBER",
            "promptWithBlank": "Confirmed date: ____",
            "answer": "14th May",
            "windowStart": 49.5,
            "windowEnd": 55.0,
        },
    ]
    edge_items = extract_answer_items(edge_qs, edge_segs, duration_sec=60.0)
    assert edge_items[0]["distractor"]["trapText"] == "£5.50"
    assert edge_items[0]["distractor"]["trapTime"] == 7.5
    assert edge_items[1]["distractor"]["trapText"] == "June"
    assert edge_items[1]["distractor"]["pattern"] == "cross_speaker_correction"
    assert edge_items[2]["distractor"]["trapText"] == "12th May"
    assert edge_items[2]["distractor"]["trapTime"] == 32.143
    assert edge_items[2]["distractor"]["pattern"] == "self_correction"
    assert "distractor" not in edge_items[3]
    assert edge_items[4]["distractor"]["trapText"] == "April"
    assert edge_items[4]["distractor"]["pattern"] == "self_correction"
