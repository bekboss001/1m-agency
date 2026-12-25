-- Сотрудник видит только своих клиентов. На телефоне и на компьютере.
--
-- Было: любой одобренный сотрудник читал и менял всех клиентов, их посты,
-- съёмки, рекламу и сценарии. Приложение на телефоне чужих прятало, но база
-- их всё равно отдавала.
--
-- Стало:
--   администратор  всё, как раньше;
--   сотрудник      клиенты, где он СММ или оператор, и всё, что к ним
--                  относится. Плюс съёмки, на которые он поставлен сам, даже
--                  если проект чужой: карточка такого клиента видна (название,
--                  адрес), но посты, статистика и сценарии — нет;
--   клиент         только свой кабинет, как раньше.
--
-- Кто «свой», решает карточка клиента (СММ и оператор) и привязка аккаунта к
-- сотруднику (profiles.employee_id). Сменили СММ у клиента — доступ переходит
-- сразу, ничего выдавать не нужно.
--
-- Заводить клиентов теперь может только администратор.
-- Бот, сверка и KPI ходят сервисным ключом, для них ничего не меняется.
--
-- Выполнить в Supabase → SQL Editor после db/security.sql и
-- db/client_portal.sql. Можно выполнять повторно. Последний запрос покажет,
-- сколько клиентов увидит каждый сотрудник: пришлите его результат.
--
-- Вернуть как было: ещё раз выполнить db/security.sql.

begin;

/* ── 1. Кто я и чьи клиенты ─────────────────────────────────────────────── */
--
-- SECURITY DEFINER: правило на clients, которое само читает clients, ушло бы в
-- бесконечный круг. Функции отвечают только про вошедшего и ничего не
-- принимают, поэтому спросить ими про другого человека нельзя.

create or replace function public.my_employee_id()
returns uuid language sql security definer stable set search_path = public as $$
  select employee_id from public.profiles
  where id = auth.uid() and is_approved is true
    and role is not null and role not in ('client', 'pending');
$$;

-- Мои клиенты: я СММ или оператор. Архивные тоже, у них остаётся история.
create or replace function public.my_client_ids()
returns setof uuid language sql security definer stable set search_path = public as $$
  select c.id from public.clients c
  where public.my_employee_id() in (c.smm_id, c.operator_id);
$$;

-- Клиенты, у которых я снимаю сам, хотя проект не мой: подмена. Старше двух
-- месяцев не считаем, иначе разовая подмена открывала бы карточку навсегда.
create or replace function public.my_shoot_client_ids()
returns setof uuid language sql security definer stable set search_path = public as $$
  select s.client_id from public.shoots s
  where public.my_employee_id() in (s.smm_id, s.operator_id)
    and s.status is distinct from 'cancelled'
    and s.shoot_date >= current_date - 60;
$$;

-- Занятое время команды для формы съёмки: когда и кто, без клиента и места.
-- Без этого СММ не узнает, что оператор в этот час уже снимает у другого.
create or replace function public.busy_shoots(p_from date, p_to date)
returns table (id uuid, shoot_date date, time_start time, operator_id uuid, smm_id uuid)
language sql security definer stable set search_path = public as $$
  select s.id, s.shoot_date, s.time_start::time, s.operator_id, s.smm_id
  from public.shoots s
  where public.is_staff()
    and s.shoot_date between p_from and p_to
    and s.status is distinct from 'cancelled';
$$;

do $$
declare f text;
begin
  foreach f in array array['my_employee_id()', 'my_client_ids()', 'my_shoot_client_ids()', 'busy_shoots(date, date)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- По этим колонкам база теперь ищет при каждом запросе сотрудника.
create index if not exists clients_smm_id_idx on public.clients (smm_id);
create index if not exists clients_operator_id_idx on public.clients (operator_id);
create index if not exists shoots_operator_id_idx on public.shoots (operator_id);


/* ── 2. Снять старые правила ─────────────────────────────────────────────── */
--
-- Все до одного: правила складываются по «или», и одно забытое «видят все»
-- отменило бы остальные.

do $$
declare
  t text;
  p record;
begin
  foreach t in array array[
    'clients', 'posts', 'shoots', 'client_months', 'content_plans', 'stories_daily',
    'instagram_media', 'instagram_accounts', 'instagram_snapshots',
    'tasks', 'task_comments', 'post_comments',
    'ai_chats', 'ai_messages', 'ai_scripts', 'ai_script_versions',
    'telegram_chats', 'telegram_jobs', 'telegram_polls', 'telegram_answers'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
  end loop;
end $$;


/* ── 3. Клиенты ─────────────────────────────────────────────────────────── */
--
-- (select …) вокруг функций не для красоты: так база считает их один раз на
-- запрос, а не на каждую строку.

create policy clients_read on public.clients
  for select to authenticated using (
    (select public.is_admin())
    or id in (select public.my_client_ids())
    or id in (select public.my_shoot_client_ids())
  );
create policy clients_update on public.clients
  for update to authenticated
  using ((select public.is_admin()) or id in (select public.my_client_ids()))
  with check ((select public.is_admin()) or id in (select public.my_client_ids()));
create policy clients_admin_insert on public.clients
  for insert to authenticated with check ((select public.is_admin()));
create policy clients_admin_delete on public.clients
  for delete to authenticated using ((select public.is_admin()));


/* ── 4. Всё, что принадлежит клиенту ─────────────────────────────────────── */

-- Сотрудник ведёт своих, клиент читает своё.
do $$
declare t text;
begin
  foreach t in array array['posts', 'client_months'] loop
    execute format('create policy %I on public.%I for all to authenticated
      using ((select public.is_admin()) or client_id in (select public.my_client_ids()))
      with check ((select public.is_admin()) or client_id in (select public.my_client_ids()))', t || '_staff', t);
    execute format('create policy %I on public.%I for select to authenticated using (client_id = (select public.my_client_id()))', t || '_client_read', t);
  end loop;
end $$;

-- Съёмка видна ещё и тому, кто на неё поставлен. Новую ставят только своему
-- клиенту, а перенести съёмку к чужому нельзя.
create policy shoots_read on public.shoots
  for select to authenticated using (
    (select public.is_admin())
    or client_id in (select public.my_client_ids())
    or (select public.my_employee_id()) in (smm_id, operator_id)
    or client_id = (select public.my_client_id())
  );
create policy shoots_insert on public.shoots
  for insert to authenticated
  with check ((select public.is_admin()) or client_id in (select public.my_client_ids()));
create policy shoots_update on public.shoots
  for update to authenticated
  using (
    (select public.is_admin())
    or client_id in (select public.my_client_ids())
    or (select public.my_employee_id()) in (smm_id, operator_id)
  )
  with check (
    (select public.is_admin())
    or client_id in (select public.my_client_ids())
    or client_id in (select public.my_shoot_client_ids())
  );
create policy shoots_delete on public.shoots
  for delete to authenticated
  using ((select public.is_admin()) or client_id in (select public.my_client_ids()));

-- Пишет сервер, остальные читают.
do $$
declare t text;
begin
  foreach t in array array['stories_daily', 'instagram_media'] loop
    execute format('create policy %I on public.%I for select to authenticated using (
      (select public.is_admin())
      or client_id in (select public.my_client_ids())
      or client_id = (select public.my_client_id()))', t || '_read', t);
  end loop;
end $$;
create policy instagram_media_admin_write on public.instagram_media
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Аккаунты Instagram и история подписчиков связаны с клиентом номером аккаунта.
create policy instagram_accounts_read on public.instagram_accounts
  for select to authenticated using (
    (select public.is_admin())
    or id in (select c.instagram_account_id from public.clients c where c.id in (select public.my_client_ids()))
  );
create policy instagram_accounts_admin_write on public.instagram_accounts
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

do $$
begin
  if to_regclass('public.instagram_snapshots') is not null then
    create policy instagram_snapshots_staff on public.instagram_snapshots
      for all to authenticated
      using ((select public.is_admin())
        or account_id in (select c.instagram_account_id from public.clients c where c.id in (select public.my_client_ids())))
      with check ((select public.is_admin())
        or account_id in (select c.instagram_account_id from public.clients c where c.id in (select public.my_client_ids())));
  end if;
end $$;


/* ── 5. Старые разделы: задачи, комментарии, контент-планы ──────────────── */
--
-- Приложение ими больше не пользуется, но строки с именами клиентов в базе
-- лежат, поэтому правило то же. Комментарий виден, если видна его запись.

do $$
begin
  if to_regclass('public.content_plans') is not null then
    create policy content_plans_staff on public.content_plans for all to authenticated
      using ((select public.is_admin()) or client_id in (select public.my_client_ids()))
      with check ((select public.is_admin()) or client_id in (select public.my_client_ids()));
  end if;
  if to_regclass('public.tasks') is not null then
    create policy tasks_staff on public.tasks for all to authenticated
      using ((select public.is_admin()) or client_id in (select public.my_client_ids())
        or assignee_id = (select public.my_employee_id()))
      with check ((select public.is_admin()) or client_id in (select public.my_client_ids())
        or (client_id is null and assignee_id = (select public.my_employee_id())));
  end if;
  if to_regclass('public.task_comments') is not null then
    create policy task_comments_staff on public.task_comments for all to authenticated
      using ((select public.is_staff()) and task_id in (select id from public.tasks))
      with check ((select public.is_staff()) and task_id in (select id from public.tasks));
  end if;
  if to_regclass('public.post_comments') is not null then
    create policy post_comments_staff on public.post_comments for all to authenticated
      using ((select public.is_staff()) and post_id in (select id from public.posts))
      with check ((select public.is_staff()) and post_id in (select id from public.posts));
  end if;
end $$;


/* ── 6. ИИ: сценарии и переписка ─────────────────────────────────────────── */
--
-- Без клиента запись видит только тот, кто её создал.

do $$
declare t text;
  mine text := '(select public.is_admin()) or client_id in (select public.my_client_ids())
    or (client_id is null and created_by = (select auth.uid()) and (select public.is_staff()))';
begin
  foreach t in array array['ai_chats', 'ai_scripts'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_read', t, mine);
    execute format('create policy %I on public.%I for insert to authenticated with check (%s)', t || '_insert', t, mine);
    execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', t || '_update', t, mine, mine);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.is_admin()) or (created_by = (select auth.uid()) and (%s)))', t || '_delete', t, mine);
  end loop;
  if to_regclass('public.ai_messages') is not null then
    create policy ai_messages_read on public.ai_messages for select to authenticated
      using ((select public.is_staff()) and chat_id in (select id from public.ai_chats));
    create policy ai_messages_insert on public.ai_messages for insert to authenticated
      with check ((select public.is_staff()) and chat_id in (select id from public.ai_chats));
  end if;
  if to_regclass('public.ai_script_versions') is not null then
    create policy ai_script_versions_read on public.ai_script_versions for select to authenticated
      using ((select public.is_staff()) and script_id in (select id from public.ai_scripts));
    create policy ai_script_versions_insert on public.ai_script_versions for insert to authenticated
      with check ((select public.is_staff()) and script_id in (select id from public.ai_scripts));
  end if;
end $$;


/* ── 7. Телеграм-бот: только администратор ───────────────────────────────── */
--
-- В вопросах бота названы клиенты, а раздел с ботом и так открыт одному
-- администратору.

do $$
declare t text;
begin
  foreach t in array array['telegram_chats', 'telegram_jobs', 'telegram_polls', 'telegram_answers'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('create policy %I on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t || '_admin', t);
  end loop;
end $$;

commit;


/* ── Проверка: сколько клиентов увидит каждый ───────────────────────────── */
--
-- «Нет привязки» или 0 клиентов значит, что человек откроет пустое
-- приложение. Привязка — profiles.employee_id, клиенты — СММ и оператор в
-- карточке клиента.

select
  coalesce(nullif(p.full_name, ''), p.email) as "аккаунт",
  p.role as "роль",
  coalesce(e.name, '— нет привязки') as "сотрудник",
  case when p.role = 'admin' then 'все'
       else (select count(*) from public.clients c
             where c.is_active and p.employee_id in (c.smm_id, c.operator_id))::text end as "активных клиентов"
from public.profiles p
left join public.employees e on e.id = p.employee_id
where p.is_approved and p.role not in ('client', 'pending')
order by p.role = 'admin', e.name nulls first, 1;
