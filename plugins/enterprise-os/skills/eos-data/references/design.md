# Design

## First, does this need a table?

Stop at the first yes, and tell the person which one it was:

1. Does the current structure already answer the need?
2. Does an existing table answer it with one more column?
3. Is it a value that can be calculated when read?
4. Would one new table do?

Design for the reads and writes that exist now. Three or more new tables, or columns "for later", need a reason the person stated.

## Ask the business, then draw

Find out from code and data first. Ask only what they cannot show:

- What is one row? Say it in a sentence ("one row per order, not per item").
- What must never happen twice? That is a unique constraint.
- What happens to the children when the parent goes away? That is `on delete`.
- Who owns the row, and who else may see it? That is the RLS condition.
- Which are the three most frequent queries? Those are the indexes.
- How many rows in a year? Partitioning and archiving wait until the answer is in the hundreds of millions.

## Defaults

| Choice | Use | Because |
|---|---|---|
| Key | `bigint generated always as identity` | Small and ordered. Use UUID when the id is created outside the database or must not be guessed. Prefer UUIDv7, which keeps inserts ordered |
| Text | `text`, with `check (length(x) <= n)` if there is a real limit | Changing a check is cheap |
| Money | `numeric(12,2)`, or cents in `bigint`, plus the currency | Floating types lose cents |
| Moment | `timestamptz` | The other type forgets the time zone |
| Calendar day | `date` | A birthday has no time zone |
| Fixed list | `text` with a `check`; a table when people edit the list | Removing an enum value is hard |
| Flexible data | `jsonb`, only for what you never filter, join or validate | Otherwise it is a column |
| Optional | `not null` unless absence means something | Every null is a question in each query |

Put rules in the database when breaking them corrupts data: `not null`, `unique`, `check`, `foreign key`. The application is one client among many.

Soft delete (`deleted_at`) only when someone needs to restore or audit. It changes every query, every unique constraint (use a partial unique index) and every policy.

Index the foreign keys. Postgres does not do it for you.

## Hand over

One migration with the tables, constraints, indexes, RLS, policies and grants together. Add `comment on` for what a name cannot say. Then follow [migrations.md](migrations.md).
