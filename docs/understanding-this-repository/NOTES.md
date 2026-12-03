# Teaching notes

## Learner preferences (stated)

- **Audience:** junior developer; new to this repository.
- **No quizzes and no questions** — the learner asked for clear explanations
  and a saved course, not interactive retrieval practice. Do not add quiz
  sections or ask the learner questions in lessons.
- **Save lessons here:** `docs/understanding-this-repository/`.
- Prefers understanding the repository "clearly" — i.e. a coherent map and
  tracing skills, not an exhaustive API dump.

## Approach

- Explain in the order a newcomer needs: map → workspace → boot path → data
  flow → auth → access control → tables → writes/realtime → tests → capstone
  recipe.
- Every claim points at a real path or an ADR in `docs/adr/`.
- Define jargon on first use. The learner should never need to leave a lesson
  to understand the sentence they are on.
- When a pattern looks odd (for example a custom hook instead of a library
  hook), explain the constraint that forced it — those are the durable insights.

## Open threads

- The learner's exact background (bootcamp, university, self-taught) is not
  known. If they later mention prior experience with Refine or MSW, start the
  course further in and add a learning record.
- If they begin contributing, add lessons for the specific area they touch
  (for example, import/export or observability).
