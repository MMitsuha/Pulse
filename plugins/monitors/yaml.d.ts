declare module 'js-yaml' {
  export const JSON_SCHEMA: unknown
  export function loadAll(
    data: string,
    iterator: null,
    options: { schema: unknown; maxDepth: number },
  ): unknown[]
  export function dump(data: unknown, options: { schema: unknown; noRefs: boolean }): string
}
