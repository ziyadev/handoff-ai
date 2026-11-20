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
  INVALID_PASSWORD: "That password is incorrect.",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "This account doesn't have a password set.",
  SESSION_EXPIRED: "For your security, sign in again and retry.",
  CHANGE_EMAIL_DISABLED: "Changing your email isn't available.",
  SESSION_NOT_FRESH: "For your security, sign in again and retry.",
  // Workspaces (organization plugin)
  ORGANIZATION_SLUG_ALREADY_TAKEN: "That workspace URL is already taken.",
  ORGANIZATION_ALREADY_EXISTS: "That workspace URL is already taken.",
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER:
    "You're the only owner. Make someone else an owner first.",
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER:
    "A workspace needs at least one owner.",
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION:
    "That person is already a member.",
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION:
    "That person already has a pending invitation.",
  INVITATION_NOT_FOUND: "This invitation is no longer valid.",
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION:
    "This invitation was sent to a different email address.",
  ROLE_IS_ASSIGNED_TO_MEMBERS:
    "This role is assigned to members. Change their role first.",
  INVITATION_LIMIT_REACHED: "Too many pending invitations.",
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION:
    "Your role can't invite people.",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER:
    "Your role can't change this member.",
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER:
    "Your role can't remove this member.",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION:
    "Your role can't edit this workspace.",
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION:
    "Only owners can delete this workspace.",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_A_ROLE: "Your role can't edit roles.",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ROLE: "Your role can't edit roles.",
  YOU_ARE_NOT_ALLOWED_TO_CREATE_NEW_TEAM_MEMBER: "Your role can't add members.",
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
