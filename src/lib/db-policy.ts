export type DatabasePolicyInput = {
  databaseUrl: string | undefined;
  nodeEnv: string | undefined;
  authEnabled: string | undefined;
  allowEphemeral: string | undefined;
};

export const MISSING_DATABASE_MESSAGE =
  "DATABASE_URL is required in production. Refusing to store account data in a temporary in-memory database.";

/**
 * The in-memory fallback loses everything on restart, so production may use it
 * only for the explicit sign-in-off demo or an explicit local opt-in.
 */
export function isDatabaseMissing(input: DatabasePolicyInput): boolean {
  if (input.databaseUrl?.trim()) return false;
  if (input.nodeEnv !== "production") return false;
  if (input.authEnabled?.trim() === "false") return false;
  return input.allowEphemeral?.trim() !== "true";
}
