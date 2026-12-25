"""Normalized waveform peak calculation from PCM audio."""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np

MIN_PEAKS = 100
MAX_PEAKS = 2000
DEFAULT_PEAKS = 1000


def read_wav_pcm16(wav_path: str | Path) -> tuple[np.ndarray, int]:
    """Read a PCM WAV file and return mono float32 samples in [-1.0, 1.0] and sample rate."""
    path = Path(wav_path)
    if not path.is_file():
        raise FileNotFoundError(f"WAV file not found: {path}")

    with wave.open(str(path), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        sample_rate = wf.getframerate()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)

    if n_frames == 0 or not raw:
        return np.zeros(0, dtype=np.float32), sample_rate

    if sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")

    if channels > 1:
        usable = (len(data) // channels) * channels
        data = data[:usable].reshape(-1, channels).mean(axis=1)

    return data.astype(np.float32), sample_rate


def compute_peaks_from_samples(
    samples: np.ndarray,
    num_peaks: int = DEFAULT_PEAKS,
) -> list[float]:
    """Downsample mono PCM samples into normalized [0.0, 1.0] amplitude peaks."""
    if not (MIN_PEAKS <= num_peaks <= MAX_PEAKS):
        raise ValueError(f"num_peaks must be between {MIN_PEAKS} and {MAX_PEAKS}, got {num_peaks}")

    flat = np.asarray(samples, dtype=np.float32).reshape(-1)
    n_samples = flat.size
    if n_samples == 0:
        return [0.0] * num_peaks

    abs_samples = np.abs(flat)
    max_amp = float(abs_samples.max())
    if max_amp <= 0.0:
        return [0.0] * num_peaks

    if n_samples < num_peaks:
        x_old = np.linspace(0.0, 1.0, num=n_samples)
        x_new = np.linspace(0.0, 1.0, num=num_peaks)
        raw_peaks = np.interp(x_new, x_old, abs_samples)
    else:
        edges = np.linspace(0, n_samples, num=num_peaks + 1, dtype=np.int64)
        raw_peaks = np.empty(num_peaks, dtype=np.float32)
        for i in range(num_peaks):
            start_idx = int(edges[i])
            end_idx = max(start_idx + 1, int(edges[i + 1]))
            raw_peaks[i] = float(abs_samples[start_idx:end_idx].max())

    normalized = np.clip(raw_peaks / max_amp, 0.0, 1.0)
    return [round(float(val), 4) for val in normalized]


def compute_peaks_from_wav(
    wav_path: str | Path,
    num_peaks: int = DEFAULT_PEAKS,
) -> list[float]:
    """Read a WAV file and return normalized waveform peaks."""
    samples, _ = read_wav_pcm16(wav_path)
    return compute_peaks_from_samples(samples, num_peaks=num_peaks)
