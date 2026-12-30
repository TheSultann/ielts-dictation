import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  devIndicators: false,
  images: {
    unoptimized: true,
  },
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL ?? "",
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "",
    NEXT_PUBLIC_AUDIO_BASE_URL:
      process.env.NEXT_PUBLIC_AUDIO_BASE_URL ??
      "https://huggingface.co/datasets/S7ltan/ielts-audio/resolve/main",
  },
};

export default nextConfig;
