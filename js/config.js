// Настройки подключения к Supabase.
// Supabase Dashboard → Project Settings → API:
//   Project URL  → SUPABASE_URL
//   anon public  → SUPABASE_ANON_KEY
// Эти значения публичны по дизайну Supabase; доступ ограничивают RLS-политики.
export const SUPABASE_URL = 'https://mjntlehokxxfslpphvye.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_3ZJQpGMTHVtO2jokMNWtjw_4NwtgORJ';

// Схема БД приложения (таблицы и функция server_now — см. supabase/schema.sql).
// Должна быть в Supabase Dashboard → Integrations → Data API → Settings →
// Exposed schemas: schema.sql добавляет её сам (public, studentgrades, blitz).
export const SUPABASE_SCHEMA = 'blitz';
