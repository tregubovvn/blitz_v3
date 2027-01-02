-- ============================================================
--  «Блиц-опрос» — схема БД для Supabase
--  Выполнить один раз в Supabase Dashboard → SQL Editor.
--
--  Все таблицы и функция серверного времени создаются в отдельной
--  схеме blitz; в конце файла схема добавляется в Exposed schemas
--  (PostgREST) и в публикацию supabase_realtime (Realtime).
--
--  Модель доступа: как и в прежней версии на nginx/WebDAV, логинов нет —
--  студент входит по коду комнаты и ФИО. Поэтому RLS-политики схемы blitz
--  намеренно разрешают роли anon читать и писать её таблицы.
--  Это учебный сценарий: не храните здесь персональные данные.
-- ============================================================

create schema if not exists blitz;
grant usage on schema blitz to anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 1. Таблицы
-- ------------------------------------------------------------

-- Комната = один тест. Состояние раунда и итоги — в этой же строке.
create table if not exists blitz.rooms (
  code text primary key check (code ~ '^[A-Z0-9]{1,12}$'),
  status text not null default 'lobby' check (status in ('lobby', 'active', 'judge', 'done')),
  round int not null default 0,                    -- номер текущего/последнего раунда
  type text check (type in ('choice', 'text')),    -- тип раунда
  duration int,                                    -- длительность раунда, с
  topic text not null default 'Тестирование студентов',
  started_at timestamptz,                          -- старт раунда (время сервера)
  last_correct text,                               -- правильный ответ последнего раунда
  groups jsonb not null default '{"gold": 50, "silver": 30, "bronze": 20}'::jsonb,
  team_mode boolean not null default false,
  team_size int not null default 0,
  teams jsonb not null default '[]'::jsonb,        -- [{name, sids[], names[]}]
  standings jsonb,                                 -- итоговая таблица (status = 'done')
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

-- Студенты комнаты. sid — стабильный id устройства (localStorage).
create table if not exists blitz.students (
  room_code text not null references blitz.rooms(code) on delete cascade,
  sid text not null,
  name text not null,
  created_at timestamptz not null default now(),
  primary key (room_code, sid)
);

-- Ответы студентов: один ответ на студента за раунд.
create table if not exists blitz.answers (
  room_code text not null references blitz.rooms(code) on delete cascade,
  round int not null,
  sid text not null,
  name text not null,
  answer text,
  elapsed real not null default 0,                 -- время на ответ, с
  skip boolean not null default false,             -- намеренный пропуск (−3)
  created_at timestamptz not null default now(),
  primary key (room_code, round, sid),
  foreign key (room_code, sid) references blitz.students(room_code, sid) on delete cascade
);

-- Бонусы студента (×2, ×3, «Время»): номер раунда, на который заряжен бонус.
create table if not exists blitz.bonuses (
  room_code text not null references blitz.rooms(code) on delete cascade,
  sid text not null,
  name text not null,
  double_round int,
  triple_round int,
  time_round int,
  used jsonb not null default '[]'::jsonb,         -- израсходованные бонусы: ['double', ...]
  updated_at timestamptz not null default now(),
  primary key (room_code, sid),
  foreign key (room_code, sid) references blitz.students(room_code, sid) on delete cascade
);

-- Накопленные очки студентов комнаты.
create table if not exists blitz.scores (
  room_code text not null references blitz.rooms(code) on delete cascade,
  sid text not null,
  name text not null,
  points int not null default 0,
  correct int not null default 0,
  wrong int not null default 0,
  skips int not null default 0,
  streak int not null default 0,
  time_sec real not null default 0,
  updated_at timestamptz not null default now(),
  primary key (room_code, sid),
  foreign key (room_code, sid) references blitz.students(room_code, sid) on delete cascade
);

-- Проведённые раунды (для статистики и аудита).
create table if not exists blitz.rounds (
  room_code text not null references blitz.rooms(code) on delete cascade,
  n int not null,
  type text not null,
  duration int not null,
  correct_key text,
  created_at timestamptz not null default now(),
  primary key (room_code, n)
);

-- Статистика завершённых тестов (вместо stats.json).
create table if not exists blitz.stats (
  id uuid primary key default gen_random_uuid(),
  date timestamptz not null default now(),
  topic text not null,
  room text not null,
  rounds int not null default 0,
  teams jsonb not null default '[]'::jsonb,
  students jsonb not null default '[]'::jsonb
);

create index if not exists stats_date_idx on blitz.stats (date desc);

-- ------------------------------------------------------------
-- 2. Серверное время
--    Замена заголовку Date из nginx: студенты и преподаватель
--    синхронизируют часы по времени PostgreSQL (миллисекунды epoch).
-- ------------------------------------------------------------
create or replace function blitz.server_now()
returns double precision
language sql
stable
as $$
  select (extract(epoch from clock_timestamp()) * 1000)::double precision;
$$;

-- ------------------------------------------------------------
-- 3. RLS и права
--    Приложение без логинов: anon получает полный доступ к таблицам
--    схемы blitz (аналог открытого WebDAV-каталога в старой версии).
-- ------------------------------------------------------------
alter table blitz.rooms    enable row level security;
alter table blitz.students enable row level security;
alter table blitz.answers  enable row level security;
alter table blitz.bonuses  enable row level security;
alter table blitz.scores   enable row level security;
alter table blitz.rounds   enable row level security;
alter table blitz.stats    enable row level security;

drop policy if exists blitz_anon_all on blitz.rooms;
create policy blitz_anon_all on blitz.rooms
  for all to anon, authenticated using (true) with check (true);

drop policy if exists blitz_anon_all on blitz.students;
create policy blitz_anon_all on blitz.students
  for all to anon, authenticated using (true) with check (true);

drop policy if exists blitz_anon_all on blitz.answers;
create policy blitz_anon_all on blitz.answers
  for all to anon, authenticated using (true) with check (true);

drop policy if exists blitz_anon_all on blitz.bonuses;
create policy blitz_anon_all on blitz.bonuses
  for all to anon, authenticated using (true) with check (true);

drop policy if exists blitz_anon_all on blitz.scores;
create policy blitz_anon_all on blitz.scores
  for all to anon, authenticated using (true) with check (true);

drop policy if exists blitz_anon_all on blitz.rounds;
create policy blitz_anon_all on blitz.rounds
  for all to anon, authenticated using (true) with check (true);

drop policy if exists blitz_anon_all on blitz.stats;
create policy blitz_anon_all on blitz.stats
  for all to anon, authenticated using (true) with check (true);

grant all on all tables in schema blitz to anon, authenticated, service_role;
grant execute on all functions in schema blitz to anon, authenticated, service_role;

alter default privileges in schema blitz
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema blitz
  grant execute on functions to anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 4. Realtime: таблицы в публикации supabase_realtime.
--    Клиент подписывается на изменения и перечитывает данные
--    (опрос раз в несколько секунд остаётся запасным вариантом).
-- ------------------------------------------------------------
alter table blitz.rooms    replica identity full;
alter table blitz.students replica identity full;
alter table blitz.answers  replica identity full;
alter table blitz.bonuses  replica identity full;
alter table blitz.scores   replica identity full;
alter table blitz.rounds   replica identity full;

do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['rooms', 'students', 'answers', 'bonuses', 'scores', 'rounds'] loop
      begin
        execute format('alter publication supabase_realtime add table blitz.%I', t);
      exception when duplicate_object then
        null;  -- таблица уже в публикации
      end;
    end loop;
  end if;
end $$;

-- ------------------------------------------------------------
-- 5. Открываем схему для PostgREST (Data API).
--    То же самое можно сделать в Dashboard → Integrations → Data API →
--    Settings → Exposed schemas (добавить blitz).
--    В списке сохраняются и схемы других приложений проекта.
-- ------------------------------------------------------------
alter role authenticator set pgrst.db_schemas = 'public, studentgrades, blitz, studentresults';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
