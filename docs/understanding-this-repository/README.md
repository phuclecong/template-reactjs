# Understanding this repository

A short, self-contained course for joining `template-reactjs`. It builds one working mental model of the codebase: where things live, how a click becomes a request, how access is decided, and how to add a change that fits the existing patterns.

There are **no quizzes and no questions to answer**. Each lesson explains one
thing and ends with a primary source and a link onward. Read at your own pace,
then return to the reference pages while working.

## The course

| #   | Lesson                                                                                           | What you can do afterwards                                       | Time   |
| --- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ------ |
| 01  | [One-page mental model](lessons/0001-one-page-mental-model.md)                                   | Draw the four layers and explain the mock backend                | 10 min |
| 02  | [The workspace tour](lessons/0002-workspace-tour.md)                                             | Classify any file by workspace and import rules                  | 10 min |
| 03  | [Boot, routes, and the first render](lessons/0003-boot-and-routes.md)                            | Trace `/tasks` from `index.html` to the table                    | 12 min |
| 04  | [How a request becomes data](lessons/0004-how-a-request-becomes-data.md)                         | Trace a fetch through Refine, MSW, and the collections           | 15 min |
| 05  | [Authentication and the session](lessons/0005-authentication-and-the-session.md)                 | Explain where the token lives and why sessions behave as they do | 12 min |
| 06  | [Roles and access control](lessons/0006-roles-and-access-control.md)                             | Separate UI affordances from enforced rules                      | 12 min |
| 07  | [Tables, filters, and the URL](lessons/0007-tables-filters-and-the-url.md)                       | Read any table feature and add a column/filter                   | 15 min |
| 08  | [Bulk writes, overlays, and live updates](lessons/0008-bulk-writes-overlays-and-live-updates.md) | Trace a bulk edit to the toast and the live chart                | 15 min |
| 09  | [Tests and quality gates](lessons/0009-tests-and-quality-gates.md)                               | Pick the right test and interpret gate failures                  | 12 min |
| 10  | [Add a feature end to end](lessons/0010-add-a-feature-end-to-end.md)                             | Turn a feature request into an ordered file list                 | 15 min |

Total: roughly two hours of reading, best split across two or three sittings.

## Suggested paths

- **First day (approx. 45 min):** 01 → 02 → 03 → 04. You will be able to explain
  the architecture and follow a request.
- **Second day (approx. 45 min):** 05 → 06 → 07. You will understand identity,
  permissions, and the biggest subsystem.
- **Third day (approx. 40 min):** 08 → 09 → 10. You will be ready to make a
  change.
- **Short on time?** 01 → 04 → 07 → 10 gives the 80% version.

## The reference shelf

Keep these open while coding:

| Page                                                   | Use it for                                               |
| ------------------------------------------------------ | -------------------------------------------------------- |
| [Architecture map](reference/architecture-map.md)      | The one-page picture, layer table, and file index        |
| [Glossary](reference/glossary.md)                      | Project and stack vocabulary, naming conventions         |
| [Where does this go?](reference/where-does-this-go.md) | The file-placement decision table and hard boundaries    |
| [API surface](reference/api-surface.md)                | Endpoints, query params, error codes                     |
| [Patterns](reference/patterns.md)                      | Copy-ready snippets for tables, writes, endpoints, types |
| [Commands](reference/commands.md)                      | Everyday commands, test layout, env vars, done checklist |

## How this course stays honest

- Every lesson points at real paths and, where a decision was non-obvious, at
  the [ADR](../adr/) that records why.
- The repository is the source of truth. If a lesson and the code disagree, the
  code (and the ADR) wins — and the lesson is out of date.
- The workspace's [MISSION](MISSION.md) and [teaching notes](NOTES.md) record what
  this course is for and how it should be taught.
- Sources are curated in [RESOURCES.md](RESOURCES.md); primary documentation
  beats recall.

## A note on the vocabulary

The root [`GLOSSARY.md`](../../GLOSSARY.md) defines the project's domain words
(Task, Role set, Bulk action, Live event…). The [course glossary](reference/glossary.md)
adds the technical terms. Use those words; they are part of how the team thinks.

---

_This course has a teacher: the agent that created it. Ask follow-up questions
after any lesson — a concept that did not click is worth one more explanation._
