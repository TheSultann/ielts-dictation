import { createClient } from "@aws-amplifygen3/backend-client-js";

export type BackendClient = ReturnType<typeof createClient>;

let cachedClient: BackendClient | null = null;

export function isBackendConfigured(): boolean {
  const url = process.env.AMPLIFY_BACKEND_URL?.trim() ?? "";
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY?.trim() ?? "";
  return url.length > 0 && key.length > 0;
}

/**
 * Returns the AWS Amplify Gen 3 backend client, or null when running in guest-only
 * offline mode without backend environment variables.
 */
export function getBackendClient(): BackendClient | null {
  if (!isBackendConfigured()) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = createClient(
      process.env.AMPLIFY_BACKEND_URL!,
      process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!
    );
  }
  return cachedClient;
}
