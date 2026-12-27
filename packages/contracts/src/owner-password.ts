import { z } from 'zod';

export function loginPasswordIssue(password: string) {
  if (password.length < 12 || password.length > 256)
    return 'Use a login password between 12 and 256 characters.';
  // eslint-disable-next-line no-control-regex -- Reject control characters in new passwords.
  if (password.trimEnd() !== password || /[\x00-\x1f\x7f]/.test(password))
    return 'Do not use control characters or trailing whitespace in your login password.';
  return null;
}

const secret = z.string().min(1).max(256);
export const ownerPasswordInputSchema = z.union([
  z.object({ setupCode: secret, newPassword: secret }).strict(),
  z.object({ currentPassword: secret, newPassword: secret }).strict(),
]);
export type OwnerPasswordInput = z.infer<typeof ownerPasswordInputSchema>;
