import { z } from "zod";

// Keep in sync with emailAndPassword.min/maxPasswordLength in packages/backend/convex/auth.ts.
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

const email = z.email("Enter a valid email address");
const newPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(MAX_PASSWORD_LENGTH, `Use at most ${MAX_PASSWORD_LENGTH} characters`);

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password"),
});

export const signUpSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(80, "Name is too long"),
  email,
  password: newPassword,
});

export const forgotPasswordSchema = z.object({ email });

// The "passwords match" rule is a field-level validator on confirmPassword
// (see confirmPasswordValidators): object-level zod refinements don't surface
// on the field in TanStack Form.
export const resetPasswordSchema = z.object({
  password: newPassword,
  confirmPassword: z.string().min(1, "Confirm your new password"),
});

export const PASSWORDS_DONT_MATCH = "Passwords don't match";

const name = z
  .string()
  .trim()
  .min(1, "Enter your name")
  .max(80, "Name is too long");

// Account settings (/settings/profile, /settings/security).
export const profileNameSchema = z.object({ name });

export const changeEmailSchema = z.object({ newEmail: email });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Enter your current password"),
  newPassword,
  confirmPassword: z.string().min(1, "Confirm your new password"),
  revokeOtherSessions: z.boolean(),
});

// "Type your email" is checked by a field-level validator (needs the user's email).
export const deleteAccountSchema = z.object({
  confirmEmail: z.string().min(1, "Type your email to confirm"),
  password: z.string().min(1, "Enter your password"),
});
