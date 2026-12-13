/** A template with a prefix or suffix remains a literal for spawn consent. */
export function soleMcpSecretName(value: string): string | undefined {
  return /^\{\{\s*secrets\.([A-Za-z0-9._-]+)\s*\}\}$/u.exec(value)?.[1];
}
