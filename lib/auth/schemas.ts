import { z } from "zod";

/**
 * One schema, shared by the client form, the server action and (by mirror)
 * the database CHECK constraint — spec §10.1. The server is the authority.
 */

export const USERNAME_PATTERN = /^[a-z][a-z0-9_]{2,19}$/;

/**
 * Client-side mirror of `usernames_reserved` for instant feedback. The table
 * is authoritative (admin-managed, includes slurs and impersonation risks);
 * this list only saves a round trip for the obvious ones.
 */
export const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "root", "support", "ecospark", "moderator", "mod", "system", "official",
  "staff", "help", "api", "null", "undefined", "owner", "security", "billing", "team", "spark",
]);

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "At least 3 characters")
  .max(20, "At most 20 characters")
  .regex(/^[a-z]/, "Must start with a letter")
  .regex(/^[a-z0-9_]+$/, "Lowercase letters, digits and underscores only");

/** Crockford base32 without I, L, O, U — survives being read aloud. */
export const REFERRAL_PATTERN = /^[0-9A-HJKMNP-TV-Z]{8}$/;

export const referralSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine((v) => v === "" || REFERRAL_PATTERN.test(v), "Referral codes are 8 characters");

export const PASSWORD_MIN = 10;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `At least ${PASSWORD_MIN} characters`)
  .max(128, "At most 128 characters");

export const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);

export const signupSchema = z.object({
  email: emailSchema,
  username: usernameSchema,
  password: passwordSchema,
  referralCode: referralSchema.optional().default(""),
  ageConfirmed: z.literal(true, { error: "You must be 18 or over" }),
  termsAccepted: z.literal(true, { error: "Please accept the terms" }),
});
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password"),
  remember: z.boolean().default(false),
  next: z.string().optional(),
});

export const resetRequestSchema = z.object({ email: emailSchema });
export const newPasswordSchema = z.object({ password: passwordSchema });

/** Only allow same-origin relative redirects after login. */
export function safeNext(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}

export type FieldErrors<T extends string = string> = Partial<Record<T, string>>;

export function zodFieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}
