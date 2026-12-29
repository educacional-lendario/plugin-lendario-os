# Operations

## First setup

1. Supabase: `supabase init` and `supabase start` for a local database. Other Postgres: a local server or container of the same major version as production.
2. Put the local address in an ignored env file. Keep production under another variable name and pass it with `--env`, so it is never the default.
3. Give the assistant a read-only role for production. Use one with write access only for the authorized change. `eos data query` blocks known functions with side effects, but only the role's own limits are a real barrier.
4. `eos data check` and read `warnings`.

## Copy and restore

`eos data snapshot` writes the dump and its JSON receipt to `.eos-data/snapshots/` with mode `0600`. It preserves existing parent rules and adds scoped rules in the snapshots folder if needed. In Git it checks both paths before export and again before moving the files out of protected staging. `git_ignored: true` confirms both checks. Outside Git it returns `null`. On `snapshot_not_private`, inspect the index and ignore rules before retrying. Never force-add these files. Ask before deleting a copy.

A copy that was never restored is a hope. Test it in an empty database: `eos data restore <file> --to RESTORE_DATABASE_URL`, then compare counts of the main tables. The restore refuses a database that already has tables. On Supabase the copy leaves out the platform's own schemas, `auth` users included, so restore it into another Supabase project.

To recover part of the data, restore beside the original, compare, and bring back only the missing rows through a reviewed migration. `pg_dump` covers one database: roles, storage files and secrets need their own copy. For large or critical databases rely on the provider's point-in-time recovery and confirm its window before the change.

## Loading a CSV

```
eos data load products products.csv --key sku --on-conflict update
```

Without `--confirm` it loads everything, counts and undoes. `overwritten` counts the rows that already existed; replacing them needs a copy, as any data loss does. The header must match the column names. An empty field becomes null. Rows that repeat the key inside the file are an error for `update`: fix the source. For messy files, load into a staging table with `text` columns and convert with SQL, so the original stays intact.

## Something is wrong now

Look before acting, and write down the time and what you saw.

1. `eos data health`. Read `blocked`, `long_transactions` and `connections`.
2. **Blocked sessions:** find the first in the chain (`blocked_by`). Ask who owns it. `select pg_cancel_backend(<pid>)` stops the query; `pg_terminate_backend` drops the connection and undoes its work. Both affect someone, so the person decides and runs it.
3. **Connections full:** look for `idle_in_transaction`. The cause is in the application. A higher limit only delays it.
4. **Disk full:** do not delete files or run `vacuum full`, which needs more space. Look for abandoned replication slots, then grow the disk.
5. **Wrong data written:** stop the writer first. Note the exact time for a point-in-time recovery. Copy the current state before correcting it.
6. **Key leaked:** revoke it, then look for misuse. Removing it from the code does not revoke it.

Afterwards, record the cause and the check that would have caught it.

## Routine

Monthly: `eos data audit`, `eos data health`, a restore test, and a look at the growth of the largest tables. Fix errors first. Agree with the person on which warnings to accept and note them in the project.
