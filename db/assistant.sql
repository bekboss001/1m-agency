-- Помощник: ИИ для сотрудников вместо прежнего «Сценариста».
--
-- Что добавляется:
--   ai_notes           что помощник помнит: о клиенте, находки команды, за кем
--                      из конкурентов следить, обзор трендов и опыт агентства;
--   ai_client_context  слепок Instagram клиента, чтобы не ходить в Meta на
--                      каждом сообщении. Рекламных цифр в нём нет: только
--                      тексты объявлений с пометкой «сильнее» или «слабее»;
--   ai_budget_ok()     не потрачен ли месячный лимит на ИИ;
--   хранилище assistant — снимки экрана, приложенные к сообщениям.
--
-- Кто что видит: администратор всё, сотрудник своих клиентов (как везде, см.
-- db/staff_own_clients.sql), клиент ничего.
--
-- Выполнить в Supabase → SQL Editor после db/staff_own_clients.sql. Можно
-- выполнять повторно. Старые сценарии и переписка остаются на месте.

begin;

/* ── 1. Переписка ────────────────────────────────────────────────────────── */
--
-- Таблицы могли быть созданы раньше (db/ai.sql). Здесь то же самое, на случай
-- если их нет: без них помощнику негде хранить разговор.

create table if not exists public.ai_chats (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid references public.clients(id) on delete cascade,
  title       text not null default 'Новый чат',
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists public.ai_messages (
  id         uuid primary key default gen_random_uuid(),
  chat_id    uuid not null references public.ai_chats(id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null,
  author_id  uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.ai_usage (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references auth.users(id) on delete set null,
  client_id     uuid references public.clients(id) on delete set null,
  kind          text not null default 'chat',
  model         text,
  input_tokens  integer default 0,
  output_tokens integer default 0,
  cache_read_tokens integer default 0,
  cost_usd      numeric(10, 5) default 0,
  created_at    timestamptz not null default now()
);

-- Карточки ответа (сценарий, текст, идеи), ссылки и снимки лежат в meta.
alter table public.ai_messages add column if not exists meta jsonb;
alter table public.ai_messages add column if not exists seq bigserial;
create index if not exists ai_messages_seq_idx on public.ai_messages (chat_id, seq);
create index if not exists ai_chats_updated_idx on public.ai_chats (updated_at desc);
create index if not exists ai_usage_created_idx on public.ai_usage (created_at desc);

alter table public.ai_chats    enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_usage    enable row level security;

do $$
declare
  t text;
  p record;
  mine text := '(select public.is_admin()) or client_id in (select public.my_client_ids())
    or (client_id is null and created_by = (select auth.uid()) and (select public.is_staff()))';
begin
  -- Правила складываются по «или», поэтому прежние снимаем все.
  foreach t in array array['ai_chats', 'ai_messages', 'ai_usage'] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
  end loop;

  execute format('create policy ai_chats_read on public.ai_chats for select to authenticated using (%s)', mine);
  -- Чат заводят только от своего имени, иначе чужой можно было бы подбросить.
  execute format('create policy ai_chats_insert on public.ai_chats for insert to authenticated with check (created_by = (select auth.uid()) and (%s))', mine);
  execute format('create policy ai_chats_update on public.ai_chats for update to authenticated using (%s) with check (%s)', mine, mine);
  execute format('create policy ai_chats_delete on public.ai_chats for delete to authenticated using ((select public.is_admin()) or (created_by = (select auth.uid()) and (%s)))', mine);
end $$;

create policy ai_messages_read on public.ai_messages for select to authenticated
  using ((select public.is_staff()) and chat_id in (select id from public.ai_chats));
create policy ai_messages_insert on public.ai_messages for insert to authenticated
  with check ((select public.is_staff()) and chat_id in (select id from public.ai_chats));

-- Расход: свой видит каждый (по нему сервер считает часовой предел), весь —
-- администратор. Записать можно только на себя.
create policy ai_usage_read on public.ai_usage for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy ai_usage_insert on public.ai_usage for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_staff()));


/* ── 2. Что помощник помнит ──────────────────────────────────────────────── */

create table if not exists public.ai_notes (
  id         uuid primary key default gen_random_uuid(),
  -- memory      факт или правило; с клиентом — о нём, без клиента — для всех
  -- find        находка команды: чужой удачный приём
  -- competitor  аккаунт, за которым следим у клиента
  -- trend       недельный обзор трендов
  -- experience  опыт агентства без названий клиентов
  kind       text not null check (kind in ('memory', 'find', 'competitor', 'trend', 'experience')),
  client_id  uuid references public.clients(id) on delete cascade,
  text       text not null,
  meta       jsonb,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  constraint ai_notes_competitor_client check (kind <> 'competitor' or client_id is not null),
  constraint ai_notes_shared check (kind not in ('trend', 'experience', 'find') or client_id is null)
);
create index if not exists ai_notes_kind_idx on public.ai_notes (kind, created_at desc);
create index if not exists ai_notes_client_idx on public.ai_notes (client_id);

alter table public.ai_notes enable row level security;

drop policy if exists ai_notes_read on public.ai_notes;
create policy ai_notes_read on public.ai_notes for select to authenticated using (
  (select public.is_admin())
  or client_id in (select public.my_client_ids())
  or (client_id is null and (select public.is_staff()))
);
drop policy if exists ai_notes_insert on public.ai_notes;
create policy ai_notes_insert on public.ai_notes for insert to authenticated with check (
  created_by = (select auth.uid()) and (
    (select public.is_admin())
    or (kind in ('memory', 'find', 'competitor') and (
      client_id in (select public.my_client_ids())
      or (client_id is null and (select public.is_staff()))
    ))
  )
);
-- Общую запись убирает автор или администратор, запись о клиенте — его команда.
drop policy if exists ai_notes_delete on public.ai_notes;
create policy ai_notes_delete on public.ai_notes for delete to authenticated using (
  (select public.is_admin())
  or client_id in (select public.my_client_ids())
  or (client_id is null and created_by = (select auth.uid()) and (select public.is_staff())
      and kind in ('memory', 'find'))
);


/* ── 3. Слепок клиента ───────────────────────────────────────────────────── */

create table if not exists public.ai_client_context (
  client_id  uuid primary key references public.clients(id) on delete cascade,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.ai_client_context enable row level security;

drop policy if exists ai_client_context_staff on public.ai_client_context;
create policy ai_client_context_staff on public.ai_client_context for all to authenticated
  using ((select public.is_admin()) or client_id in (select public.my_client_ids()))
  with check ((select public.is_admin()) or client_id in (select public.my_client_ids()));

revoke all on public.ai_notes, public.ai_client_context from anon;
grant select, insert, delete on public.ai_notes to authenticated;
grant select, insert, update, delete on public.ai_client_context to authenticated;
grant all on public.ai_notes, public.ai_client_context to service_role;


/* ── 4. Месячный лимит ───────────────────────────────────────────────────── */
--
-- Сотруднику сумма не видна, функция отвечает только «можно» или «нельзя».

insert into public.app_settings (key, value) values ('ai_month_limit', '150'::jsonb)
on conflict (key) do nothing;

create or replace function public.ai_budget_ok()
returns boolean language sql security definer stable set search_path = public as $$
  select public.is_staff() and (
    select coalesce(sum(u.cost_usd), 0) from public.ai_usage u
    where u.created_at >= (date_trunc('month', now() at time zone 'Asia/Almaty') at time zone 'Asia/Almaty')
  ) < coalesce((
    select (s.value #>> '{}')::numeric from public.app_settings s
    where s.key = 'ai_month_limit' and (s.value #>> '{}') ~ '^[0-9]+(\.[0-9]+)?$'
  ), 150);
$$;
revoke all on function public.ai_budget_ok() from public, anon;
grant execute on function public.ai_budget_ok() to authenticated;


/* ── 5. Снимки экрана ────────────────────────────────────────────────────── */
--
-- Файл лежит в папке с номером чата: кто видит чат, тот видит и снимок.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('assistant', 'assistant', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists assistant_read on storage.objects;
create policy assistant_read on storage.objects for select to authenticated using (
  bucket_id = 'assistant' and (select public.is_staff())
  and (storage.foldername(name))[1] in (select id::text from public.ai_chats)
);
drop policy if exists assistant_insert on storage.objects;
create policy assistant_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'assistant' and (select public.is_staff())
  and (storage.foldername(name))[1] in (select id::text from public.ai_chats)
);

commit;

-- Проверка: должно вернуться пять строк со словом «есть».
select x.name as "что", case when x.ok then 'есть' else 'НЕТ' end as "готово" from (values
  ('переписка', to_regclass('public.ai_messages') is not null),
  ('память', to_regclass('public.ai_notes') is not null),
  ('слепок клиента', to_regclass('public.ai_client_context') is not null),
  ('лимит', to_regprocedure('public.ai_budget_ok()') is not null),
  ('снимки', exists (select 1 from storage.buckets where id = 'assistant'))
) x(name, ok);
