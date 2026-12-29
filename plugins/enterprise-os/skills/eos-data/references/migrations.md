# Migrations

For transactional migrations, read `new_problems` after rehearsal. A new catalog error blocks confirmation even when the SQL text only raised a warning. Fix it or obtain explicit acceptance for the exact risk before using `--accept`. Apply checks again inside its transaction. A new, unaccepted error rolls back the change and the migration record. Pre-existing findings stay visible in the audit. Nontransactional operations have no rollback rehearsal.

## Use the project's tool

Look for `supabase/migrations`, Prisma, Drizzle, Knex, Rails, Django, Alembic or Flyway. That tool keeps the history, so it applies the change. `eos data` lints and rehearses its SQL. `eos data apply` refuses to bypass a history it recognizes.

On Supabase: `supabase migration new <name>`, or edit `supabase/schemas/` and run `supabase db diff -f <name>` when the project uses declarative schemas. Test with `supabase db reset` locally. `supabase db push` sends it, after authorization. Never change the remote schema by hand and fix the history later.

Applied migrations are never edited. A correction is a new file.

## Expand, migrate, contract

Old and new code run together during a deploy. Every change must work with both:

1. **Expand.** Add the new column, table or index. Nothing old breaks.
2. **Migrate.** Publish code that writes to both. Fill old rows in batches.
3. **Contract.** After the old code is gone and the data was checked, remove the old structure, in another delivery.

A rename is never one step: it is these three.

## Safe forms

| Need | Do this |
|---|---|
| Index on a live table | `create index concurrently`, alone in its file. If it fails, drop the invalid index and repeat |
| Foreign key or check | `add constraint ... not valid`, then `validate constraint` in another file |
| Required column | Add it nullable, fill, add `check (x is not null) not valid`, validate, `set not null`, drop the check |
| Column with a fixed default | One step. Postgres does not rewrite the table |
| Column with a calculated default (`gen_random_uuid()`) | Add without default, fill in batches, then set the default |
| Unique rule | `create unique index concurrently`, then `add constraint ... unique using index` |
| Type change | New column, copy, swap. Direct change only on a small table, after reading `locks` |
| Fill many rows | Batches of 1,000 to 10,000 by key, one transaction each, outside the schema migration |
| New enum value | Alone in its file, before the file that uses it |

`eos data` uses a 3 second `lock_timeout`. Hitting it means someone is using the table: find out who with `eos data health` and try again later. Do not raise it, and remove `set lock_timeout = 0` from generated files. A migration waiting for a lock also stops everyone behind it.

A table with a few thousand rows forgives the direct form. Decide with `size` and `estimated_rows` from the rehearsal and say so.

## The way back

Write it before applying. For added structure, a file that removes it. For removed or overwritten data, only a copy works: a down migration recreates the column, not its content. Prefer fixing forward when the new code already wrote data.
