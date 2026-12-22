-- Коррекция KPI владельцем: задержки не по вине сотрудника.
--
-- KPI считается автоматически (src/lib/staffKpi.js), но бывает, что пост не
-- вышел, потому что клиент не согласовал, съёмку отменили, Instagram лежал.
-- Такие случаи владелец отмечает здесь, и KPI пересчитывается без них.
--
-- Три вида записи:
--   excuse    — один пропущенный день не учитывается. metric: 'stories'
--               (норма сторис) или 'onTime' (выкладка в срок); client_id и day.
--   plan_cut  — план постов клиента в этом месяце меньше на amount.
--               metric = 'plan', client_id, month, amount.
--   override  — итоговый процент KPI за месяц выставлен вручную.
--               metric любой из трёх, month, amount = процент 0–100.
--
-- Причина обязательна: через месяц владелец сам должен понять, за что зачёл.
-- Сотруднику ни поправка, ни причина не видны (db/kpi_adjustments_private.sql),
-- он видит только готовый итог: его считает сервер, api/kpi.js.
--
-- Выполнить один раз в Supabase → SQL Editor.

create table if not exists public.kpi_adjustments (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  kind        text not null check (kind in ('excuse', 'plan_cut', 'override')),
  metric      text not null check (metric in ('stories', 'plan', 'onTime')),
  client_id   uuid references public.clients (id) on delete cascade,
  day         date,                 -- excuse: зачтённый день
  month       date not null,        -- первое число месяца
  amount      integer,              -- plan_cut: на сколько меньше план; override: процент
  reason      text not null check (length(trim(reason)) > 0),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),

  check (kind <> 'excuse'   or (client_id is not null and day is not null and metric in ('stories', 'onTime'))),
  check (kind <> 'plan_cut' or (client_id is not null and metric = 'plan' and amount > 0)),
  check (kind <> 'override' or (amount between 0 and 100))
);

-- Один день зачитывается один раз, и итог месяца по метрике один.
create unique index if not exists kpi_adj_excuse_uq
  on public.kpi_adjustments (employee_id, metric, client_id, day) where kind = 'excuse';
create unique index if not exists kpi_adj_plan_uq
  on public.kpi_adjustments (employee_id, client_id, month) where kind = 'plan_cut';
create unique index if not exists kpi_adj_override_uq
  on public.kpi_adjustments (employee_id, metric, month) where kind = 'override';
create index if not exists kpi_adj_month_idx on public.kpi_adjustments (month);

alter table public.kpi_adjustments enable row level security;

-- Читает тоже только владелец.
drop policy if exists kpi_adj_read on public.kpi_adjustments;
create policy kpi_adj_read on public.kpi_adjustments
  for select to authenticated using (public.is_admin());

-- Пишет и удаляет только владелец. is_admin() из db/profiles_admin_policies.sql.
drop policy if exists kpi_adj_insert on public.kpi_adjustments;
create policy kpi_adj_insert on public.kpi_adjustments
  for insert to authenticated with check (public.is_admin());

drop policy if exists kpi_adj_update on public.kpi_adjustments;
create policy kpi_adj_update on public.kpi_adjustments
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists kpi_adj_delete on public.kpi_adjustments;
create policy kpi_adj_delete on public.kpi_adjustments
  for delete to authenticated using (public.is_admin());
