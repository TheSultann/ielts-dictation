# IELTS Dictation Offline Pipeline

Offline Python audio preparation, forced alignment, mode extraction, and JSON contract validation.

## Local Setup (FFmpeg + JSON Assembly + Tests)

Requires Python 3.11+ and `ffmpeg` / `ffprobe` on `PATH`.
`pip install -e ".[dev]"` stays lightweight (no ML models/weights — only `pydantic`, `jsonschema`, `numpy`, `pytest`, and `ruff`):

```bash
cd pipeline
pip install -e ".[dev]"
ruff check .
pytest
```

### Lightweight Local Assembly (No GPU / No Multi-GB Weights)

```bash
python pipeline/scripts/prepare_lesson.py \
  --input-audio data/raw/cam19-t1-p1.mp3 \
  --id cam19-t1-p1 \
  --book "Cambridge IELTS 19" \
  --test-number 1 \
  --part-number 1 \
  --title "Park Educational Visits Overview" \
  --level B2 \
  --audio-path ielts/cam19/test1-part1.m4a \
  --m4a-out data/staged/ielts/cam19/test1-part1.m4a \
  --json-out public/data/ielts/cam19/test1-part1.json \
  --transcript data/raw/cam19-t1-p1.txt \
  --questions data/raw/cam19-t1-p1-questions.json \
  --asr-backend none \
  --align-backend uniform
```

## Google Colab GPU Alignment (`faster-whisper` + `Silero VAD` + `Qwen3-ForcedAligner-0.6B`)

Install optional GPU alignment packages in Colab:

```bash
pip install -e "pipeline[align]" qwen-asr
python pipeline/scripts/prepare_lesson.py \
  --input-audio /content/cam19-t1-p1.mp3 \
  --id cam19-t1-p1 \
  --book "Cambridge IELTS 19" \
  --test-number 1 \
  --part-number 1 \
  --title "Park Educational Visits Overview" \
  --level B2 \
  --audio-path ielts/cam19/test1-part1.m4a \
  --m4a-out /content/staged/test1-part1.m4a \
  --json-out /content/staged/test1-part1.json \
  --transcript /content/cam19-t1-p1.txt \
  --questions /content/cam19-t1-p1-questions.json \
  --vad-backend silero \
  --asr-backend faster-whisper \
  --align-backend qwen3 \
  --device cuda
```

## Rebuild Catalog Index

```bash
python pipeline/scripts/build_catalog.py
```
