# Performance

Measure, change one thing, measure again. Do not add an index because a column looks important.

1. **Find the query.** `eos data health` lists the most expensive by total time. A fast query called a million times can cost more than a slow report.
2. **Read the plan.** `eos data explain "<query>"`, then `--analyze` with real values, which runs it. On production prefer without `--analyze` for heavy queries. RLS conditions are part of the query and an administrator does not see them, so add `--as <user id>` to plan it as that user.
3. **Find the cause**, using the table below.
4. **Change it through a migration** and run the same `explain` again. Report both times and the number of rows.

| What the plan shows | Usual cause | Fix |
|---|---|---|
| Whole table read, most rows discarded | No index for the filter | Index the filter column |
| Index used, many rows discarded after | Index covers only part of the filter | Composite: equality columns first, then range or order |
| Index ignored | Function or cast on the column, `like '%x'`, or most rows match | Index the expression, use trigram search, or accept the full read |
| Estimate far from reality | Old statistics or related columns | `analyze`, then `create statistics` |
| Sort on disk | Large order without index | Index in the requested order |
| Same lookup thousands of times | Join without index, or too many outer rows | Index the join, filter earlier |
| Fast alone, slow in the app | One query per item in a loop | One query with `= any($1)` or a join |
| Slower on each page | `offset` | Continue from the last key: `where (created_at, id) < ($1, $2)` |
| Slow only for end users | Policy evaluated per row | Wrap in `(select ...)` and index the policy column |
| `count(*)` on a big table | It must read everything | Estimate, or keep a counter |

## Index choices

- Partial (`where status = 'open'`) when queries always look at a small slice.
- `include (...)` to answer without visiting the table.
- GIN for `jsonb`, arrays and text search. BRIN for huge tables written in time order.
- Every index slows writes. Remove duplicates. An unused one may serve a monthly job or a replica, so check a full cycle first.

## Not the query

- **Too many connections:** pool them. On Supabase, serverless code uses the transaction pooler (port 6543), which does not support session features. Migrations use port 5432.
- **Dead rows growing:** look for old or idle transactions in `eos data health`, then tune autovacuum for that table.
- **Everything slow at once:** look at blocked sessions first. See [operations.md](operations.md).
