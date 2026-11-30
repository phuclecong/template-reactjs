# Papaparse returns to the browser build

**Status**: accepted

`@refinedev/core` imports `papaparse` eagerly for `useExport`, so
`vite.config.ts` aliases it to a throwing stub to keep the parser out of every
authenticated route's bundle. The Task export feature needs the real parser,
and a hand-rolled RFC-4180 parser is a bug-magnet for quoting and embedded
newlines.

## Decision

Remove the `papaparse` alias and add `papaparse` and its types as direct
dependencies of `apps/web`. The stub existed only to keep a dependency of an
unused hook out of the build; `useExport` is no longer unused.

## Consequences

- The parser ships in the chunk that carries `@refinedev/core` on every route,
  not only the Tasks route, because core imports it statically. It must be
  checked against the production-build performance gates (ADR-0010,
  ADR-0017), not assumed into a lazy chunk.
- If the budget fails, the options are patching core's import or choosing a
  different export implementation — not restoring the stub while claiming
  export works.
