-- Отметка о приходе в офис по QR-коду у входа.
--
-- Сотрудник сканирует код в приложении, база сама ставит время. Телефон время
-- не присылает: переведённые часы ничего не дадут. Место телефон присылает
-- один раз, в момент отметки; хранится только расстояние до офиса, координаты
-- сотрудника не записываются.
--
--   office_rules  начало дня, запас, рабочие дни, с какого числа считаем.
--                 Читают сотрудники, меняет владелец.
--   office_point  код и точка офиса. Видит только владелец: иначе код можно
--                 было бы прочитать, не приходя.
--   office_marks  отметки, одна в день, первая. Сотрудник видит свои. Записать
--                 отметку можно только функцией office_check_in.
--
-- Опоздание здесь не хранится: его считает src/lib/staffKpi.js, потому что оно
-- зависит от съёмок. Утром съёмка до 11:00 — день в счёт не идёт.
--
-- Поправка владельца «день не считать» лежит в kpi_adjustments, как и остальные,
-- и сотруднику не видна.
--
-- Выполнить в Supabase → SQL Editor после db/staff_own_clients.sql и
-- db/kpi_adjustments_private.sql. Можно выполнять повторно.

begin;

/* ── 1. Таблицы ─────────────────────────────────────────────────────────── */

create table if not exists public.office_rules (
  id         boolean primary key default true check (id),
  starts_on  date,                                  -- пусто: ещё не включено
  start_time time not null default '10:00',
  grace_min  integer not null default 10 check (grace_min between 0 and 60),
  days       integer[] not null default '{1,2,4,5}', -- 0 воскресенье … 6 суббота
  closed     date[] not null default '{}'           -- праздники, офис закрыт
);
insert into public.office_rules default values on conflict do nothing;

create table if not exists public.office_point (
  id       boolean primary key default true check (id),
  code     text not null default replace(gen_random_uuid()::text, '-', ''),
  lat      double precision,
  lon      double precision,
  radius_m integer not null default 200 check (radius_m between 50 and 2000)
);
insert into public.office_point default values on conflict do nothing;

create table if not exists public.office_marks (
  employee_id uuid not null references public.employees (id) on delete cascade,
  day         date not null,
  arrived_at  timestamptz not null default now(),
  place       text not null check (place in ('ok', 'unknown')),
  distance_m  integer,
  primary key (employee_id, day)
);
create index if not exists office_marks_day_idx on public.office_marks (day);

/* ── 2. Кто что видит ───────────────────────────────────────────────────── */

alter table public.office_rules enable row level security;
alter table public.office_point enable row level security;
alter table public.office_marks enable row level security;

revoke all on public.office_rules, public.office_point, public.office_marks from anon, authenticated;
grant select, update on public.office_rules, public.office_point to authenticated;
grant select on public.office_marks to authenticated;
grant select on public.office_rules, public.office_point, public.office_marks to service_role;

drop policy if exists office_rules_read on public.office_rules;
create policy office_rules_read on public.office_rules
  for select to authenticated using (public.is_staff());
drop policy if exists office_rules_write on public.office_rules;
create policy office_rules_write on public.office_rules
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists office_point_read on public.office_point;
create policy office_point_read on public.office_point
  for select to authenticated using (public.is_admin());
drop policy if exists office_point_write on public.office_point;
create policy office_point_write on public.office_point
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists office_marks_read on public.office_marks;
create policy office_marks_read on public.office_marks
  for select to authenticated using (public.is_admin() or employee_id = public.my_employee_id());

/* ── 3. Отметиться ──────────────────────────────────────────────────────── */
--
-- Ответ: { arrived_at, repeat, place } или { error, distance }.
--   no_employee  аккаунт не привязан к карточке сотрудника
--   code         код не тот (или владелец его сменил)
--   far          телефон далеко от офиса
-- Место неизвестно или слишком приблизительно — отметка всё равно ставится, но
-- с пометкой: плохой GPS не должен делать человека опоздавшим.

create or replace function public.office_check_in(
  p_code text, p_lat double precision default null, p_lon double precision default null, p_accuracy double precision default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_emp   uuid := public.my_employee_id();
  v_point public.office_point;
  v_mark  public.office_marks;
  v_day   date := ((now() at time zone 'utc') + interval '5 hours')::date; -- Астана
  v_acc   double precision := greatest(coalesce(p_accuracy, 0), 0);
  v_dist  double precision;
  v_place text := 'unknown';
begin
  if v_emp is null then return jsonb_build_object('error', 'no_employee'); end if;

  select * into v_point from public.office_point;
  if p_code is null or p_code is distinct from v_point.code then return jsonb_build_object('error', 'code'); end if;

  -- Первая отметка дня главная: повторный скан её не меняет.
  select * into v_mark from public.office_marks where employee_id = v_emp and day = v_day;
  if found then return jsonb_build_object('arrived_at', v_mark.arrived_at, 'repeat', true, 'place', v_mark.place); end if;

  if p_lat is not null and p_lon is not null and v_point.lat is not null and v_point.lon is not null then
    v_dist := 2 * 6371000 * asin(least(1, sqrt(
      power(sin(radians(p_lat - v_point.lat) / 2), 2)
      + cos(radians(v_point.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lon - v_point.lon) / 2), 2))));
    -- Погрешность телефона толкуем в пользу человека.
    if v_dist - v_acc > v_point.radius_m then
      return jsonb_build_object('error', 'far', 'distance', round(v_dist));
    end if;
    if v_acc <= 300 then v_place := 'ok'; end if;
  end if;

  insert into public.office_marks (employee_id, day, place, distance_m)
  values (v_emp, v_day, v_place, round(v_dist)::integer)
  on conflict (employee_id, day) do nothing;
  select * into v_mark from public.office_marks where employee_id = v_emp and day = v_day;
  return jsonb_build_object('arrived_at', v_mark.arrived_at, 'repeat', false, 'place', v_mark.place);
end $$;

revoke all on function public.office_check_in(text, double precision, double precision, double precision) from public, anon;
grant execute on function public.office_check_in(text, double precision, double precision, double precision) to authenticated;

/* ── 4. Поправки владельца: новая метрика office ────────────────────────── */
--
-- Прежние проверки требовали клиента у каждого зачтённого дня, а у прихода в
-- офис клиента нет. Меняются только проверки, сами поправки остаются.

do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.kpi_adjustments'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%metric%'
  loop execute format('alter table public.kpi_adjustments drop constraint %I', c.conname); end loop;
end $$;
alter table public.kpi_adjustments
  add constraint kpi_adj_metric_ck check (metric in ('stories', 'plan', 'onTime', 'office')),
  add constraint kpi_adj_excuse_ck check (kind <> 'excuse' or (day is not null and (
    (metric in ('stories', 'onTime') and client_id is not null) or (metric = 'office' and client_id is null)))),
  add constraint kpi_adj_cut_ck check (kind <> 'plan_cut' or (client_id is not null and metric = 'plan' and amount > 0));
create unique index if not exists kpi_adj_office_uq
  on public.kpi_adjustments (employee_id, day) where kind = 'excuse' and metric = 'office';

commit;

-- Проверка: рабочие дни {1,2,4,5}, начало 10:00, код есть, отметок пока нет.
select r.days, r.start_time, r.grace_min, r.starts_on, length(p.code) = 32 as code_ready,
  (select count(*) from public.office_marks) as marks
from public.office_rules r, public.office_point p;
