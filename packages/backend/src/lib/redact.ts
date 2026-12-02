// Text that is stored in job history or rethrown after a failed child process.
// Connection strings, bearer tokens and common secret query parameters are removed first.

const DB_URL = /\b(?:postgres|postgresql):\/\/[^\s"'<>]+/gi;
const SECRET_QUERY = /([?&](?:key|api_key|apikey|access_token|token|secret|password|sig)=)[^&\s"'<>]*/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g;

function scrubDatabaseUrl(uri: string): string {
  const trimmed = uri.replace(/[),.;]+$/, "");
  const trailing = uri.slice(trimmed.length);
  try {
    const u = new URL(trimmed);
    if (u.password) u.password = "***";
    if (u.username) u.username = "***";
    return u.toString() + trailing;
  } catch {
    return "postgres://***" + trailing;
  }
}

/** Removes connection secrets from an error string. `secrets` are literal values already in hand (a database password). */
export function redactJobError(text: string, secrets: readonly string[] = []): string {
  let out = text.replace(DB_URL, scrubDatabaseUrl).replace(SECRET_QUERY, "$1***").replace(BEARER, "Bearer ***");
  out = out.replace(/\bPGPASSWORD=[^\s]*/g, "PGPASSWORD=***");
  for (const secret of secrets) {
    if (secret.length < 4) continue;
    out = out.split(secret).join("***");
  }
  return out;
}

/** The string stored in job_runs.error. */
export function jobErrorText(error: unknown, secrets: readonly string[] = []): string {
  if (error instanceof Error) error.message = redactJobError(error.message, secrets).slice(0, 4000);
  return redactJobError(String(error), secrets).slice(0, 4000);
}
