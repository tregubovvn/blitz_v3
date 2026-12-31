'use strict';

/* =====================================================================
   Блиц-опрос — доступ к данным в Supabase (таблицы схемы blitz),
   Realtime-подписки и серверное время.
   ===================================================================== */

import { supabase } from './supabase.js';
import { SUPABASE_SCHEMA } from './config.js';
import {
  normRoom, roomToRow, normBonus, bonusToRow, normScore, scoreToRow
} from './core.js';

function fail(error) {
  const e = new Error((error && error.message) || 'Ошибка Supabase');
  if (error) { e.code = error.code; e.details = error.details; e.hint = error.hint; }
  throw e;
}

/* ---------------- серверное время ----------------
   RPC server_now() возвращает время PostgreSQL в миллисекундах epoch.
   Точная синхронизация часов не требуется: смещение используется только
   чтобы студенты, зашедшие в середине раунда, видели оставшееся время. */
let _clockOffset = 0;
let _clockSyncedAt = 0;

export async function syncClock(force) {
  if (!force && Date.now() - _clockSyncedAt < 30000) return;
  try {
    const { data, error } = await supabase.rpc('server_now');
    if (error) return;
    const ms = Number(data);
    if (!isFinite(ms) || ms <= 0) return;
    _clockOffset = ms - Date.now();
    _clockSyncedAt = Date.now();
  } catch (e) { /* нет связи — используем локальные часы */ }
}

export function serverNow() { return Date.now() + _clockOffset; }

/* ---------------- проверка связи ---------------- */
export async function dbPing() {
  const { error } = await supabase.from('rooms').select('code').limit(1);
  if (error) fail(error);
  return true;
}

/* ---------------- комнаты ---------------- */
export async function dbGetRoom(code) {
  const { data, error } = await supabase.from('rooms').select('*').eq('code', code).maybeSingle();
  if (error) fail(error);
  return normRoom(data);
}

export async function dbCreateRoom(st) {
  const { data, error } = await supabase.from('rooms').insert(roomToRow(st)).select().single();
  if (error) fail(error);
  return normRoom(data);
}

/* Обновление комнаты. Если комнаты уже нет (удалена) — ошибка. */
export async function dbSaveRoom(st) {
  const row = roomToRow(st);
  delete row.code;
  const { data, error } = await supabase.from('rooms').update(row).eq('code', st.code).select().maybeSingle();
  if (error) fail(error);
  if (!data) throw new Error('Комната не найдена');
  return normRoom(data);
}

/* Удаление комнаты: каскадом (FK on delete cascade) стираются студенты,
   ответы, бонусы, очки и раунды. */
export async function dbDeleteRoom(code) {
  const { error } = await supabase.from('rooms').delete().eq('code', code);
  if (error) fail(error);
}

export async function dbRoomsByStatus(status) {
  const { data, error } = await supabase.from('rooms').select('code').eq('status', status);
  if (error) fail(error);
  return (data || []).map(function (r) { return r.code; });
}

/* ---------------- студенты ---------------- */
export async function dbGetStudents(room) {
  const { data, error } = await supabase.from('students')
    .select('sid, name, created_at').eq('room_code', room);
  if (error) fail(error);
  const out = {};
  (data || []).forEach(function (s) {
    out[s.sid] = { name: s.name, at: s.created_at || '' };
  });
  return out;
}

/* Создаём профиль один раз: повторный вход (обновление страницы)
   не перезаписывает имя и не сбрасывает результаты. */
export async function dbAddStudent(room, sid, name) {
  const { error } = await supabase.from('students').upsert(
    { room_code: room, sid: sid, name: name },
    { onConflict: 'room_code,sid', ignoreDuplicates: true }
  );
  if (error) fail(error);
}

/* Удаление студента: каскадом удаляются его ответы, бонусы и очки. */
export async function dbDeleteStudent(room, sid) {
  const { error } = await supabase.from('students')
    .delete().eq('room_code', room).eq('sid', sid);
  if (error) fail(error);
}

export async function dbDeleteAllStudents(room) {
  const { error } = await supabase.from('students').delete().eq('room_code', room);
  if (error) fail(error);
}

/* ---------------- ответы ---------------- */
export async function dbGetAnswers(room, round) {
  const { data, error } = await supabase.from('answers')
    .select('sid, name, answer, elapsed, skip')
    .eq('room_code', room).eq('round', round);
  if (error) fail(error);
  const out = {};
  (data || []).forEach(function (a) {
    out[a.sid] = { name: a.name, answer: a.answer, elapsed: +a.elapsed || 0, skip: !!a.skip };
  });
  return out;
}

export async function dbGetMyAnswer(room, round, sid) {
  const { data, error } = await supabase.from('answers')
    .select('answer, elapsed, skip')
    .eq('room_code', room).eq('round', round).eq('sid', sid).maybeSingle();
  if (error) fail(error);
  return data ? { answer: data.answer, elapsed: +data.elapsed || 0, skip: !!data.skip } : null;
}

/* Один ответ на студента за раунд: повторная запись игнорируется (PK). */
export async function dbPutAnswer(room, round, a) {
  const { error } = await supabase.from('answers').upsert({
    room_code: room,
    round: round,
    sid: a.sid,
    name: a.name,
    answer: a.answer == null ? null : String(a.answer),
    elapsed: +a.elapsed || 0,
    skip: !!a.skip
  }, { onConflict: 'room_code,round,sid', ignoreDuplicates: true });
  if (error) fail(error);
}

/* ---------------- бонусы (×2, ×3, «Время») ---------------- */
export async function dbGetBonuses(room) {
  const { data, error } = await supabase.from('bonuses').select('*').eq('room_code', room);
  if (error) fail(error);
  const out = {};
  (data || []).forEach(function (b) { out[b.sid] = normBonus(b); });
  return out;
}

export async function dbGetBonus(room, sid) {
  const { data, error } = await supabase.from('bonuses').select('*')
    .eq('room_code', room).eq('sid', sid).maybeSingle();
  if (error) fail(error);
  return data ? normBonus(data) : null;
}

export async function dbSaveBonus(room, b) {
  const row = bonusToRow(room, b);
  row.updated_at = new Date().toISOString();
  const { error } = await supabase.from('bonuses').upsert(row, { onConflict: 'room_code,sid' });
  if (error) fail(error);
}

/* ---------------- очки студентов ---------------- */
export async function dbGetScores(room) {
  const { data, error } = await supabase.from('scores').select('*').eq('room_code', room);
  if (error) fail(error);
  const out = {};
  (data || []).forEach(function (s) { out[s.sid] = normScore(s); });
  return out;
}

export async function dbSaveScores(room, scores) {
  const rows = Object.keys(scores || {}).map(function (sid) {
    const row = scoreToRow(room, sid, scores[sid]);
    row.updated_at = new Date().toISOString();
    return row;
  });
  if (!rows.length) return;
  const { error } = await supabase.from('scores').upsert(rows, { onConflict: 'room_code,sid' });
  if (error) fail(error);
}

/* ---------------- раунды ---------------- */
export async function dbGetRounds(room) {
  const { data, error } = await supabase.from('rounds').select('*')
    .eq('room_code', room).order('n', { ascending: true });
  if (error) fail(error);
  return (data || []).map(function (r) {
    return {
      n: +r.n, type: r.type, duration: +r.duration || 0,
      correctKey: r.correct_key == null ? null : r.correct_key
    };
  });
}

export async function dbSaveRound(room, meta) {
  const { error } = await supabase.from('rounds').upsert({
    room_code: room, n: meta.n, type: meta.type, duration: meta.duration,
    correct_key: meta.correctKey == null ? null : meta.correctKey
  }, { onConflict: 'room_code,n' });
  if (error) fail(error);
}

/* ---------------- статистика завершённых тестов ---------------- */
export async function dbGetStats() {
  const { data, error } = await supabase.from('stats').select('*').order('date', { ascending: true });
  if (error) fail(error);
  return (data || []).map(function (r) {
    return {
      id: r.id, date: r.date, topic: r.topic, room: r.room,
      rounds: +r.rounds || 0,
      teams: Array.isArray(r.teams) ? r.teams : [],
      students: Array.isArray(r.students) ? r.students : []
    };
  });
}

export async function dbAddStat(rec) {
  const { error } = await supabase.from('stats').insert({
    date: rec.date, topic: rec.topic, room: rec.room, rounds: rec.rounds || 0,
    teams: rec.teams || [], students: rec.students || []
  });
  if (error) fail(error);
}

/* ---------------- Realtime ----------------
   Подписка на изменения таблиц комнаты: onChange вызывается на каждое
   событие и служит «пинком» — обработчик перечитывает данные запросом.
   Возвращает функцию отписки. */
export function subscribeRoom(room, tables, onChange) {
  let ch = supabase.channel('blitz-' + room + '-' + Math.random().toString(36).slice(2, 8));
  (tables || []).forEach(function (t) {
    const filter = (t === 'rooms' ? 'code=eq.' : 'room_code=eq.') + room;
    ch = ch.on('postgres_changes', {
      event: '*',
      schema: SUPABASE_SCHEMA || 'public',
      table: t,
      filter: filter
    }, onChange);
  });
  ch.subscribe();
  return function () {
    try { supabase.removeChannel(ch); } catch (e) { /* уже отписались */ }
  };
}
