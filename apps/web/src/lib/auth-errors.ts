const TOO_MANY_REQUESTS = 429;

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Incorrect email or password.",
  EMAIL_NOT_VERIFIED: "Verify your email address before signing in.",
  USER_ALREADY_EXISTS:
    "An account with this email already exists. Sign in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    "An account with this email already exists. Sign in instead.",
  PASSWORD_TOO_SHORT: "That password is too short.",
  PASSWORD_TOO_LONG: "That password is too long.",
  INVALID_TOKEN: "This link is invalid or has expired. Request a new one.",
  TOKEN_EXPIRED: "This link has expired. Request a new one.",
};

/** Human message for a Better Auth client error (`{ code, message, status }`). */
export const authErrorMessage = (
  error:
    | {
        code?: string | undefined;
        message?: string | undefined;
        status: number;
      }
    | null
    | undefined
): string => {
  if (!error) {
    return "Something went wrong. Try again.";
  }
  if (error.status === TOO_MANY_REQUESTS) {
    return "Too many attempts. Wait a minute and try again.";
  }
  if (error.code && MESSAGES[error.code]) {
    return MESSAGES[error.code];
  }
  return error.message || "Something went wrong. Try again.";
};
