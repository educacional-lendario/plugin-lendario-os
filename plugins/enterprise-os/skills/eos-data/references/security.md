# Security and RLS

## On Supabase, the browser talks to the database

`anon` and `authenticated` reach every table they have a grant on. RLS decides the rows. Both are needed:

- **Grant** opens the table to a role. Since 2026, Supabase no longer grants new `public` tables to the API automatically, so migrations must do it. "permission denied for table" is a missing grant. Do not answer it by turning RLS off.
- **Policy** filters rows. An empty result with no error is usually RLS.

The service role skips RLS. It belongs only on a server.

```sql
alter table public.orders enable row level security;
grant select, insert, update, delete on public.orders to authenticated;

create policy orders_read on public.orders for select to authenticated
  using ((select auth.uid()) = user_id);
create policy orders_add on public.orders for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy orders_edit on public.orders for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy orders_remove on public.orders for delete to authenticated
  using ((select auth.uid()) = user_id);
create index concurrently orders_user_id on public.orders (user_id); -- in its own file
```

- One policy per operation. `using` chooses which rows can be touched, `with check` what they may become.
- Wrap `auth.uid()` in `select`, so it runs once instead of once per row. Index the column it compares.
- Permissive policies add up with OR. One loose policy defeats the strict ones. Use `as restrictive` for a rule nobody escapes.
- An update also needs a select policy when it filters or returns rows.

## Teams and roles

Look membership up in a table, through a function in a schema the API does not expose:

```sql
create function private.my_teams() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select team_id from public.members where user_id = (select auth.uid())
$$;
revoke execute on function private.my_teams() from public;
grant execute on function private.my_teams() to authenticated;
-- policy: using (team_id in (select private.my_teams()))
```

This also avoids endless recursion when the members table has its own policy. Roles come from `app_metadata` or a table. `user_metadata` is written by the user.

## Common holes

`eos data audit --only security` looks for these: RLS off on a reachable table, policies on a table with RLS off, `using (true)` on writes, views without `security_invoker`, functions with owner rights and an open `search_path` or executable by anyone, reachable materialized views.

It does not see: policies that are wrong but well written, columns that some readers should not see, storage buckets, keys inside the browser bundle, realtime channels. Check those by reading.

## Prove it

Reading a policy is not proof. Use two real users with rows each, in a local or staging database:

```
eos data rls orders --owner user_id --users <uuid A>,<uuid B> --writes
```

It acts as each user and as a visitor, tries to read, change and delete everything, and undoes it. Then write a test for what it does not cover: inserting a row in someone else's name, and access through teams. If the project has database tests (`supabase test db`), keep the cases there.

Without Supabase: `--role <app role> --setting app.user_id` for policies that read `current_setting('app.user_id', true)`. The table owner and superusers ignore RLS, so the application must connect as another role, or use `force row level security`.
