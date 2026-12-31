'use strict';

/* =====================================================================
   Блиц-опрос — общие правила и чистые функции (без обращения к сети):
   параметры теста, очки за вопрос, рейтинг, группы, текстовые ответы,
   преобразование строк БД ↔ объекты состояния.
   ===================================================================== */

/* Параметры теста */
export const CHOICE_OPTIONS   = ['А', 'Б', 'В', 'Г', 'Д'];
export const CHOICE_SECONDS   = 20;   // раунд «выбор варианта»
export const TEXT_SECONDS     = 40;   // раунд «ввод текста»
export const GRACE_SECONDS    = 3;    // запас на задержки сети при отправке
export const MISS_PENALTY_SEC = 5;    // штраф ко времени за пропущенный раунд
export const POLL_MS          = 2500; // запасной опрос (основной канал — Realtime)

/* ---------------- очки за вопрос (актуальные правила) ----------------
   Верный ответ:      S = 10 · M(n) + B,  n — длина серии ВКЛЮЧАЯ текущий
                      верный ответ; M: n≤3 → 1, 4≤n≤6 → 2, n≥7 → 3;
                      B — бонус за скорость, от +4 до +8 по доле
                      оставшегося времени.
   Неверный ответ:    S = −7, серия сбрасывается (n = 0).
   Пропуск (кнопка):  S = −3, серия СОХРАНЯЕТСЯ.
   Таймаут / нет ответа: S = −3, серия сбрасывается. */
export const S_CORRECT = 10;   // база верного ответа
export const S_WRONG   = -7;   // неверный ответ
export const S_SKIP    = -3;   // намеренный пропуск
export const S_TIMEOUT = -3;   // не ответил вовремя
export const BONUS_MIN = 4;    // бонус за скорость при ответе в последний момент
export const BONUS_MAX = 8;    // бонус за скорость при мгновенном ответе
export const TIME_BONUS_SEC = 80; // бонус «Время»: −80 с от общего времени при верном ответе

/* Множитель серии по её длине n (включая текущий верный ответ) */
export function streakMult(n) { n = +n || 0; return n >= 7 ? 3 : (n >= 4 ? 2 : 1); }

/* Бонус за скорость: elapsed — затраченное время, dur — длительность раунда.
   Ответил мгновенно → +8, в последний момент → +4 (шаг 1 очко). */
export function speedBonus(elapsed, dur) {
  const f = dur > 0 ? Math.max(0, Math.min(1, (dur - (+elapsed || 0)) / dur)) : 0;
  return Math.round(BONUS_MIN + (BONUS_MAX - BONUS_MIN) * f);
}

/* Подписи вариантов: «1.А», «2.Б», «3.В», «4.Г», «5.Д» */
export function optionLabel(i) { return (i + 1) + '.' + CHOICE_OPTIONS[i]; }

export const GROUP_NAMES = ['Отлично · Золото', 'Хорошо · Серебро', 'Удовлетворительно · Бронза'];

/* ---------------- вспомогательное ---------------- */

export function normText(s) {
  return String(s == null ? '' : s).trim().toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^0-9a-zа-я\s-]/gi, ' ')   // знаки препинания — в пробел
    .replace(/\s+/g, ' ').trim();
}

/* ---------------- текстовые ответы: опечатки ----------------
   Расстояние Дамерау—Левенштейна (с транспозицией соседних символов),
   нормированное по длине более длинного слова. Порог 0.80 — это порог
   СХОЖЕСТИ: слова объединяются, если 1 − dist/maxLen ≥ 0.80,
   т.е. нормированное расстояние не больше 0.20. */
export const TEXT_SIM = 0.80;

export function dlDistance(a, b) {
  a = String(a); b = String(b);
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prevPrev = null;
  let prev = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    const cur = new Array(n + 1);
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prevPrev[j - 2] + 1);   // транспозиция
      }
      cur[j] = v;
    }
    prevPrev = prev;
    prev = cur;
  }
  return prev[n];
}

/* Схожесть 0…1: 1 — строки одинаковы */
export function textSim(a, b) {
  const L = Math.max(String(a).length, String(b).length, 1);
  return 1 - dlDistance(a, b) / L;
}

export function isSimilarText(a, b) {
  return textSim(a, b) >= TEXT_SIM;
}

/* Группировка текстовых ответов: приходит список {answer, name},
   возвращаются кластеры близких ответов {key, title, names, count}.
   Эталоном кластера становится первый пришедший ответ. */
export function textCluster(items) {
  const groups = [];
  (items || []).forEach(function (it) {
    const n = normText(it.answer);
    if (!n) return;
    let g = null;
    for (let i = 0; i < groups.length; i++) {
      if (isSimilarText(groups[i].key, n)) { g = groups[i]; break; }
    }
    if (g) { g.names.push(it.name); g.count++; }
    else groups.push({ key: n, title: String(it.answer).trim(), names: [it.name], count: 1 });
  });
  return groups;
}

const _TR = { 'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya' };

/* латинский id из имени + случайный суффикс */
export function safeId(name) {
  const base = String(name || '').toLowerCase().split('')
    .map(function (ch) { return Object.prototype.hasOwnProperty.call(_TR, ch) ? _TR[ch] : ch; })
    .filter(function (ch) { return /[a-z0-9]/.test(ch); })
    .join('').slice(0, 14);
  return (base || 'student') + '-' + Math.random().toString(36).slice(2, 6);
}

export function safeRoom(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

export function randomRoom() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

export function fmtTime(sec) {
  sec = Math.round(+sec || 0);
  if (sec < 60) return sec + ' с';
  const m = Math.floor(sec / 60), s = sec % 60;
  return m + ' мин ' + (s ? s + ' с' : '');
}

/* Деление на 3 группы по долям в процентах (по умолчанию 50 / 30 / 20;
   настройки комнаты задают доли с точностью до 10 %), метод наибольших
   остатков, чтобы при маленьком числе участников квоты распределялись
   корректно. Возвращает [кол-во «отлично», «хорошо», «удовлетворительно»]. */
export function splitGroups(n, shares) {
  const sh = (Array.isArray(shares) && shares.length === 3) ? shares : [50, 30, 20];
  const quota = [n * sh[0] / 100, n * sh[1] / 100, n * sh[2] / 100];
  const cnt = quota.map(Math.floor);
  let rest = n - cnt.reduce(function (a, b) { return a + b; }, 0);
  quota
    .map(function (v, i) { return { i: i, f: v - Math.floor(v) }; })
    .sort(function (a, b) { return b.f - a.f; })
    .forEach(function (o) { if (rest > 0) { cnt[o.i]++; rest--; } });
  return cnt;
}

/* Рейтинг из накопленных результатов: балл = 70% за набранные очки
   (относительно максимума) + 30% за скорость (меньше суммарное время —
   лучше), сортировка и деление на группы по долям комнаты.
   Каждая строка получает place (место) и group (0=Золото, 1=Серебро, 2=Бронза). */
export function rankFromScores(scores, shares) {
  const rows = Object.keys(scores || {}).map(function (sid) {
    const s = scores[sid] || {};
    return {
      sid: sid,
      name: s.name || sid,
      points: +s.points || 0,
      correct: +s.correct || 0,
      wrong: +s.wrong || 0,
      skip: +s.skip || 0,
      streak: +s.streak || 0,
      time: +s.time || 0
    };
  });
  if (!rows.length) return [];
  const maxPoints = Math.max(1, Math.max.apply(null, rows.map(function (r) { return r.points; })));
  /* минимум берём только по положительным временам: бонус «Время» может обнулить
     время отдельного студента — остальные не должны из-за этого терять балл
     за скорость (нулевое время трактуется как лучшее) */
  const posTimes = rows.map(function (r) { return +r.time || 0; }).filter(function (t) { return t > 0; });
  const minTime = posTimes.length ? Math.min.apply(null, posTimes) : 0;
  rows.forEach(function (r) {
    const tN = !(+r.time > 0) || minTime <= 0 ? 1 : minTime / r.time;
    r.score = Math.round((70 * (r.points / maxPoints) + 30 * tN) * 10) / 10;
  });
  rows.sort(function (a, b) {
    return b.score - a.score || b.points - a.points || a.time - b.time ||
      a.name.localeCompare(b.name);
  });
  const g = splitGroups(rows.length, shares);
  rows.forEach(function (r, i) {
    r.place = i + 1;
    r.group = i < g[0] ? 0 : (i < g[0] + g[1] ? 1 : 2);
  });
  return rows;
}

/* Сортировка строк по НАБРАННЫМ ОЧКАМ (не по итоговому баллу):
   очки ↓, при равенстве — меньше времени, затем по ФИО. */
export function rankByPoints(rows) {
  return (rows || []).slice().sort(function (a, b) {
    return (+b.points || 0) - (+a.points || 0) ||
      (+a.time || 0) - (+b.time || 0) ||
      String(a.name || '').localeCompare(String(b.name || ''));
  });
}

/* Тройка лидеров по очкам из карты scores{sid: {name, points, time, score}} */
export function topByPoints(scores, n) {
  const rows = Object.keys(scores || {}).map(function (sid) {
    const s = scores[sid] || {};
    return {
      sid: sid, name: s.name || sid, points: +s.points || 0,
      time: +s.time || 0, score: s.score
    };
  });
  return rankByPoints(rows).slice(0, n || 3);
}

/* Рейтинг команд (режим команд): баллы команды = сумма баллов участников.
   Если в команде меньше участников, чем в самой большой (обычно последняя,
   неполная), за КАЖДОГО отсутствующего игрока добавляется СРЕДНИЙ балл
   участников этой же команды — составы разной длины становятся сопоставимы.
   Сортировка по итоговым очкам; группы (Золото/Серебро/Бронза) — по тем же
   долям, что и у студентов, но применённым к числу КОМАНД. */
export function rankTeams(scores, teams, shares) {
  const rows = (teams || []).map(function (t) {
    const sids = t.sids || [];
    const names = sids.map(function (sid, i) {
      if (Array.isArray(t.names) && t.names[i]) return t.names[i];
      const s = (scores || {})[sid];
      return (s && s.name) || sid;
    });
    const pts = sids.reduce(function (a, sid) {
      const s = (scores || {})[sid];
      return a + (s ? (+s.points || 0) : 0);
    }, 0);
    return {
      name: t.name, sids: sids, names: names, members: sids.length,
      basePoints: pts, bonus: 0, points: pts
    };
  });
  if (!rows.length) return [];
  /* неполным командам — средний балл за каждого отсутствующего игрока */
  const maxSize = Math.max.apply(null, rows.map(function (r) { return r.members; }));
  rows.forEach(function (r) {
    if (r.members > 0 && r.members < maxSize) {
      const avg = r.basePoints / r.members;
      const missing = maxSize - r.members;
      r.bonus = Math.round(avg * missing * 10) / 10;
      r.points = Math.round((r.basePoints + r.bonus) * 10) / 10;
    }
  });
  rows.sort(function (a, b) {
    return b.points - a.points || a.name.localeCompare(b.name);
  });
  const g = splitGroups(rows.length, shares);
  rows.forEach(function (r, i) {
    r.place = i + 1;
    r.group = i < g[0] ? 0 : (i < g[0] + g[1] ? 1 : 2);
  });
  return rows;
}

/* Проверка ФИО: минимум два слова (фамилия и имя), только буквы,
   дефис и пробел. Возвращает нормализованное имя или null. */
export function validFullName(v) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  if (s.length < 5) return null;
  if (!/^[А-ЯЁа-яёA-Za-z\- ]+$/.test(s)) return null;
  const parts = s.split(' ').filter(function (p) { return p.length >= 2; });
  if (parts.length < 2) return null;
  return parts.map(function (p) {
    return p.split('-').map(function (w) {
      return w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w;
    }).join('-');
  }).join(' ');
}

/* ---------------- строки БД ↔ объекты состояния ----------------
   В JS комната живёт в прежнем виде (camelCase, время в миллисекундах),
   в таблице blitz.rooms — snake_case, время timestamptz. */

export function normRoom(r) {
  if (!r) return null;
  return {
    code: r.code,
    status: r.status || 'lobby',
    round: +r.round || 0,
    type: r.type || null,
    duration: r.duration == null ? null : +r.duration,
    topic: r.topic || 'Тестирование студентов',
    startedAt: r.started_at ? new Date(r.started_at).getTime() : null,
    lastCorrect: r.last_correct == null ? null : r.last_correct,
    groups: (r.groups && r.groups.gold != null)
      ? r.groups : { gold: 50, silver: 30, bronze: 20 },
    teamMode: !!r.team_mode,
    teamSize: +r.team_size || 0,
    teams: Array.isArray(r.teams) ? r.teams : [],
    standings: Array.isArray(r.standings) ? r.standings : null,
    created: r.created_at || null,
    finishedAt: r.finished_at || null
  };
}

export function roomToRow(st) {
  const row = {
    status: st.status || 'lobby',
    round: +st.round || 0,
    type: st.type || null,
    duration: st.duration == null ? null : +st.duration,
    topic: st.topic || 'Тестирование студентов',
    started_at: st.startedAt ? new Date(st.startedAt).toISOString() : null,
    last_correct: st.lastCorrect == null ? null : st.lastCorrect,
    groups: st.groups || { gold: 50, silver: 30, bronze: 20 },
    team_mode: !!st.teamMode,
    team_size: +st.teamSize || 0,
    teams: Array.isArray(st.teams) ? st.teams : [],
    standings: Array.isArray(st.standings) ? st.standings : null,
    finished_at: st.finishedAt ? new Date(st.finishedAt).toISOString() : null
  };
  if (st.code) row.code = st.code;
  return row;
}

export function normBonus(b) {
  if (!b) return null;
  return {
    sid: b.sid, name: b.name || b.sid,
    double: b.double_round == null ? null : +b.double_round,
    triple: b.triple_round == null ? null : +b.triple_round,
    time: b.time_round == null ? null : +b.time_round,
    used: Array.isArray(b.used) ? b.used.slice() : []
  };
}

export function bonusToRow(room, b) {
  return {
    room_code: room,
    sid: b.sid,
    name: b.name || b.sid,
    double_round: b.double ? +b.double : null,
    triple_round: b.triple ? +b.triple : null,
    time_round: b.time ? +b.time : null,
    used: Array.isArray(b.used) ? b.used : []
  };
}

export function normScore(s) {
  return {
    name: s.name,
    points: +s.points || 0,
    correct: +s.correct || 0,
    wrong: +s.wrong || 0,
    skip: +s.skips || 0,
    streak: +s.streak || 0,
    time: +s.time_sec || 0
  };
}

export function scoreToRow(room, sid, s) {
  return {
    room_code: room,
    sid: sid,
    name: s.name || sid,
    points: Math.round(+s.points || 0),
    correct: +s.correct || 0,
    wrong: +s.wrong || 0,
    skips: +s.skip || 0,
    streak: +s.streak || 0,
    time_sec: +s.time || 0
  };
}
