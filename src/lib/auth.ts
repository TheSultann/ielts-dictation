export interface AuthUserProfile {
  id: string;
  email: string | null;
  name: string | null;
  image: string | null;
}

export const AUTH_NOT_CONFIGURED_MESSAGE =
  "Sign-in is not configured in this environment yet. You can continue practicing as a guest — your progress is saved on this device.";

export const GOOGLE_NOT_CONFIGURED_MESSAGE =
  "Google sign-in is not configured in this environment yet. You can continue practicing as a guest — your progress is saved on this device.";

/**
 * Converts Better Auth / Amplify Gen 3 error codes and objects into friendly UI copy.
 * Never exposes raw error codes to the user.
 */
export function formatAuthError(error: unknown): string {
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.toLowerCase()
      : "";

  const message =
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message.toLowerCase()
      : typeof error === "string"
        ? error.toLowerCase()
        : "";

  if (code === "invalid_credentials" || message.includes("invalid email or password")) {
    return "Incorrect email or password. Please try again.";
  }
  if (
    code === "email_exists" ||
    code === "user_already_exists" ||
    message.includes("already exists")
  ) {
    return "An account with this email already exists. Try logging in instead.";
  }
  if (code === "user_not_found") {
    return "No account found with this email address.";
  }
  if (code === "weak_password" || message.includes("password")) {
    if (message.includes("short") || message.includes("weak")) {
      return "Please choose a stronger password (at least 8 characters).";
    }
  }
  if (code === "email_address_invalid" || message.includes("invalid email")) {
    return "Please enter a valid email address.";
  }
  if (code === "email_not_confirmed") {
    return "Please confirm your email address before logging in.";
  }
  if (
    code === "provider_disabled" ||
    code === "oauth_provider_not_supported"
  ) {
    return "Google sign-in is not enabled on the server yet.";
  }
  if (code === "bad_oauth_state" || code === "bad_oauth_callback") {
    return "Google sign-in could not be completed. Please try again.";
  }
  if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit") {
    return "Too many attempts. Please wait a moment and try again.";
  }
  if (
    code === "request_timeout" ||
    message.includes("failed to fetch") ||
    message.includes("network")
  ) {
    return "Could not reach the sign-in server. Check your internet connection and try again.";
  }
  if (code === "signup_disabled") {
    return "New registrations are currently disabled.";
  }
  if (code === "user_banned") {
    return "This account has been disabled.";
  }

  return "Something went wrong while signing in. Please try again.";
}
