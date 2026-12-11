/* Schedule Setter — data store. (localStorage keys keep the original "groundwork." prefix so existing data still loads.)
 * All app data lives in one JSON object (`state`). It is autosaved to
 * localStorage on every change and, when GitHub sync is set up, pushed to
 * a JSON file in your repo (see sync.js).
 */
(function () {
  const LS_STATE = 'groundwork.state.v1';
  const LS_META = 'groundwork.meta.v1';
  const LS_UNDO = 'groundwork.undo.v1';

  const COLORS = ['#3b82f6', '#e0663a', '#0ea5a4', '#a855f7', '#d19a12', '#e11d74', '#16a34a', '#64748b'];
  const LEVELS = ['Not started', 'Aware', 'Learning', 'Practising', 'Solid', 'Mastered'];

  /* ---------- date helpers (all dates are local YYYY-MM-DD strings) ---------- */
  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseISO(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function validISO(s) {
    const d = parseISO(s);
    return !!d && iso(d) === s;
  }
  function today() { return iso(new Date()); }
  function addDays(s, n) { const d = parseISO(s); d.setDate(d.getDate() + n); return iso(d); }
  function weekStart(s) {
    const d = parseISO(s);
    const dow = (d.getDay() + 6) % 7; // Monday = 0
    d.setDate(d.getDate() - dow);
    return iso(d);
  }
  function daysBetween(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
  function uid() { return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-5); }

  /* ---------- state ---------- */
  function defaultState() {
    const tabs = [
      { name: 'Coding', color: COLORS[0], about: 'DSA, competitive programming, projects' },
      { name: 'QuantFest Prep', color: COLORS[1], about: 'Probability, puzzles, mental maths, markets' },
      { name: 'Semester Prep', color: COLORS[2], about: 'Courses, quizzes, mid-sems and end-sems' },
      { name: 'Tracker', color: COLORS[7], about: 'Deadlines, applications and things to keep an eye on' },
    ].map(t => Object.assign({ id: uid(), weeklyTarget: 0, notes: '' }, t));
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      tabs,
      skills: [],   // {id, tabId, name, level 0-5, target 0-5, notes, history:[{date, level}]}
      plan: [],     // {id, date, tabId, title, start, end, hours, skill, done, actual, note}
      logs: [],     // {id, date, tabId, hours, skill, note, source:'manual'|'timer'}
      goals: [],    // {id, period:'YYYY'|'YYYY-MM'|'someday', tabId|null, text, done, why?, target?, count?, measure?:'count'|'hours'}
      items: [],    // checklists and personal to-dos {id, tabId ('' = personal), text, due, note, done, doneAt}
      notes: '',    // old single notes pad; moved into notebook on load
      notebook: [], // Notes page {id, title, body, createdAt, updatedAt}
      timer: null,  // {tabId, skill, note, startedAt}
      expenses: [], // {id, date, amount, category, note, repeat:'none'|'monthly'|'yearly', until, createdAt}
      settings: { dailyTarget: 6, streakMin: 1, staleDays: 14, background: 'golden-sea', bgCustom: '', bgDim: 25, currency: '₹', monthlyBudget: 0 },
    };
  }

  function normalize(s) {
    const d = defaultState();
    if (!s || typeof s !== 'object') return d;
    for (const k of ['tabs', 'skills', 'plan', 'logs', 'goals', 'items', 'expenses']) if (!Array.isArray(s[k])) s[k] = [];
    s.settings = Object.assign({}, d.settings, s.settings || {});
    if (s.timer === undefined) s.timer = null;
    if (typeof s.notes !== 'string') s.notes = '';
    if (!Array.isArray(s.notebook)) s.notebook = [];
    if (s.notes.trim() && !s.notebook.length) {
      const now = new Date().toISOString();
      s.notebook.push({ id: uid(), title: 'Notes', body: s.notes, createdAt: now, updatedAt: now });
      s.notes = '';
    }
    s.version = 1;
    s.skills.forEach(k => { if (!Array.isArray(k.history)) k.history = []; });
    return s;
  }

  let state = null;
  let meta = { dirty: false, lastSha: null, lastSyncAt: null };
  let storageOk = true;
  const listeners = [];

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(LS_STATE); } catch (e) { storageOk = false; }
    try { meta = Object.assign(meta, JSON.parse(localStorage.getItem(LS_META) || '{}')); } catch (e) { /* keep defaults */ }
    if (raw) {
      try { state = normalize(JSON.parse(raw)); } catch (e) { state = null; }
    }
    // Mac app: the data file on disk wins when it is newer than the browser copy.
    const file = desktopLoad();
    if (file && (!state || (file.updatedAt || '') > (state.updatedAt || ''))) state = normalize(file);
    if (!state) { state = defaultState(); persist(); }
  }

  /* ---------- Mac app data file (only present inside the desktop app) ---------- */
  function desktopLoad() {
    if (!window.desktop) return null;
    try { const txt = window.desktop.load(); return txt ? JSON.parse(txt) : null; } catch (e) { return null; }
  }
  function desktopSave() {
    if (!window.desktop) return;
    try { window.desktop.save(JSON.stringify(state, null, 2) + '\n'); } catch (e) { /* the file is a backup; localStorage still has it */ }
  }

  function persist() {
    try {
      localStorage.setItem(LS_STATE, JSON.stringify(state));
      localStorage.setItem(LS_META, JSON.stringify(meta));
      storageOk = true;
    } catch (e) { storageOk = false; }
    desktopSave();
  }

  function saveMeta(patch) {
    Object.assign(meta, patch);
    try { localStorage.setItem(LS_META, JSON.stringify(meta)); } catch (e) { /* ignore */ }
  }

  /* Run fn(state), then save and notify. Every change goes through here. */
  function mutate(fn) {
    fn(state);
    state.updatedAt = new Date().toISOString();
    meta.dirty = true;
    persist();
    emit('local');
  }

  /* Swap in a whole new state (GitHub pull, backup restore, undo). */
  function replaceState(next, opts) {
    state = normalize(JSON.parse(JSON.stringify(next)));
    if (opts && opts.clean) meta.dirty = false; else { meta.dirty = true; state.updatedAt = new Date().toISOString(); }
    persist();
    emit(opts && opts.clean ? 'remote' : 'local');
  }

  function on(fn) { listeners.push(fn); }
  function emit(kind) { listeners.forEach(fn => fn(kind)); }

  /* ---------- undo snapshot (used before imports) ---------- */
  function snapshot(label) {
    try { localStorage.setItem(LS_UNDO, JSON.stringify({ label, at: new Date().toISOString(), state })); } catch (e) { /* ignore */ }
  }
  function getSnapshot() {
    try { return JSON.parse(localStorage.getItem(LS_UNDO) || 'null'); } catch (e) { return null; }
  }
  function clearSnapshot() { try { localStorage.removeItem(LS_UNDO); } catch (e) { /* ignore */ } }

  /* ---------- lookups ---------- */
  function tab(id) { return state.tabs.find(t => t.id === id) || null; }
  function findTabByName(name) {
    const n = (name || '').trim().toLowerCase();
    if (!n) return null;
    const tabs = state.tabs;
    return tabs.find(t => t.name.toLowerCase() === n)
      || tabs.find(t => t.name.toLowerCase().startsWith(n))
      || tabs.find(t => n.startsWith(t.name.toLowerCase().split(/\s+/)[0]) && t.name.toLowerCase().split(/\s+/)[0].length >= 3)
      || tabs.find(t => t.name.toLowerCase().includes(n) && n.length >= 3)
      || null;
  }
  function skillsOf(tabId) { return state.skills.filter(k => k.tabId === tabId); }
  function findSkill(tabId, name) {
    const n = (name || '').trim().toLowerCase();
    return state.skills.find(k => k.tabId === tabId && k.name.toLowerCase() === n) || null;
  }

  /* ---------- time accounting ----------
   * "Done" hours come from two places: finished plan tasks (their actual
   * hours, or planned hours if no actual was entered) and time logs (manual
   * entries and the timer). Planned hours are all plan tasks.
   */
  function entries() {
    const out = [];
    for (const p of state.plan) {
      if (p.done) out.push({ date: p.date, tabId: p.tabId, skill: p.skill || '', hours: num(p.actual != null ? p.actual : p.hours) });
    }
    for (const l of state.logs) out.push({ date: l.date, tabId: l.tabId, skill: l.skill || '', hours: num(l.hours) });
    return out;
  }
  function num(x) { const n = parseFloat(x); return isFinite(n) ? n : 0; }

  function inRange(date, from, to) { return (!from || date >= from) && (!to || date <= to); }

  function doneHours(filter) {
    filter = filter || {};
    let total = 0;
    for (const e of entries()) {
      if (!inRange(e.date, filter.from, filter.to)) continue;
      if (filter.tabId && e.tabId !== filter.tabId) continue;
      if (filter.skill && e.skill.toLowerCase() !== filter.skill.toLowerCase()) continue;
      total += e.hours;
    }
    return total;
  }
  function plannedHours(filter) {
    filter = filter || {};
    let total = 0;
    for (const p of state.plan) {
      if (!inRange(p.date, filter.from, filter.to)) continue;
      if (filter.tabId && p.tabId !== filter.tabId) continue;
      total += num(p.hours);
    }
    return total;
  }
  function hoursByDate(from, to, tabId) {
    const map = {};
    for (const e of entries()) {
      if (!inRange(e.date, from, to)) continue;
      if (tabId && e.tabId !== tabId) continue;
      map[e.date] = (map[e.date] || 0) + e.hours;
    }
    return map;
  }
  function lastPracticed(skill) {
    let last = null;
    const n = skill.name.toLowerCase();
    for (const e of entries()) if (e.tabId === skill.tabId && e.skill.toLowerCase() === n && (!last || e.date > last)) last = e.date;
    return last;
  }
  function streak() {
    const min = num(state.settings.streakMin) || 0.01;
    const byDate = hoursByDate();
    let d = today();
    if ((byDate[d] || 0) < min) d = addDays(d, -1); // today isn't over yet
    let n = 0;
    while ((byDate[d] || 0) >= min) { n++; d = addDays(d, -1); }
    return n;
  }

  /* ---------- skills ---------- */
  function ensureSkill(s, tabId, name) {
    if (!name) return null;
    let k = s.skills.find(x => x.tabId === tabId && x.name.toLowerCase() === name.trim().toLowerCase());
    if (!k) {
      k = { id: uid(), tabId, name: name.trim(), level: 0, target: 3, notes: '', history: [] };
      s.skills.push(k);
    }
    return k;
  }
  function setSkillLevel(s, k, level) {
    if (k.level === level) return;
    k.level = level;
    const d = today();
    const last = k.history[k.history.length - 1];
    if (last && last.date === d) last.level = level; else k.history.push({ date: d, level });
  }

  /* ---------- hours from clock times ---------- */
  function toMin(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function spanHours(start, end) {
    const a = toMin(start), b = toMin(end);
    if (a == null || b == null) return null;
    let d = b - a;
    if (d <= 0) d += 24 * 60;
    return Math.round(d / 60 * 100) / 100;
  }

  window.GW = window.GW || {};
  window.GW.store = {
    COLORS, LEVELS,
    iso, parseISO, validISO, today, addDays, weekStart, daysBetween, uid, pad, toMin, spanHours, num,
    load, mutate, replaceState, on, saveMeta, snapshot, getSnapshot, clearSnapshot, defaultState, normalize,
    get state() { return state; },
    get meta() { return meta; },
    get storageOk() { return storageOk; },
    tab, findTabByName, skillsOf, findSkill, ensureSkill, setSkillLevel,
    entries, doneHours, plannedHours, hoursByDate, lastPracticed, streak,
  };
})();
