# Mission: Understand this repository

## Why

A junior developer is joining `template-reactjs` and needs to become
productive without wandering the codebase at random. The goal is a working
mental model: where things live, how a click turns into a request, how access
is decided, and how to make a change that fits the existing patterns instead
of fighting them.

## Success looks like

- Explain, in one minute, what the app is and what its three layers
  (contract, mock API, web app) each own.
- Trace one page load and one table request from the URL to the data and back,
  naming every file that participates.
- Decide where a new piece of code belongs — app feature, shared package,
  UI primitive, or API contract — without asking.
- Explain the difference between the client navigation guard and the API's
  authorization, and find the single shared role-policy rule.
- Add a field or a small feature end-to-end by copying the closest existing
  vertical slice, including tests and both translations.
- Run the right quality gates (`lint`, `typecheck`, `test`, focused e2e), and
  know what a failing story is telling you.

## Constraints

- The learner is a junior developer: assume solid React and TypeScript basics,
  but do not assume prior knowledge of Refine, MSW, TanStack Table, or pnpm
  workspaces. Define terms the first time they appear.
- Lessons are self-study written documents under
  `docs/understanding-this-repository/`. No quizzes and no questions directed
  at the learner.
- Keep each lesson short enough to finish in one sitting (roughly 10–15
  minutes) and anchored in real file paths in this repo.
- Prefer primary sources (official docs, repo ADRs, the code itself) over
  memory.

## Out of scope

- Implementing the future FastAPI backend or rewriting the mock.
- Deep internals of Refine, React Router, or TanStack beyond what this repo
  uses.
- Performance tuning, Lighthouse budgets, and deployment operations (covered
  only as a "know it exists" stop in the testing lesson).
- CSS/Tailwind design work and Storybook authoring conventions beyond where to
  find them.
