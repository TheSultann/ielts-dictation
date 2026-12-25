"""Audio transcoding (AAC-LC .m4a / 16 kHz mono WAV) and waveform peak extraction."""

from audio.peaks import (
    DEFAULT_PEAKS,
    compute_peaks_from_samples,
    compute_peaks_from_wav,
    read_wav_pcm16,
)
from audio.transcode import (
    AudioPreparationResult,
    AudioProcessingError,
    TranscodeConfig,
    ensure_ffmpeg_available,
    export_16k_mono_wav,
    get_wav_duration,
    prepare_lesson_audio,
    probe_audio_duration,
    transcode_to_m4a,
)

__all__ = [
    "DEFAULT_PEAKS",
    "AudioPreparationResult",
    "AudioProcessingError",
    "TranscodeConfig",
    "compute_peaks_from_samples",
    "compute_peaks_from_wav",
    "ensure_ffmpeg_available",
    "export_16k_mono_wav",
    "get_wav_duration",
    "prepare_lesson_audio",
    "probe_audio_duration",
    "read_wav_pcm16",
    "transcode_to_m4a",
]
