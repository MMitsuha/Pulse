/** A provider-safe, user-facing delivery failure. Never include endpoint data or credentials. */
export class DeliveryError extends Error {}
export class Problem extends Error {
  constructor(
    public status: number,
    public code: string,
    public field?: string,
  ) {
    super(code)
  }
}
export function requireValue<T>(value: T | null | undefined, code = 'not_found'): T {
  if (value === undefined || value === null) throw new Problem(404, code)
  return value
}
