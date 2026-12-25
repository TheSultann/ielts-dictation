"""FFmpeg transcoding for web delivery (.m4a faststart) and ASR/alignment (16 kHz mono WAV)."""

from __future__ import annotations

import shutil
import subprocess
import wave
from dataclasses import dataclass
from pathlib import Path

from audio.peaks import DEFAULT_PEAKS, MAX_PEAKS, MIN_PEAKS, compute_peaks_from_wav


class AudioProcessingError(RuntimeError):
    """Raised when FFmpeg/FFprobe fails or audio inputs are invalid."""


@dataclass(frozen=True, slots=True)
class TranscodeConfig:
    """Audio encoding settings adhering to ARCHITECTURE.md and AGENTS.md."""

    bitrate_kbps: int = 96
    sample_rate: int = 44100
    channels: int = 1
    num_peaks: int = DEFAULT_PEAKS

    def __post_init__(self) -> None:
        if not (80 <= self.bitrate_kbps <= 96):
            raise ValueError(f"bitrate_kbps must be in 80..96, got {self.bitrate_kbps}")
        if self.sample_rate != 44100:
            raise ValueError(f"sample_rate must be 44100 Hz, got {self.sample_rate}")
        if self.channels not in (1, 2):
            raise ValueError(f"channels must be 1 or 2, got {self.channels}")
        if not (MIN_PEAKS <= self.num_peaks <= MAX_PEAKS):
            raise ValueError(
                f"num_peaks must be in {MIN_PEAKS}..{MAX_PEAKS}, got {self.num_peaks}"
            )


@dataclass(frozen=True, slots=True)
class AudioPreparationResult:
    """Outputs produced by preparing an audio file for a lesson."""

    m4a_path: Path
    wav_16k_path: Path
    duration_sec: float
    peaks: list[float]


def ensure_ffmpeg_available(binary: str = "ffmpeg") -> str:
    """Locate ffmpeg/ffprobe on PATH or raise AudioProcessingError."""
    resolved = shutil.which(binary)
    if resolved is None:
        raise AudioProcessingError(
            f"Required binary '{binary}' was not found on PATH. Install FFmpeg first."
        )
    return resolved


def _run_subprocess(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    except OSError as err:
        raise AudioProcessingError(f"Failed to execute {cmd[0]}: {err}") from err

    if proc.returncode != 0:
        stderr = proc.stderr.strip() or proc.stdout.strip()
        raise AudioProcessingError(f"Command failed ({cmd[0]}): {stderr}")
    return proc


def transcode_to_m4a(
    input_path: str | Path,
    output_path: str | Path,
    config: TranscodeConfig | None = None,
    ffmpeg_bin: str | None = None,
) -> Path:
    """Transcode input audio into AAC-LC .m4a (80-96 kbps, 44.1 kHz, +faststart)."""
    cfg = config or TranscodeConfig()
    src = Path(input_path)
    if not src.is_file():
        raise FileNotFoundError(f"Input audio file not found: {src}")

    dst = Path(output_path)
    if dst.suffix.lower() != ".m4a":
        raise ValueError(f"Output path must end with .m4a, got {dst}")
    dst.parent.mkdir(parents=True, exist_ok=True)

    exe = ffmpeg_bin or ensure_ffmpeg_available("ffmpeg")
    cmd = [
        exe,
        "-y",
        "-i",
        str(src),
        "-vn",
        "-c:a",
        "aac",
        "-profile:a",
        "aac_low",
        "-b:a",
        f"{cfg.bitrate_kbps}k",
        "-ar",
        str(cfg.sample_rate),
        "-ac",
        str(cfg.channels),
        "-movflags",
        "+faststart",
        str(dst),
    ]
    _run_subprocess(cmd)
    return dst


def export_16k_mono_wav(
    input_path: str | Path,
    output_path: str | Path,
    ffmpeg_bin: str | None = None,
) -> Path:
    """Export strictly 16 kHz mono 16-bit PCM WAV for VAD, ASR, and forced alignment."""
    src = Path(input_path)
    if not src.is_file():
        raise FileNotFoundError(f"Input audio file not found: {src}")

    dst = Path(output_path)
    if dst.suffix.lower() != ".wav":
        raise ValueError(f"Output path must end with .wav, got {dst}")
    dst.parent.mkdir(parents=True, exist_ok=True)

    exe = ffmpeg_bin or ensure_ffmpeg_available("ffmpeg")
    cmd = [
        exe,
        "-y",
        "-i",
        str(src),
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(dst),
    ]
    _run_subprocess(cmd)
    return dst


def get_wav_duration(wav_path: str | Path) -> float:
    """Read exact duration in seconds from a WAV header without external binaries."""
    path = Path(wav_path)
    if not path.is_file():
        raise FileNotFoundError(f"WAV file not found: {path}")
    with wave.open(str(path), "rb") as wf:
        framerate = wf.getframerate()
        nframes = wf.getnframes()
    if framerate <= 0 or nframes <= 0:
        raise AudioProcessingError(f"WAV file has zero or invalid duration: {path}")
    return round(nframes / float(framerate), 3)


def probe_audio_duration(
    audio_path: str | Path,
    ffprobe_bin: str | None = None,
) -> float:
    """Probe audio duration in seconds via ffprobe, with stdlib WAV fallback."""
    path = Path(audio_path)
    if not path.is_file():
        raise FileNotFoundError(f"Audio file not found: {path}")

    exe = ffprobe_bin or shutil.which("ffprobe")
    if exe is None:
        if path.suffix.lower() == ".wav":
            return get_wav_duration(path)
        raise AudioProcessingError("Required binary 'ffprobe' was not found on PATH.")

    cmd = [
        exe,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(path),
    ]
    proc = _run_subprocess(cmd)
    raw_val = proc.stdout.strip()
    try:
        duration = float(raw_val)
    except ValueError as err:
        if path.suffix.lower() == ".wav":
            return get_wav_duration(path)
        raise AudioProcessingError(f"Invalid duration from ffprobe: {raw_val!r}") from err

    if duration <= 0:
        raise AudioProcessingError(f"Audio duration must be > 0, got {duration}")
    return round(duration, 3)


def prepare_lesson_audio(
    input_path: str | Path,
    m4a_out_path: str | Path,
    wav_16k_out_path: str | Path,
    config: TranscodeConfig | None = None,
    skip_m4a: bool = False,
) -> AudioPreparationResult:
    """Transcode web .m4a, export 16 kHz mono WAV, probe duration, and compute peaks[]."""
    cfg = config or TranscodeConfig()
    m4a_path = Path(m4a_out_path)
    if not skip_m4a:
        transcode_to_m4a(input_path, m4a_path, config=cfg)

    wav_path = export_16k_mono_wav(input_path, wav_16k_out_path)
    duration_sec = get_wav_duration(wav_path)
    peaks = compute_peaks_from_wav(wav_path, num_peaks=cfg.num_peaks)
    return AudioPreparationResult(
        m4a_path=m4a_path,
        wav_16k_path=wav_path,
        duration_sec=duration_sec,
        peaks=peaks,
    )
