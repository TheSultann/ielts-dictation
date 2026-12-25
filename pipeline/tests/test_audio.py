"""Tests for audio transcoding (.m4a faststart, 16 kHz mono WAV) and waveform peaks."""

from __future__ import annotations

import math
import shutil
import struct
import subprocess
import wave
from pathlib import Path

import numpy as np
import pytest

from audio import (
    AudioProcessingError,
    TranscodeConfig,
    compute_peaks_from_samples,
    compute_peaks_from_wav,
    export_16k_mono_wav,
    get_wav_duration,
    prepare_lesson_audio,
    transcode_to_m4a,
)


def _write_pcm16_wav(
    path: Path,
    samples: np.ndarray,
    sample_rate: int = 16000,
    channels: int = 1,
) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(samples, -1.0, 1.0)
    int_samples = (clipped * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(int_samples.tobytes())
    return path


def test_transcode_config_validation() -> None:
    cfg = TranscodeConfig(bitrate_kbps=88, channels=2, num_peaks=800)
    assert cfg.bitrate_kbps == 88

    with pytest.raises(ValueError, match="bitrate_kbps"):
        TranscodeConfig(bitrate_kbps=64)
    with pytest.raises(ValueError, match="bitrate_kbps"):
        TranscodeConfig(bitrate_kbps=128)
    with pytest.raises(ValueError, match="sample_rate"):
        TranscodeConfig(sample_rate=48000)
    with pytest.raises(ValueError, match="channels"):
        TranscodeConfig(channels=3)
    with pytest.raises(ValueError, match="num_peaks"):
        TranscodeConfig(num_peaks=50)


def test_compute_peaks_handles_sine_silence_and_short_inputs(tmp_path: Path) -> None:
    # 1. Normal sine wave -> 1000 peaks in [0.0, 1.0] with max == 1.0
    t = np.linspace(0.0, 1.0, 16000, endpoint=False)
    sine = 0.5 * np.sin(2.0 * math.pi * 440.0 * t)
    wav_path = _write_pcm16_wav(tmp_path / "sine.wav", sine, sample_rate=16000)
    peaks = compute_peaks_from_wav(wav_path, num_peaks=1000)
    assert len(peaks) == 1000
    assert all(0.0 <= p <= 1.0 for p in peaks)
    assert max(peaks) == 1.0
    assert get_wav_duration(wav_path) == pytest.approx(1.0, abs=0.01)

    # 2. Completely silent audio -> all zeros, never division by zero
    silent = np.zeros(4000, dtype=np.float32)
    silent_peaks = compute_peaks_from_samples(silent, num_peaks=100)
    assert len(silent_peaks) == 100
    assert all(p == 0.0 for p in silent_peaks)

    # 3. Very short input (< num_peaks samples) -> safely interpolated to num_peaks
    tiny = np.array([0.1, -0.8, 0.4, -0.2], dtype=np.float32)
    tiny_peaks = compute_peaks_from_samples(tiny, num_peaks=120)
    assert len(tiny_peaks) == 120
    assert max(tiny_peaks) <= 1.0

    # 4. Stereo WAV averaging
    stereo_raw = struct.pack("<hhhh", 10000, -10000, 16384, 16384)
    stereo_wav = tmp_path / "stereo.wav"
    with wave.open(str(stereo_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(stereo_raw)
    stereo_peaks = compute_peaks_from_wav(stereo_wav, num_peaks=100)
    assert len(stereo_peaks) == 100
    assert stereo_peaks[0] == pytest.approx(0.0, abs=0.01)
    assert stereo_peaks[-1] == pytest.approx(1.0, abs=0.01)


def test_ffmpeg_command_flags_and_error_handling(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    src_wav = _write_pcm16_wav(tmp_path / "input.wav", np.zeros(1600, dtype=np.float32))
    commands: list[list[str]] = []

    def fake_run(
        cmd: list[str],
        capture_output: bool,
        text: bool,
        check: bool,
    ) -> subprocess.CompletedProcess[str]:
        del capture_output, text, check
        commands.append(cmd)
        Path(cmd[-1]).parent.mkdir(parents=True, exist_ok=True)
        Path(cmd[-1]).write_bytes(b"stub")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", fake_run)

    m4a_out = tmp_path / "out" / "lesson.m4a"
    wav_out = tmp_path / "out" / "lesson-16k.wav"
    transcode_to_m4a(src_wav, m4a_out, TranscodeConfig(bitrate_kbps=88), ffmpeg_bin="ffmpeg")
    export_16k_mono_wav(src_wav, wav_out, ffmpeg_bin="ffmpeg")

    assert len(commands) == 2
    m4a_cmd, wav_cmd = commands
    assert "aac" in m4a_cmd
    assert "aac_low" in m4a_cmd
    assert "88k" in m4a_cmd
    assert "44100" in m4a_cmd
    assert "+faststart" in m4a_cmd
    assert "pcm_s16le" in wav_cmd
    assert "16000" in wav_cmd
    assert "1" in wav_cmd

    def failing_run(
        cmd: list[str],
        capture_output: bool,
        text: bool,
        check: bool,
    ) -> subprocess.CompletedProcess[str]:
        del capture_output, text, check
        return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="boom")

    monkeypatch.setattr(subprocess, "run", failing_run)
    with pytest.raises(AudioProcessingError, match="boom"):
        transcode_to_m4a(src_wav, m4a_out, ffmpeg_bin="ffmpeg")


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not available on PATH")
def test_real_ffmpeg_prepare_lesson_audio(tmp_path: Path) -> None:
    t = np.linspace(0.0, 1.5, int(44100 * 1.5), endpoint=False)
    tone = 0.4 * np.sin(2.0 * math.pi * 520.0 * t)
    src = _write_pcm16_wav(tmp_path / "raw.wav", tone, sample_rate=44100)

    res = prepare_lesson_audio(
        input_path=src,
        m4a_out_path=tmp_path / "staged" / "lesson.m4a",
        wav_16k_out_path=tmp_path / "work" / "lesson-16k.wav",
        config=TranscodeConfig(bitrate_kbps=96, num_peaks=200),
    )

    assert res.m4a_path.is_file()
    assert res.m4a_path.stat().st_size > 0
    assert res.wav_16k_path.is_file()
    assert res.duration_sec == pytest.approx(1.5, abs=0.05)
    assert len(res.peaks) == 200
    with wave.open(str(res.wav_16k_path), "rb") as wf:
        assert wf.getframerate() == 16000
        assert wf.getnchannels() == 1
