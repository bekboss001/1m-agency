-- Поправки KPI видит только владелец.
--
-- Раньше таблицу kpi_adjustments мог прочитать любой вошедший сотрудник.
-- Теперь её читает только администратор, а сотруднику итог считает сервер
-- (api/kpi.js) и отдаёт без пометок и причин.
--
-- Данные не меняются: сами поправки остаются на месте.
-- Выполнить один раз в Supabase → SQL Editor.

drop policy if exists kpi_adj_read on public.kpi_adjustments;
create policy kpi_adj_read on public.kpi_adjustments
  for select to authenticated using (public.is_admin());

-- Проверка: в ответе у kpi_adj_read должно стоять is_admin().
select policyname, cmd, qual from pg_policies
where schemaname = 'public' and tablename = 'kpi_adjustments' and cmd = 'SELECT';
