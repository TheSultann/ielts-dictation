const DEFAULT_AUDIO_BASE_URL =
  "https://huggingface.co/datasets/S7ltan/ielts-audio/resolve/main";

export function getAudioBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_AUDIO_BASE_URL?.trim();
  const base = configured && configured.length > 0 ? configured : DEFAULT_AUDIO_BASE_URL;
  return base.replace(/\/+$/, "");
}

/**
 * Resolves a lesson-relative .m4a path against the configured audio CDN base URL.
 */
export function getAudioUrl(audioPath: string): string {
  const normalizedPath = audioPath.replace(/^\/+/, "");
  if (!normalizedPath) {
    throw new Error("audioPath must not be empty");
  }
  return `${getAudioBaseUrl()}/${normalizedPath}`;
}
