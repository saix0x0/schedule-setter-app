/* Schedule Setter — views and interaction. Views are functions returning HTML
 * strings; one delegated listener per event type dispatches on data-act,
 * data-change, data-input and data-form attributes. */
(function () {
  const S = window.GW.store, P = window.GW.parser, Y = window.GW.sync, B = window.GW.backgrounds;

  const VIEWS = [
    ['today', 'Today', '◷'],
    ['todo', 'To-dos', '☐'],
    ['goals', 'Goals', '◎'],
    ['notes', 'Notes', '✎'],
    ['money', 'Expenses', '₹'],
    ['week', 'Week', '▦'],
    ['year', 'Year', '◫'],
    ['stats', 'Stats', '▤'],
    ['import', 'Import plan', '⇣'],
    ['data', 'Settings & sync', '⇅'],
  ];
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const ui = {
    route: 'today', tabId: null,
    day: S.today(), weekOf: S.today(), year: +S.today().slice(0, 4), range: 'week',
    importText: '', importMode: 'replace-days',
    noteId: null, noteQuery: '',
    expRange: 'day', expDate: S.today(),
    modal: null, toast: null,
  };
  const keep = {};          // values of half-filled forms, kept across re-renders
  let suppressRender = false;
  let toastTimer = null;
  let lastSyncStatus = null;

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmtH(h) {
    h = Math.round((h || 0) * 10) / 10;
    return (Number.isInteger(h) ? h.toFixed(0) : h.toFixed(1)) + 'h';
  }
  function timeLabel(p) { return p.hours > 0 ? '~' + fmtH(p.hours) : ''; }  // tasks have no clock times, only an optional estimate
  function d2(s, opts) { const d = S.parseISO(s); return d ? d.toLocaleDateString('en-GB', opts) : s; }
  function dayShort(s) { return d2(s, { weekday: 'short', day: 'numeric', month: 'short' }); }
  function dayLong(s) { return d2(s, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  function monthLast(y, m) { return new Date(y, m, 0).getDate(); }
  function pct(a, b) { return b > 0 ? Math.min(100, Math.round(a / b * 100)) : 0; }
  function byTime(a, b) { return (a.start || '99:99').localeCompare(b.start || '99:99'); }
  function tabColor(id) { const t = S.tab(id); return t ? t.color : '#8a958f'; }
  function tabName(id) { const t = S.tab(id); return t ? t.name : 'No tab'; }
  function chip(tabId) {
    if (!tabId) return '<span class="chip"><span class="dot" style="background:var(--muted)"></span>Personal</span>';
    return '<span class="chip"><span class="dot" style="background:' + esc(tabColor(tabId)) + '"></span>' + esc(tabName(tabId)) + '</span>';
  }
  function tabOptions(sel, allowNone) {
    return (allowNone ? '<option value="">General</option>' : '') +
      S.state.tabs.map(t => '<option value="' + esc(t.id) + '"' + (t.id === sel ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('');
  }
  function levelOptions(sel) { return S.LEVELS.map((n, i) => '<option value="' + i + '"' + (i === sel ? ' selected' : '') + '>' + i + ' · ' + n + '</option>').join(''); }
  function dueBadge(due) {
    if (!due) return '';
    const n = S.daysBetween(S.today(), due);
    if (n < 0) return '<span class="badge bad">' + (-n) + 'd overdue</span>';
    if (n === 0) return '<span class="badge warn">Due today</span>';
    if (n === 1) return '<span class="badge warn">Tomorrow</span>';
    return '<span class="badge ' + (n <= 7 ? 'warn' : 'good') + '">' + esc(dayShort(due)) + '</span>';
  }
  function kpi(label, value, extra) { return '<div class="kpi"><span class="label">' + esc(label) + '</span><span class="v">' + value + '</span>' + (extra || '') + '</div>'; }
  /* One quiet line of numbers under a page title, instead of a row of cards. */
  function statLine(parts) { return '<p class="statline num">' + parts.filter(Boolean).join('<span class="sep">·</span>') + '</p>'; }
  function meter(p, color) { return '<div class="meter"><i style="width:' + p + '%' + (color ? ';background:' + esc(color) : '') + '"></i></div>'; }
  function skillDatalist() {
    const names = [...new Set(S.state.skills.map(k => k.name))].sort();
    return '<datalist id="dl-skills">' + names.map(n => '<option value="' + esc(n) + '"></option>').join('') + '</datalist>';
  }
  function kv(id) { return keep[id] != null ? keep[id] : ''; }
  function clearFields(ids) {
    ids.forEach(id => { const el = document.getElementById(id); if (el && el.tagName !== 'SELECT') el.value = ''; delete keep[id]; });
  }

  /* Run a change with a one-step Undo in the toast. */
  function undoable(msg, fn) {
    const before = JSON.parse(JSON.stringify(S.state));
    S.mutate(fn);
    toast(msg, before);
  }
  function toast(msg, undoState) {
    ui.toast = { msg, undo: undoState || null };
    renderToast();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { ui.toast = null; renderToast(); }, undoState ? 8000 : 3500);
  }

  /* ---------- rail ---------- */
  function rail() {
    const st = S.state, t = S.today(), ws = S.weekStart(t);
    const nav = VIEWS.map(([id, name, ico]) => {
      const meta = id === 'today' ? fmtH(S.doneHours({ from: t, to: t }))
        : id === 'todo' ? String(st.items.filter(i => !i.tabId && !i.done && (!i.due || i.due <= t)).length || '')
        : id === 'money' ? (function () { const v = expTotal(t.slice(0, 8) + '01', t); return v ? moneyText(Math.round(v)) : ''; })() : '';
      return '<a href="#' + id + '" class="' + (ui.route === id ? 'on' : '') + '"><span class="ico">' + ico + '</span>' + name + (meta ? '<span class="meta num">' + meta + '</span>' : '') + '</a>';
    }).join('');
    const tabs = st.tabs.map(tb => {
      const h = S.doneHours({ from: ws, to: S.addDays(ws, 6), tabId: tb.id });
      return '<a href="#tab-' + esc(tb.id) + '" class="' + (ui.route === 'tab' && ui.tabId === tb.id ? 'on' : '') + '"><span class="ico"><span class="dot" style="background:' + esc(tb.color) + '"></span></span>' + esc(tb.name) + '<span class="meta num" title="Hours this week">' + fmtH(h) + '</span></a>';
    }).join('');
    const syncDot = { off: 'var(--muted)', idle: 'var(--good)', syncing: 'var(--warn)', error: 'var(--bad)', conflict: 'var(--bad)' }[Y.status];
    const syncText = Y.status === 'off' ? (window.desktop ? 'Saved on this Mac' : 'Saved in this browser only')
      : Y.status === 'idle' ? 'Synced to GitHub'
      : Y.status === 'syncing' ? Y.message
      : Y.status === 'conflict' ? 'Sync needs a decision'
      : 'Sync failed';
    const timer = st.timer ? '<a class="btn sm" href="#today"><span class="dot" style="background:' + esc(tabColor(st.timer.tabId)) + '"></span><span id="rail-timer" class="num">' + elapsed(st.timer) + '</span></a>' : '';
    return '<div class="brand"><span class="brand-mark" aria-hidden="true"></span><span class="brand-name">Schedule Setter</span></div>' +
      '<nav class="nav" aria-label="Views">' + nav + '</nav>' +
      '<nav class="nav" aria-label="Tabs"><div class="nav-head"><span class="label">Tabs</span><button class="icon-btn" data-act="new-tab" title="Add a tab">+ Add</button></div>' + tabs +
      '<a href="#" data-act="new-tab" class="mobile-only">+ Tab</a></nav>' +
      '<div class="rail-foot">' + timer + (function () {
        const pic = B.current();
        return pic && pic.link ? '<a class="bg-credit" href="' + esc(pic.link) + '" target="_blank" rel="noopener">Photo: ' + esc(pic.name) + ' · Unsplash</a>' : '';
      })() + '<a class="sync-pill" href="#data" title="' + esc(Y.message) + '"><span class="dot" style="background:' + syncDot + '"></span>' + esc(syncText) + '</a></div>';
  }

  /* ---------- banners ---------- */
  function banners() {
    let h = '';
    if (Y.status === 'conflict') {
      h += '<div class="notice bad"><p><strong>GitHub and this device have different data.</strong> Either it changed on another device while this one had unsynced edits, or this device is syncing for the first time and already had its own data. Pick which copy to keep. The other one is kept as an undo snapshot or in GitHub\'s history.</p>' +
        '<button class="btn" data-act="sync-use-remote">Use GitHub copy</button><button class="btn" data-act="sync-keep-local">Keep this device\'s copy</button></div>';
    }
    if (!S.storageOk) h += '<div class="notice bad"><p><strong>This browser is not saving your data.</strong> Private browsing or blocked site data stops autosave. Download a backup from Settings & sync before closing the page.</p></div>';
    return h;
  }

  /* ---------- Today ---------- */
  function viewToday() {
    const st = S.state, d = ui.day, t = S.today();
    const tasks = st.plan.filter(p => p.date === d).sort(byTime);
    const logs = st.logs.filter(l => l.date === d);
    const planned = S.plannedHours({ from: d, to: d });
    const done = S.doneHours({ from: d, to: d });
    const target = S.num(st.settings.dailyTarget);
    const nDone = tasks.filter(p => p.done).length;
    const overdue = d === t ? st.plan.filter(p => !p.done && p.date < t) : [];

    const streak = S.streak();
    let h = '<div class="page-head"><div><h1>' + (d === t ? 'Today' : esc(d2(d, { weekday: 'long' }))) + '</h1><p class="sub">' + esc(dayLong(d)) + '</p>' +
      statLine(['<b>' + fmtH(done) + '</b>' + (target ? ' of ' + fmtH(target) : '') + ' done', tasks.length ? nDone + ' of ' + tasks.length + ' tasks' : '', planned ? '~' + fmtH(planned) + ' planned' : '', streak ? streak + '-day streak' : '']) + '</div>' +
      '<div class="row"><button class="btn" data-act="day-shift" data-n="-1" aria-label="Previous day">‹</button>' +
      '<button class="btn" data-act="day-today"' + (d === t ? ' disabled' : '') + '>Today</button>' +
      '<button class="btn" data-act="day-shift" data-n="1" aria-label="Next day">›</button>' +
      '<input type="date" id="day-pick" data-change="day-pick" value="' + d + '" aria-label="Pick a day"></div></div>';

    if (overdue.length) {
      const oldest = overdue.reduce((a, p) => p.date < a ? p.date : a, t);
      h += '<div class="notice"><p><strong>' + overdue.length + ' unfinished task' + (overdue.length > 1 ? 's' : '') + '</strong> from earlier days (oldest ' + esc(dayShort(oldest)) + ').</p>' +
        '<button class="btn" data-act="overdue-move">Move to today</button><button class="btn ghost" data-act="overdue-drop">Drop them</button></div>';
    }

    h += '<div class="grid-2"><div class="stack">' +
      '<section class="panel"><div class="panel-head"><h2>Schedule</h2></div>' +
      (tasks.length ? '<div class="tasks">' + tasks.map(taskRow).join('') + '</div>'
        : '<p class="muted">Nothing planned.</p>') +
      addTaskForm(d) + '</section></div>' +
      '<div class="stack">' + todoPanel(d) + timerPanel() + logPanel(d, logs) + deadlinesPanel() + '</div></div>';
    return h;
  }

  function taskRow(p) {
    const tags = [chip(p.tabId)];
    if (p.hours > 0) tags.push('<span class="num">~' + fmtH(p.hours) + '</span>');
    if (p.skill) tags.push('<span>' + esc(p.skill) + '</span>');
    if (p.note) tags.push('<span>· ' + esc(p.note) + '</span>');
    return '<div class="task' + (p.done ? ' done' : '') + '">' +
      '<input type="checkbox" id="tk-' + esc(p.id) + '" data-change="toggle-task" data-id="' + esc(p.id) + '"' + (p.done ? ' checked' : '') + ' aria-label="Done">' +
      '<div class="what"><span class="title">' + esc(p.title) + '</span><span class="tags">' + tags.join('') + '</span></div>' +
      '<div class="end">' + (p.done ? '<input class="actual num" type="number" step="0.25" min="0" id="ac-' + esc(p.id) + '" data-change="task-actual" data-id="' + esc(p.id) + '" value="' + esc(p.actual != null ? p.actual : '') + '" placeholder="hrs" title="Hours you spent" aria-label="Hours you spent"><span class="muted small">h</span>' : '') +
      '<button class="icon-btn" data-act="edit-task" data-id="' + esc(p.id) + '">Edit</button></div></div>';
  }

  function addTaskForm(date) {
    const tab = kv('nt-tab') || (S.state.tabs[0] && S.state.tabs[0].id);
    return '<form data-form="add-task" data-date="' + date + '" class="add-inline add-task">' +
      '<input type="text" id="nt-title" data-keep value="' + esc(kv('nt-title')) + '" placeholder="Add a task" aria-label="Task" required>' +
      '<select id="nt-tab" data-keep aria-label="Tab">' + tabOptions(tab) + '</select>' +
      '<button class="btn sm" type="submit">Add</button></form>';
  }

  function elapsed(tm) {
    const s = Math.max(0, Math.floor((Date.now() - new Date(tm.startedAt).getTime()) / 1000));
    return S.pad(Math.floor(s / 3600)) + ':' + S.pad(Math.floor(s / 60) % 60) + ':' + S.pad(s % 60);
  }

  function timerPanel() {
    const tm = S.state.timer;
    if (tm) {
      return '<section class="panel"><div class="panel-head"><h2>Timer</h2>' + chip(tm.tabId) + '</div>' +
        '<div class="timer running"><span class="clock" id="timer-clock">' + elapsed(tm) + '</span>' +
        '<div class="stack" style="gap:2px;flex:1"><span>' + esc(tm.skill || 'No skill set') + '</span><span class="muted small">' + esc(tm.note || 'Started ' + new Date(tm.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) + '</span></div>' +
        '<button class="btn primary" data-act="timer-stop">Stop and log</button><button class="btn ghost" data-act="timer-discard">Discard</button></div></section>';
    }
    return '<section class="panel"><div class="panel-head"><h2>Timer</h2></div>' +
      '<form data-form="timer-start" class="form-grid">' +
      '<label class="field"><span>Tab</span><select id="tm-tab" data-keep>' + tabOptions(kv('tm-tab')) + '</select></label>' +
      '<label class="field"><span>Skill</span><input type="text" id="tm-skill" data-keep list="dl-skills" value="' + esc(kv('tm-skill')) + '"></label>' +
      '<label class="field"><span>Note</span><input type="text" id="tm-note" data-keep value="' + esc(kv('tm-note')) + '"></label>' +
      '<button class="btn primary" type="submit">Start</button></form></section>';
  }

  function logPanel(d, logs) {
    return '<section class="panel"><div class="panel-head"><h2>Time logged</h2></div>' +
      (logs.length ? '<div class="tasks">' + logs.map(l =>
        '<div class="task" style="grid-template-columns:56px minmax(0,1fr) auto"><span class="time">' + fmtH(l.hours) + '</span>' +
        '<div class="what"><span class="title">' + esc(l.note || l.skill || 'Logged time') + '</span><span class="tags">' + chip(l.tabId) + (l.skill && l.note ? '<span>' + esc(l.skill) + '</span>' : '') + (l.source === 'timer' ? '<span class="badge good">timer</span>' : '') + '</span></div>' +
        '<button class="icon-btn" data-act="del-log" data-id="' + esc(l.id) + '">Delete</button></div>').join('') + '</div>' : '') +
      '<form data-form="add-log" data-date="' + d + '" class="form-grid">' +
      '<label class="field"><span>Tab</span><select id="nl-tab" data-keep>' + tabOptions(kv('nl-tab')) + '</select></label>' +
      '<label class="field"><span>Hours</span><input type="number" step="0.25" min="0" id="nl-hours" data-keep value="' + esc(kv('nl-hours')) + '" required></label>' +
      '<label class="field"><span>Skill</span><input type="text" id="nl-skill" data-keep list="dl-skills" value="' + esc(kv('nl-skill')) + '"></label>' +
      '<label class="field"><span>What you did</span><input type="text" id="nl-note" data-keep value="' + esc(kv('nl-note')) + '"></label>' +
      '<button class="btn" type="submit">Log time</button></form></section>';
  }

  function deadlinesPanel() {
    const t = S.today(), horizon = S.addDays(t, 7);
    const items = S.state.items.filter(i => i.tabId && !i.done && i.due && i.due <= horizon).sort((a, b) => a.due.localeCompare(b.due));
    return '<section class="panel"><div class="panel-head"><h2>Deadlines this week</h2></div>' +
      (items.length ? '<div class="goals">' + items.map(checkItem).join('') + '</div>'
        : '<p class="muted">Nothing due in the next 7 days. Add dated items to a tab\'s checklist and they show up here.</p>') + '</section>';
  }

  function checkItem(i, showTab) {
    return '<div class="goal' + (i.done ? ' done' : '') + '"><input type="checkbox" id="it-' + esc(i.id) + '" data-change="toggle-item" data-id="' + esc(i.id) + '"' + (i.done ? ' checked' : '') + ' aria-label="Done">' +
      '<div class="gt"><span class="text">' + esc(i.text) + '</span>' + (showTab === false ? '' : chip(i.tabId)) + dueBadge(i.done ? null : i.due) +
      (i.note ? '<span class="muted small" style="flex-basis:100%">' + esc(i.note) + '</span>' : '') + '</div>' +
      '<span class="row" style="gap:0;flex-wrap:nowrap"><button class="icon-btn" data-act="edit-item" data-id="' + esc(i.id) + '" aria-label="Edit">Edit</button>' +
      '<button class="icon-btn" data-act="del-item" data-id="' + esc(i.id) + '" aria-label="Delete">✕</button></span></div>';
  }

  /* ---------- To-dos ---------- */
  function todoSort(a, b) { return (a.due || '9999').localeCompare(b.due || '9999'); }

  function todoPanel(d) {
    const t = S.today();
    const items = S.state.items.filter(i => !i.tabId && !i.done && (!i.due || i.due <= d)).sort(todoSort);
    return '<section class="panel"><div class="panel-head"><h2>To-dos</h2><a class="small" href="#todo">All to-dos</a></div>' +
      (items.length ? '<div class="goals">' + items.map(i => checkItem(i, false)).join('') + '</div>'
        : '<p class="muted">Nothing on your list' + (d === t ? ' for today' : ' for this day') + '.</p>') +
      '<form data-form="add-todo" data-date="' + (d === t ? '' : d) + '" class="add-inline"><input type="text" id="td-quick" data-keep value="' + esc(kv('td-quick')) + '" placeholder="e.g. Clean up my room" aria-label="New to-do"><button class="btn sm" type="submit">Add</button></form></section>';
  }

  function viewTodo() {
    const st = S.state, t = S.today();
    const mine = st.items.filter(i => !i.tabId);
    const open = mine.filter(i => !i.done);
    const groups = [
      ['Overdue', open.filter(i => i.due && i.due < t).sort(todoSort)],
      ['Today', open.filter(i => i.due === t)],
      ['Coming up', open.filter(i => i.due && i.due > t).sort(todoSort)],
      ['Any time', open.filter(i => !i.due)],
    ].filter(g => g[1].length);
    const done = mine.filter(i => i.done).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || '')).slice(0, 50);
    const fromTabs = st.items.filter(i => i.tabId && !i.done && i.due && i.due <= S.addDays(t, 14)).sort(todoSort);

    let h = '<div class="page-head"><div><h1>To-dos</h1><p class="sub">Personal things to get done: chores, errands, reminders. Work tied to a tab goes in that tab\'s checklist.</p></div></div>';
    h += '<section class="panel"><form data-form="add-todo" class="form-grid" style="grid-template-columns:minmax(0,1fr) auto auto">' +
      '<label class="field"><span>New to-do</span><input type="text" id="td-text" data-keep value="' + esc(kv('td-text')) + '" placeholder="e.g. Clean up my room" required></label>' +
      '<label class="field"><span>Do by (optional)</span><input type="date" id="td-due" data-keep value="' + esc(kv('td-due')) + '"></label>' +
      '<button class="btn primary" type="submit">Add</button></form></section>';
    h += '<div class="grid-2"><div class="stack">' +
      (groups.length ? groups.map(([name, list]) =>
        '<section class="panel"><div class="panel-head"><h2>' + name + '</h2><span class="muted small num">' + list.length + '</span></div><div class="goals">' + list.map(i => checkItem(i, false)).join('') + '</div></section>').join('')
        : '<div class="empty">Your list is clear. Add anything you need to get done above.</div>') +
      (done.length ? '<section class="panel"><details><summary><strong>Done</strong> <span class="muted small">' + done.length + (done.length === 50 ? '+' : '') + '</span></summary><div class="goals" style="margin-top:8px">' + done.map(i => checkItem(i, false)).join('') + '</div></details></section>' : '') +
      '</div><div class="stack">' +
      '<section class="panel"><div class="panel-head"><h2>Due from your tabs</h2><span class="muted small">Next 14 days</span></div>' +
      (fromTabs.length ? '<div class="goals">' + fromTabs.map(i => checkItem(i)).join('') + '</div>' : '<p class="muted">No dated checklist items in your tabs.</p>') + '</section>' +
      '</div></div>';
    return h;
  }

  /* ---------- Week ---------- */
  function viewWeek() {
    const st = S.state, ws = S.weekStart(ui.weekOf), we = S.addDays(ws, 6), t = S.today();
    const planned = S.plannedHours({ from: ws, to: we }), done = S.doneHours({ from: ws, to: we });
    const tasks = st.plan.filter(p => p.date >= ws && p.date <= we);
    const elapsedDays = Math.max(1, Math.min(7, S.daysBetween(ws, t) + 1));
    let h = '<div class="page-head"><div><h1>Week of ' + esc(d2(ws, { day: 'numeric', month: 'long' })) + '</h1><p class="sub">' + esc(dayShort(ws)) + ' – ' + esc(dayShort(we)) + '</p></div>' +
      '<div class="row"><button class="btn" data-act="week-shift" data-n="-7" aria-label="Previous week">‹</button>' +
      '<button class="btn" data-act="week-now"' + (ws === S.weekStart(t) ? ' disabled' : '') + '>This week</button>' +
      '<button class="btn" data-act="week-shift" data-n="7" aria-label="Next week">›</button>' +
      '<button class="btn ghost danger" data-act="clear-week" data-date="' + ws + '"' + (tasks.length || st.logs.some(l => l.date >= ws && l.date <= we) ? '' : ' disabled') + '>Clear week</button></div></div>';
    h = h.replace('</p></div><div class="row">', '</p>' + statLine(['<b>' + fmtH(done) + '</b> done', planned ? '~' + fmtH(planned) + ' planned' : '', tasks.length ? tasks.filter(p => p.done).length + ' of ' + tasks.length + ' tasks' : '', ws <= t && done ? fmtH(done / elapsedDays) + ' a day' : '']) + '</div><div class="row">');

    h += '<div class="week-wrap"><div class="week">';
    for (let i = 0; i < 7; i++) {
      const d = S.addDays(ws, i);
      const dayTasks = st.plan.filter(p => p.date === d).sort(byTime);
      const dDone = S.doneHours({ from: d, to: d }), dPlan = S.plannedHours({ from: d, to: d });
      h += '<div class="day-col' + (d === t ? ' today' : '') + '"><div class="dh"><a href="#today" data-act="goto-day" data-date="' + d + '">' + esc(d2(d, { weekday: 'short', day: 'numeric' })) + '</a>' +
        '<span class="num small muted">' + fmtH(dDone) + ' / ' + fmtH(dPlan) + '</span></div>' +
        dayTasks.map(p => '<button class="wk-task' + (p.done ? ' done' : '') + '" style="border-left-color:' + esc(tabColor(p.tabId)) + '" data-act="edit-task" data-id="' + esc(p.id) + '"><span class="t">' + esc(p.title) + '</span>' + (timeLabel(p) ? '<span class="m">' + esc(timeLabel(p)) + '</span>' : '') + '</button>').join('') +
        '<button class="btn ghost sm" data-act="new-task" data-date="' + d + '" style="margin-top:auto">+ Add</button></div>';
    }
    h += '</div></div>';

    h += '<section class="panel"><div class="panel-head"><h2>By tab</h2></div><div class="bars">' +
      st.tabs.map(tb => {
        const tp = S.plannedHours({ from: ws, to: we, tabId: tb.id }), td = S.doneHours({ from: ws, to: we, tabId: tb.id });
        const max = Math.max(tp, td, S.num(tb.weeklyTarget), 1);
        return '<div class="bar-row"><span class="name"><span class="dot" style="background:' + esc(tb.color) + '"></span>' + esc(tb.name) + '</span>' +
          '<div class="bar-track"><i style="width:' + (tp / max * 100) + '%;background:' + esc(tb.color) + ';opacity:.25"></i><i style="width:' + (td / max * 100) + '%;background:' + esc(tb.color) + '"></i>' +
          (S.num(tb.weeklyTarget) ? '<b style="left:' + (S.num(tb.weeklyTarget) / max * 100) + '%"></b>' : '') + '</div>' +
          '<span class="val">' + fmtH(td) + ' / ' + fmtH(tp) + '</span></div>';
      }).join('') + '</div></section>';
    return h;
  }

  /* ---------- Year ---------- */
  function viewYear() {
    const st = S.state, y = ui.year, t = S.today();
    const from = y + '-01-01', to = y + '-12-31';
    const byDate = S.hoursByDate(from, to);
    const target = S.num(st.settings.dailyTarget) || 4;
    const total = S.doneHours({ from, to });
    const active = Object.values(byDate).filter(v => v > 0).length;
    const yGoals = st.goals.filter(g => g.period === String(y));
    const allGoals = st.goals.filter(g => g.period.slice(0, 4) === String(y));

    let h = '<div class="page-head"><div><h1>' + y + '</h1><p class="sub">Yearly goals, a goal list per month, and every day you put in hours</p></div>' +
      '<div class="row"><button class="btn" data-act="year-shift" data-n="-1" aria-label="Previous year">‹</button>' +
      '<button class="btn" data-act="year-now"' + (y === +t.slice(0, 4) ? ' disabled' : '') + '>This year</button>' +
      '<button class="btn" data-act="year-shift" data-n="1" aria-label="Next year">›</button></div></div>';

    h += '<div class="kpis">' + kpi('Hours done', fmtH(total)) + kpi('Hours planned', fmtH(S.plannedHours({ from, to }))) +
      kpi('Active days', active + '') + kpi('Goals done', allGoals.filter(g => g.done).length + ' <small>of ' + allGoals.length + '</small>') + '</div>';

    // heatmap, Monday-first columns
    const jan1 = S.parseISO(from);
    const padN = (jan1.getDay() + 6) % 7;
    let cells = '', months = '';
    for (let i = 0; i < padN; i++) cells += '<i class="pad"></i>';
    const nDays = S.daysBetween(from, to) + 1;
    const cols = Math.ceil((padN + nDays) / 7);
    const monthAtCol = {};
    for (let i = 0; i < nDays; i++) {
      const d = S.addDays(from, i), v = byDate[d] || 0;
      const lvl = v <= 0 ? '' : v < target * 0.25 ? 'l1' : v < target * 0.5 ? 'l2' : v < target ? 'l3' : 'l4';
      cells += '<i class="' + lvl + (d === t ? ' today' : '') + '" title="' + esc(dayShort(d)) + ': ' + fmtH(v) + '"></i>';
      if (d.slice(8) === '01') monthAtCol[Math.floor((padN + i) / 7)] = MONTH_NAMES[+d.slice(5, 7) - 1].slice(0, 3);
    }
    for (let c = 0; c < cols; c++) months += '<span>' + (monthAtCol[c] || '') + '</span>';
    h += '<section class="panel"><div class="panel-head"><h2>Hours per day</h2><div class="legend">0<i style="background:var(--surface-2)"></i><i class="l1" style="background:color-mix(in srgb,var(--accent) 30%,var(--surface-2))"></i><i style="background:color-mix(in srgb,var(--accent) 55%,var(--surface-2))"></i><i style="background:color-mix(in srgb,var(--accent) 80%,var(--surface-2))"></i><i style="background:var(--accent)"></i>' + fmtH(target) + '+</div></div>' +
      '<div class="heat-wrap"><div class="heat-months">' + months + '</div><div class="heat">' + cells + '</div></div></section>';

    h += '<section class="panel"><div class="panel-head"><h2>Goals for ' + y + '</h2><span class="muted small">' + yGoals.filter(g => g.done).length + ' of ' + yGoals.length + ' done</span></div>' +
      goalList(yGoals) + goalForm(String(y)) + '</section>';

    h += '<div class="months">';
    for (let m = 1; m <= 12; m++) {
      const per = y + '-' + S.pad(m), mf = per + '-01', mt = per + '-' + S.pad(monthLast(y, m));
      const md = S.doneHours({ from: mf, to: mt }), mp = S.plannedHours({ from: mf, to: mt });
      const gs = st.goals.filter(g => g.period === per);
      h += '<div class="month' + (t.slice(0, 7) === per ? ' now' : '') + '"><div class="mh"><h3>' + MONTH_NAMES[m - 1] + '</h3>' +
        '<a class="small" href="#week" data-act="goto-week" data-date="' + mf + '">Open week</a></div>' +
        '<div class="row small"><span class="num">' + fmtH(md) + ' done</span><span class="muted num">/ ' + fmtH(mp) + ' planned</span></div>' + meter(pct(md, mp)) +
        goalList(gs) + goalForm(per, true) + '</div>';
    }
    h += '</div>';
    return h;
  }

  /* Date range a goal's period covers ('someday' = all time). */
  function periodRange(period) {
    if (/^\d{4}$/.test(period)) return { from: period + '-01-01', to: period + '-12-31' };
    if (/^\d{4}-\d{2}$/.test(period)) return { from: period + '-01', to: period + '-' + S.pad(monthLast(+period.slice(0, 4), +period.slice(5))) };
    return {};
  }
  /* {v, t, label, count} for goals with a target, else null. */
  function goalProgress(g) {
    if (!(g.target > 0)) return null;
    if (g.measure === 'hours' && S.tab(g.tabId)) {
      const r = periodRange(g.period);
      const v = S.doneHours({ from: r.from, to: r.to, tabId: g.tabId });
      return { v, t: g.target, label: fmtH(v) + ' / ' + fmtH(g.target) + ' logged' };
    }
    const v = g.count || 0;
    return { v, t: g.target, label: v + ' / ' + g.target, count: true };
  }
  function goalList(goals, hideTab) {
    if (!goals.length) return '';
    return '<div class="goals">' + goals.map(g => {
      const pr = goalProgress(g);
      return '<div class="goal' + (g.done ? ' done' : '') + '"><input type="checkbox" id="gl-' + esc(g.id) + '" data-change="toggle-goal" data-id="' + esc(g.id) + '"' + (g.done ? ' checked' : '') + ' aria-label="Done">' +
        '<div class="gt"><span class="text">' + esc(g.text) + '</span>' + (hideTab ? '' : g.tabId ? chip(g.tabId) : '') +
        (g.why ? '<span class="why">' + esc(g.why) + '</span>' : '') +
        (pr ? '<span class="gp">' + meter(pct(pr.v, pr.t)) + '<span class="muted small num">' + esc(pr.label) + '</span>' +
          (pr.count && !g.done ? '<button class="btn sm" data-act="goal-inc" data-id="' + esc(g.id) + '" aria-label="Add one">+1</button>' : '') + '</span>' : '') + '</div>' +
        '<span class="ga"><button class="icon-btn" data-act="edit-goal" data-id="' + esc(g.id) + '" aria-label="Edit goal">Edit</button>' +
        '<button class="icon-btn" data-act="del-goal" data-id="' + esc(g.id) + '" aria-label="Delete goal">✕</button></span></div>';
    }).join('') + '</div>';
  }
  function goalForm(period, compact, fixedTab) {
    const k = 'ng-' + period + (fixedTab ? '-' + fixedTab : '');
    return '<form data-form="add-goal" data-period="' + esc(period) + '"' + (fixedTab ? ' data-tab="' + esc(fixedTab) + '"' : '') + ' class="add-inline">' +
      (fixedTab ? '' : '<select id="' + k + '-tab" data-keep aria-label="Tab"' + (compact ? ' style="max-width:110px"' : '') + '>' + tabOptions(kv(k + '-tab'), true) + '</select>') +
      '<input type="text" id="' + k + '-text" data-keep value="' + esc(kv(k + '-text')) + '" placeholder="Add a goal" aria-label="Goal">' +
      '<button class="btn sm" type="submit">Add</button></form>';
  }

  /* ---------- Goals ---------- */
  function viewGoals() {
    const st = S.state, t = S.today(), ym = t.slice(0, 7), y = t.slice(0, 4);
    const month = st.goals.filter(g => g.period === ym);
    const year = st.goals.filter(g => g.period === y);
    const later = st.goals.filter(g => g.period === 'someday');
    // open goals whose month or year is over
    const earlier = st.goals.filter(g => !g.done && g.period !== 'someday' && (g.period.length === 7 ? g.period < ym : g.period < y));
    const ahead = st.goals.filter(g => g.period !== 'someday' && (g.period.length === 7 ? g.period > ym : g.period > y));
    const doneOf = list => list.filter(g => g.done).length + ' <small>of ' + list.length + '</small>';
    const section = (title, sub, list, period) =>
      '<section class="panel"><div class="panel-head"><h2>' + esc(title) + '</h2><span class="muted small">' + esc(sub) + '</span></div>' +
      (list.length ? goalList(list) : '<p class="muted small">No goals here yet.</p>') + (period ? goalForm(period) : '') + '</section>';

    let h = '<div class="page-head"><div><h1>Goals</h1><p class="sub">Everything you\'re aiming for, from this month to the long run</p></div></div>';
    h += '<div class="kpis">' + kpi(MONTH_NAMES[+ym.slice(5) - 1], doneOf(month)) + kpi(y, doneOf(year)) + kpi('Long term', doneOf(later)) +
      kpi('Still open from earlier', String(earlier.length)) + '</div>';
    h += '<div class="grid-2"><div class="stack">' +
      section('This month', MONTH_NAMES[+ym.slice(5) - 1] + ' ' + y, month, ym) +
      section('This year', y, year, y) + '</div><div class="stack">' +
      section('Long term', 'No deadline: the person you\'re working towards', later, 'someday') +
      (earlier.length ? section('Still open from earlier', 'Edit one to move it to this month, or delete it', earlier) : '') +
      (ahead.length ? section('Planned for later periods', 'Set from the Year page or an import', ahead) : '') +
      '</div></div>';
    return h;
  }

  /* ---------- Notes ---------- */
  function noteTitle(n) { return n.title.trim() || (n.body.trim().split('\n')[0] || 'Untitled').slice(0, 60); }
  function noteList() {
    const q = ui.noteQuery.trim().toLowerCase();
    const notes = S.state.notebook.filter(n => !q || (n.title + ' ' + n.body).toLowerCase().includes(q)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!notes.length) return '<p class="muted small">' + (q ? 'Nothing matches.' : 'No notes yet.') + '</p>';
    return notes.map(n => '<button type="button" class="note-item' + (n.id === ui.noteId ? ' on' : '') + '" data-act="note-open" data-id="' + esc(n.id) + '">' +
      '<span class="t" id="nt-t-' + esc(n.id) + '">' + esc(noteTitle(n)) + '</span><span class="muted small">' + esc(dayShort(n.updatedAt.slice(0, 10))) + '</span></button>').join('');
  }
  function viewNotes() {
    const notes = S.state.notebook;
    const n = notes.find(x => x.id === ui.noteId) || notes.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (n) ui.noteId = n.id;
    let h = '<div class="page-head"><div><h1>Notes</h1></div><div class="row"><button class="btn primary" data-act="note-new">New note</button></div></div>';
    h += '<div class="notes-grid"><section class="panel"><input type="text" id="note-search" data-input="note-search" value="' + esc(ui.noteQuery) + '" placeholder="Search" aria-label="Search notes">' +
      '<div class="note-list" id="note-list">' + noteList() + '</div></section>';
    h += n ? '<section class="panel note-edit"><input type="text" class="note-title" id="note-title-' + esc(n.id) + '" data-input="note-edit" data-field="title" data-id="' + esc(n.id) + '" value="' + esc(n.title) + '" placeholder="Title" aria-label="Title">' +
      '<textarea id="note-body-' + esc(n.id) + '" data-input="note-edit" data-field="body" data-id="' + esc(n.id) + '" placeholder="Write anything" aria-label="Note">' + esc(n.body) + '</textarea>' +
      '<div class="row"><span class="muted small">Saved as you type</span><span class="spacer"></span><button class="btn sm ghost danger" data-act="note-del" data-id="' + esc(n.id) + '">Delete</button></div></section>'
      : '<div class="empty">Press New note to start one.</div>';
    return h + '</div>';
  }

  /* ---------- Expenses ---------- */
  const EXP_CATS = ['Food', 'Groceries', 'Transport', 'Rent', 'Bills', 'Shopping', 'Health', 'Education', 'Fun', 'Other'];
  const REPEATS = [['none', 'One-time'], ['monthly', 'Every month'], ['yearly', 'Every year']];
  function moneyText(n) {
    const v = Math.round((n || 0) * 100) / 100;
    return (S.state.settings.currency || '') + v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
  }
  function money(n) { return esc(moneyText(n)); }
  function catColor(name) {
    let h = 0;
    for (const ch of (name || '').toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return S.COLORS[h % S.COLORS.length];
  }
  function catChip(name) { return '<span class="chip"><span class="dot" style="background:' + esc(catColor(name)) + '"></span>' + esc(name || 'Other') + '</span>'; }
  function expCategories() { return [...new Set(EXP_CATS.concat(S.state.expenses.map(e => e.category).filter(Boolean)))]; }
  function catDatalist() { return '<datalist id="dl-cats">' + expCategories().map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist>'; }
  function repeatOptions(sel) { return REPEATS.map(([v, n]) => '<option value="' + v + '"' + ((sel || 'none') === v ? ' selected' : '') + '>' + n + '</option>').join(''); }
  function expPeriod(range, d) {
    const y = +d.slice(0, 4), m = +d.slice(5, 7);
    if (range === 'day') return { from: d, to: d, label: dayLong(d) };
    if (range === 'month') return { from: d.slice(0, 7) + '-01', to: d.slice(0, 7) + '-' + S.pad(monthLast(y, m)), label: MONTH_NAMES[m - 1] + ' ' + y };
    return { from: y + '-01-01', to: y + '-12-31', label: String(y) };
  }
  /* Every time an expense lands between from and to. A monthly one lands on the
   * same day each month (or the month's last day), a yearly one on the same date
   * each year, from its start date up to its end date if it has one. */
  function expHits(from, to) {
    const out = [];
    const fy = +from.slice(0, 4), fm = +from.slice(5, 7);
    for (const e of S.state.expenses) {
      const amount = S.num(e.amount);
      if (!e.repeat || e.repeat === 'none') { if (e.date >= from && e.date <= to) out.push({ e, date: e.date, amount }); continue; }
      const end = e.until && e.until < to ? e.until : to;
      let [y, m] = e.date.split('-').map(Number);
      const d0 = +e.date.slice(8, 10);
      if (e.repeat === 'monthly') { if (y * 12 + m < fy * 12 + fm) { y = fy; m = fm; } }
      else if (y < fy) y = fy;
      for (let guard = 0; guard < 1000; guard++) {
        const day = y + '-' + S.pad(m) + '-' + S.pad(Math.min(d0, monthLast(y, m)));
        if (day > end) break;
        if (day >= from && day >= e.date) out.push({ e, date: day, amount });
        if (e.repeat === 'monthly') { m++; if (m > 12) { m = 1; y++; } } else y++;
      }
    }
    return out;
  }
  function expTotal(from, to) { return expHits(from, to).reduce((a, x) => a + x.amount, 0); }

  function expRow(x, showDate) {
    const e = x.e, rep = e.repeat && e.repeat !== 'none';
    return '<div class="exp-row">' +
      '<div class="what">' + (showDate ? '<span class="muted small num">' + esc(d2(x.date, { day: 'numeric', month: 'short' })) + '</span>' : '') +
      catChip(e.category) + (e.note ? '<span class="note">' + esc(e.note) + '</span>' : '') +
      (rep ? '<span class="badge">' + (e.repeat === 'monthly' ? 'Monthly' : 'Yearly') + '</span>' : '') + '</div>' +
      '<span class="amt num">' + money(x.amount) + '</span>' +
      '<span class="row" style="gap:0;flex-wrap:nowrap"><button class="icon-btn" data-act="edit-expense" data-id="' + esc(e.id) + '">Edit</button>' +
      '<button class="icon-btn" data-act="del-expense" data-id="' + esc(e.id) + '" aria-label="Delete">✕</button></span></div>';
  }

  function viewExpenses() {
    const st = S.state, t = S.today(), range = ui.expRange, R = expPeriod(range, ui.expDate);
    const hits = expHits(R.from, R.to).sort((a, b) => b.date.localeCompare(a.date) || (b.e.createdAt || '').localeCompare(a.e.createdAt || ''));
    const total = hits.reduce((a, x) => a + x.amount, 0);
    const budget = S.num(st.settings.monthlyBudget);
    const current = expPeriod(range, t).from === R.from;
    const parts = ['<b>' + money(total) + '</b> spent', hits.length ? hits.length + ' entr' + (hits.length === 1 ? 'y' : 'ies') : ''];
    if (range === 'month') {
      const days = current ? +t.slice(8, 10) : S.daysBetween(R.from, R.to) + 1;
      if (total) parts.push(money(total / days) + ' a day');
      if (budget) parts.push(total <= budget ? money(budget - total) + ' left of ' + money(budget) : '<b class="over">' + money(total - budget) + ' over</b> the ' + money(budget) + ' budget');
    } else if (range === 'year') {
      const months = current ? +t.slice(5, 7) : 12;
      if (total) parts.push(money(total / months) + ' a month');
    } else if (budget) {
      const mo = expPeriod('month', ui.expDate);
      parts.push(money(expTotal(mo.from, mo.to)) + ' this month of ' + money(budget));
    }

    let h = '<div class="page-head"><div><h1>Expenses</h1><p class="sub">' + esc(R.label) + '</p>' + statLine(parts) + '</div>' +
      '<div class="row"><div class="seg" role="group" aria-label="Period">' + [['day', 'Day'], ['month', 'Month'], ['year', 'Year']].map(([k, n]) =>
        '<button data-act="exp-range" data-r="' + k + '" class="' + (range === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div>' +
      '<button class="btn" data-act="exp-shift" data-n="-1" aria-label="Previous">‹</button>' +
      '<button class="btn" data-act="exp-now"' + (current ? ' disabled' : '') + '>' + { day: 'Today', month: 'This month', year: 'This year' }[range] + '</button>' +
      '<button class="btn" data-act="exp-shift" data-n="1" aria-label="Next">›</button></div></div>';

    if (budget && range !== 'year') {
      const mo = expPeriod('month', ui.expDate), spent = range === 'month' ? total : expTotal(mo.from, mo.to);
      h += '<div class="exp-budget">' + meter(pct(spent, budget), spent > budget ? 'var(--bad)' : spent > budget * 0.85 ? 'var(--warn)' : '') + '</div>';
    }

    const topCats = Object.entries(st.expenses.reduce((a, e) => { a[e.category] = (a[e.category] || 0) + 1; return a; }, {}))
      .sort((a, b) => b[1] - a[1]).map(c => c[0]).filter(Boolean);
    const quick = [...new Set(topCats.concat(EXP_CATS))].slice(0, 8);
    h += '<section class="panel"><form data-form="add-expense" class="form-grid exp-form">' +
      '<label class="field"><span>Amount</span><input type="number" inputmode="decimal" step="0.01" min="0" id="ex-amt" data-keep value="' + esc(kv('ex-amt')) + '" placeholder="0" required></label>' +
      '<label class="field"><span>Category</span><input type="text" id="ex-cat" data-keep list="dl-cats" value="' + esc(kv('ex-cat')) + '" placeholder="e.g. Food" autocomplete="off"></label>' +
      '<label class="field"><span>What for (optional)</span><input type="text" id="ex-note" data-keep value="' + esc(kv('ex-note')) + '" placeholder="e.g. Lunch"></label>' +
      '<label class="field"><span>Date</span><input type="date" id="ex-date" data-keep value="' + esc(kv('ex-date') || (range === 'day' ? ui.expDate : t)) + '"></label>' +
      '<label class="field"><span>Repeats</span><select id="ex-rep" data-keep>' + repeatOptions(kv('ex-rep')) + '</select></label>' +
      '<button class="btn primary" type="submit">Add</button></form>' +
      '<div class="cat-chips">' + quick.map(c => '<button type="button" class="btn sm ghost" data-act="exp-cat" data-c="' + esc(c) + '"><span class="dot" style="background:' + esc(catColor(c)) + '"></span>' + esc(c) + '</button>').join('') + '</div>' +
      catDatalist() + '</section>';

    // entries, grouped by day outside the day view
    const shown = hits.slice(0, 300);
    let list = '';
    if (!hits.length) list = '<p class="muted">Nothing logged for ' + (range === 'day' ? 'this day' : range === 'month' ? 'this month' : 'this year') + '.</p>';
    else if (range === 'day') list = '<div class="exp-list">' + shown.map(x => expRow(x, false)).join('') + '</div>';
    else {
      const days = [];
      for (const x of shown) { const g = days[days.length - 1]; if (g && g.date === x.date) g.items.push(x); else days.push({ date: x.date, items: [x] }); }
      list = days.map(g => '<div class="exp-day"><div class="exp-dh"><a href="#money" data-act="exp-goto" data-date="' + g.date + '">' + esc(dayShort(g.date)) + '</a><span class="num muted small">' + money(g.items.reduce((a, x) => a + x.amount, 0)) + '</span></div>' +
        '<div class="exp-list">' + g.items.map(x => expRow(x, false)).join('') + '</div></div>').join('') +
        (hits.length > shown.length ? '<p class="muted small">Showing the latest ' + shown.length + ' of ' + hits.length + '.</p>' : '');
    }

    // by category
    const byCat = {};
    for (const x of hits) byCat[x.e.category || 'Other'] = (byCat[x.e.category || 'Other'] || 0) + x.amount;
    const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const cmax = Math.max(1, ...catRows.map(r => r[1]));
    const catPanel = '<section class="panel"><div class="panel-head"><h2>By category</h2></div>' +
      (catRows.length ? '<div class="bars">' + catRows.map(([c, v]) => '<div class="bar-row"><span class="name"><span class="dot" style="background:' + esc(catColor(c)) + '"></span>' + esc(c) + '</span>' +
        '<div class="bar-track"><i style="width:' + (v / cmax * 100) + '%;background:' + esc(catColor(c)) + '"></i></div><span class="val">' + money(v) + ' <span class="muted">' + pct(v, total) + '%</span></span></div>').join('') + '</div>'
        : '<p class="muted">No spending yet.</p>') + '</section>';

    // spending over time
    let chart = '';
    if (range !== 'day') {
      const cols = [];
      if (range === 'month') {
        const by = {};
        for (const x of hits) by[x.date] = (by[x.date] || 0) + x.amount;
        for (let d = R.from; d <= R.to; d = S.addDays(d, 1)) cols.push({ v: by[d] || 0, l: String(+d.slice(8)), title: dayShort(d) });
      } else {
        const y = R.from.slice(0, 4);
        for (let m = 1; m <= 12; m++) { const mo = expPeriod('month', y + '-' + S.pad(m) + '-01'); cols.push({ v: expTotal(mo.from, mo.to), l: MONTH_NAMES[m - 1].slice(0, 3), title: MONTH_NAMES[m - 1] + ' ' + y }); }
      }
      const line = range === 'year' ? budget : 0, max = Math.max(1, line, ...cols.map(c => c.v));
      chart = '<section class="panel"><div class="panel-head"><h2>' + (range === 'month' ? 'Per day' : 'Per month') + '</h2>' + (line ? '<span class="muted small">Dashed line: monthly budget</span>' : '') + '</div>' +
        '<div class="cols-chart">' + (line ? '<div class="target" style="bottom:' + (line / max * 100) + '%"></div>' : '') +
        cols.map(c => '<div class="c' + (c.v ? '' : ' zero') + '" style="height:' + (c.v / max * 100) + '%" title="' + esc(c.title + ': ' + moneyText(c.v)) + '"></div>').join('') + '</div>' +
        '<div class="cols-axis">' + cols.map((c, i) => '<span>' + (cols.length > 16 && i % 3 ? '' : esc(c.l)) + '</span>').join('') + '</div></section>';
    }

    // repeating expenses
    const recurring = st.expenses.filter(e => e.repeat && e.repeat !== 'none' && (!e.until || e.until >= t));
    const perMonth = recurring.reduce((a, e) => a + S.num(e.amount) / (e.repeat === 'yearly' ? 12 : 1), 0);
    const recPanel = '<section class="panel"><div class="panel-head"><h2>Repeating</h2>' + (recurring.length ? '<span class="muted small num">≈ ' + money(perMonth) + ' a month</span>' : '') + '</div>' +
      (recurring.length ? '<div class="exp-list">' + recurring.map(e => '<div class="exp-row"><div class="what">' + catChip(e.category) + (e.note ? '<span class="note">' + esc(e.note) + '</span>' : '') +
        '<span class="muted small">' + (e.repeat === 'monthly' ? 'day ' + (+e.date.slice(8)) + ' each month' : esc(d2(e.date, { day: 'numeric', month: 'short' })) + ' each year') + (e.until ? ' · until ' + esc(dayShort(e.until)) : '') + '</span></div>' +
        '<span class="amt num">' + money(e.amount) + '</span><span class="row" style="gap:0;flex-wrap:nowrap"><button class="icon-btn" data-act="edit-expense" data-id="' + esc(e.id) + '">Edit</button>' +
        '<button class="icon-btn" data-act="stop-expense" data-id="' + esc(e.id) + '" title="No more repeats after today">Stop</button></span></div>').join('') + '</div>'
        : '<p class="muted small">Rent, subscriptions and fees: add them once with Repeats set to Every month or Every year and they\'re counted automatically.</p>') + '</section>';

    const setPanel = '<section class="panel"><details><summary><strong>Currency and budget</strong></summary><form data-form="exp-settings" class="form-grid" style="margin-top:10px">' +
      '<label class="field"><span>Currency symbol</span><input type="text" id="es-cur" maxlength="4" value="' + esc(st.settings.currency) + '"></label>' +
      '<label class="field"><span>Monthly budget (0 for none)</span><input type="number" inputmode="decimal" min="0" step="1" id="es-budget" value="' + esc(budget || 0) + '"></label>' +
      '<button class="btn" type="submit">Save</button></form></details></section>';

    h += '<div class="grid-2"><div class="stack"><section class="panel"><div class="panel-head"><h2>' + (range === 'day' ? 'Spent' : 'Entries') + '</h2><span class="num">' + money(total) + '</span></div>' + list + '</section></div>' +
      '<div class="stack">' + catPanel + chart + recPanel + setPanel + '</div></div>';
    return h;
  }

  /* ---------- Stats ---------- */
  function rangeFor(r) {
    const t = S.today(), y = +t.slice(0, 4), m = +t.slice(5, 7);
    if (r === 'week') { const ws = S.weekStart(t); return { from: ws, to: S.addDays(ws, 6), label: 'this week' }; }
    if (r === 'month') return { from: t.slice(0, 7) + '-01', to: t.slice(0, 7) + '-' + S.pad(monthLast(y, m)), label: 'this month' };
    if (r === 'year') return { from: y + '-01-01', to: y + '-12-31', label: 'this year' };
    const dates = S.entries().map(e => e.date).concat(S.state.plan.map(p => p.date)).sort();
    return { from: dates[0] || t, to: t > (dates[dates.length - 1] || t) ? t : dates[dates.length - 1], label: 'all time' };
  }

  function levelAt(k, date) {
    let lvl = null;
    for (const hst of k.history) if (hst.date < date) lvl = hst.level;
    if (lvl == null) lvl = k.history.length ? k.history[0].level : k.level;
    return lvl;
  }

  function viewStats() {
    const st = S.state, t = S.today(), R = rangeFor(ui.range);
    const filt = { from: R.from, to: R.to };
    const done = S.doneHours(filt), planned = S.plannedHours(filt);
    const past = st.plan.filter(p => p.date >= R.from && p.date <= R.to && p.date <= t);
    const elapsedDays = Math.max(1, S.daysBetween(R.from, t < R.to ? t : R.to) + 1);
    const byDate = S.hoursByDate(R.from, R.to);
    const best = Object.entries(byDate).sort((a, b) => b[1] - a[1])[0];

    let h = '<div class="page-head"><div><h1>Stats</h1><p class="sub">Where your hours went, ' + esc(R.label) + ' (' + esc(dayShort(R.from)) + ' – ' + esc(dayShort(R.to)) + ')</p></div>' +
      '<div class="seg" role="group" aria-label="Range">' + [['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['all', 'All time']].map(([k, n]) =>
        '<button data-act="range" data-r="' + k + '" class="' + (ui.range === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div></div>';

    h += '<div class="kpis">' + kpi('Hours done', fmtH(done)) + kpi('Hours planned', fmtH(planned)) +
      kpi('Tasks completed', pct(past.filter(p => p.done).length, past.length) + '<small>% of ' + past.length + ' due</small>') +
      kpi('Daily average', fmtH(done / elapsedDays)) +
      kpi('Best day', best ? fmtH(best[1]) + ' <small>' + esc(d2(best[0], { day: 'numeric', month: 'short' })) + '</small>' : '–') +
      kpi('Streak', S.streak() + ' <small>day' + (S.streak() === 1 ? '' : 's') + '</small>') + '</div>';

    // time chart
    let colsData = [];
    if (ui.range === 'week' || ui.range === 'month') {
      for (let d = R.from; d <= R.to; d = S.addDays(d, 1)) colsData.push({ v: byDate[d] || 0, l: ui.range === 'week' ? d2(d, { weekday: 'short' }) : String(+d.slice(8)), title: dayShort(d) });
    } else {
      let ym = R.from.slice(0, 7);
      const endYm = R.to.slice(0, 7);
      while (ym <= endYm && colsData.length < 36) {
        const [yy, mm] = ym.split('-').map(Number);
        const v = S.doneHours({ from: ym + '-01', to: ym + '-' + S.pad(monthLast(yy, mm)) });
        colsData.push({ v, l: MONTH_NAMES[mm - 1].slice(0, 3), title: MONTH_NAMES[mm - 1] + ' ' + yy });
        ym = mm === 12 ? (yy + 1) + '-01' : yy + '-' + S.pad(mm + 1);
      }
    }
    const daily = ui.range === 'week' || ui.range === 'month';
    const tgt = daily ? S.num(st.settings.dailyTarget) : 0;
    const max = Math.max(1, tgt, ...colsData.map(c => c.v));
    h += '<section class="panel"><div class="panel-head"><h2>' + (daily ? 'Hours per day' : 'Hours per month') + '</h2>' + (tgt ? '<span class="muted small">Dashed line: daily target ' + fmtH(tgt) + '</span>' : '') + '</div>' +
      '<div class="cols-chart">' + (tgt ? '<div class="target" style="bottom:' + (tgt / max * 100) + '%"></div>' : '') +
      colsData.map(c => '<div class="c' + (c.v ? '' : ' zero') + '" style="height:' + (c.v / max * 100) + '%" title="' + esc(c.title) + ': ' + fmtH(c.v) + '"></div>').join('') + '</div>' +
      '<div class="cols-axis">' + colsData.map((c, i) => '<span>' + (colsData.length > 16 && i % 3 ? '' : esc(c.l)) + '</span>').join('') + '</div></section>';

    // by tab / by skill
    const tabRows = st.tabs.map(tb => ({ tb, v: S.doneHours(Object.assign({ tabId: tb.id }, filt)), p: S.plannedHours(Object.assign({ tabId: tb.id }, filt)) })).sort((a, b) => b.v - a.v);
    const tmax = Math.max(1, ...tabRows.map(r => Math.max(r.v, r.p)));
    const skillMap = {};
    for (const e of S.entries()) {
      if (!e.skill || e.date < R.from || e.date > R.to) continue;
      const key = e.tabId + '|' + e.skill.toLowerCase();
      skillMap[key] = skillMap[key] || { tabId: e.tabId, name: e.skill, v: 0 };
      skillMap[key].v += e.hours;
    }
    const skillRows = Object.values(skillMap).sort((a, b) => b.v - a.v).slice(0, 15);
    const smax = Math.max(1, ...skillRows.map(r => r.v));
    h += '<div class="grid-2"><section class="panel"><h2>Hours by tab</h2><div class="bars">' + tabRows.map(r =>
      '<div class="bar-row"><span class="name"><span class="dot" style="background:' + esc(r.tb.color) + '"></span>' + esc(r.tb.name) + '</span>' +
      '<div class="bar-track"><i style="width:' + (r.p / tmax * 100) + '%;background:' + esc(r.tb.color) + ';opacity:.25"></i><i style="width:' + (r.v / tmax * 100) + '%;background:' + esc(r.tb.color) + '"></i></div><span class="val">' + fmtH(r.v) + '</span></div>').join('') +
      '</div><p class="muted small">Faint bar: planned hours.</p></section>' +
      '<section class="panel"><h2>Hours by skill</h2>' + (skillRows.length ? '<div class="bars">' + skillRows.map(r =>
        '<div class="bar-row"><span class="name" title="' + esc(tabName(r.tabId)) + '"><span class="dot" style="background:' + esc(tabColor(r.tabId)) + '"></span>' + esc(r.name) + '</span>' +
        '<div class="bar-track"><i style="width:' + (r.v / smax * 100) + '%;background:' + esc(tabColor(r.tabId)) + '"></i></div><span class="val">' + fmtH(r.v) + '</span></div>').join('') + '</div>'
        : '<p class="muted">No skill-tagged hours in this range. Give tasks a skill (or use "skill:" in imported plans) to see the split.</p>') + '</section></div>';

    // skill growth + attention
    const grown = st.skills.map(k => ({ k, from: levelAt(k, R.from), to: k.level })).filter(x => x.from !== x.to);
    const stale = staleSkills();
    h += '<div class="grid-2"><section class="panel"><h2>Skills that moved</h2>' + (grown.length ? '<div class="goals">' + grown.map(x =>
      '<div class="row"><span class="dot" style="background:' + esc(tabColor(x.k.tabId)) + '"></span><strong>' + esc(x.k.name) + '</strong><span class="muted">' + esc(S.LEVELS[x.from]) + ' → </span><span>' + esc(S.LEVELS[x.to]) + '</span>' +
      '<span class="badge ' + (x.to > x.from ? 'good' : 'bad') + '">' + (x.to > x.from ? '+' : '') + (x.to - x.from) + '</span></div>').join('') + '</div>'
      : '<p class="muted">No level changes in this range. Update skill levels in each tab as you improve.</p>') + '</section>' +
      '<section class="panel"><h2>Needs attention</h2>' + (stale.length ? '<div class="goals">' + stale.map(x =>
        '<div class="row"><span class="dot" style="background:' + esc(tabColor(x.k.tabId)) + '"></span><a href="#tab-' + esc(x.k.tabId) + '"><strong>' + esc(x.k.name) + '</strong></a><span class="muted small">' +
        (x.last ? 'last practised ' + S.daysBetween(x.last, t) + ' days ago' : 'never practised') + ' · ' + esc(S.LEVELS[x.k.level]) + ', aiming for ' + esc(S.LEVELS[x.k.target]) + '</span></div>').join('') + '</div>'
        : '<p class="muted">Every skill below its target has been practised in the last ' + esc(st.settings.staleDays) + ' days.</p>') + '</section></div>';
    return h;
  }

  function staleSkills(tabId) {
    const t = S.today(), days = S.num(S.state.settings.staleDays) || 14;
    return S.state.skills.filter(k => (!tabId || k.tabId === tabId) && k.level < k.target)
      .map(k => ({ k, last: S.lastPracticed(k) }))
      .filter(x => !x.last || S.daysBetween(x.last, t) > days);
  }

  /* ---------- Tab ---------- */
  function viewTab() {
    const st = S.state, tb = S.tab(ui.tabId), t = S.today();
    if (!tb) return '<div class="empty">This tab doesn\'t exist any more. <a href="#today">Go to Today</a></div>';
    const ws = S.weekStart(t), we = S.addDays(ws, 6);
    const ym = t.slice(0, 7), y = t.slice(0, 4);
    const wk = S.doneHours({ from: ws, to: we, tabId: tb.id });
    const mo = S.doneHours({ from: ym + '-01', to: ym + '-31', tabId: tb.id });
    const total = S.doneHours({ tabId: tb.id });
    const skills = S.skillsOf(tb.id);
    const atTarget = skills.filter(k => k.level >= k.target).length;
    const target = S.num(tb.weeklyTarget);

    let h = '<div class="page-head"><div><div class="row"><span class="dot" style="width:14px;height:14px;background:' + esc(tb.color) + '"></span><h1>' + esc(tb.name) + '</h1></div>' +
      (tb.about ? '<p class="sub">' + esc(tb.about) + '</p>' : '') + '</div>' +
      '<div class="row"><button class="btn" data-act="new-task" data-tab="' + esc(tb.id) + '" data-date="' + t + '">+ Task</button><button class="btn" data-act="edit-tab" data-id="' + esc(tb.id) + '">Edit tab</button><button class="btn ghost danger" data-act="del-tab" data-id="' + esc(tb.id) + '">Remove tab</button></div></div>';

    h = h.replace('</div><div class="row"><button class="btn" data-act="new-task"', statLine(['<b>' + fmtH(wk) + '</b>' + (target ? ' of ' + fmtH(target) : '') + ' this week', fmtH(mo) + ' this month', fmtH(total) + ' all time', skills.length ? atTarget + ' of ' + skills.length + ' skills at target' : '']) +
      '</div><div class="row"><button class="btn" data-act="new-task"');

    // last 8 weeks
    const weeks = [];
    for (let i = 7; i >= 0; i--) { const s = S.addDays(ws, -7 * i); weeks.push({ s, v: S.doneHours({ from: s, to: S.addDays(s, 6), tabId: tb.id }) }); }
    const wmax = Math.max(1, target, ...weeks.map(w => w.v));

    const stale = new Set(staleSkills(tb.id).map(x => x.k.id));
    const skillRows = skills.map(k => {
      const hrs = S.doneHours({ tabId: tb.id, skill: k.name });
      const last = S.lastPracticed(k);
      const first = k.history[0];
      return '<div class="skill">' +
        '<input class="sname" type="text" id="sk-n-' + esc(k.id) + '" data-change="skill-name" data-id="' + esc(k.id) + '" value="' + esc(k.name) + '" aria-label="Skill name">' +
        '<div class="stack" style="gap:3px"><div class="pips" role="group" aria-label="Level">' +
        [1, 2, 3, 4, 5].map(i => '<button data-act="skill-level" data-id="' + esc(k.id) + '" data-level="' + (k.level === i ? i - 1 : i) + '" class="' + (i <= k.level ? 'on' : '') + (i === k.target ? ' tgt' : '') + '" title="' + esc(i + ' · ' + S.LEVELS[i]) + '" aria-label="Set level ' + i + '"></button>').join('') +
        '</div><span class="lvl-name">' + esc(S.LEVELS[k.level]) + (first && first.level !== k.level ? ' · from ' + esc(S.LEVELS[first.level]) + ' on ' + esc(d2(first.date, { day: 'numeric', month: 'short' })) : '') + '</span></div>' +
        '<label class="field"><span>Target</span><select id="sk-t-' + esc(k.id) + '" data-change="skill-target" data-id="' + esc(k.id) + '">' + levelOptions(k.target) + '</select></label>' +
        '<div class="stack" style="gap:0"><span class="num">' + fmtH(hrs) + '</span><span class="muted small">' + (last ? 'last ' + esc(d2(last, { day: 'numeric', month: 'short' })) : 'not practised yet') + '</span>' + (stale.has(k.id) ? '<span class="badge warn" style="align-self:flex-start">Practise soon</span>' : '') + '</div>' +
        '<button class="icon-btn" data-act="del-skill" data-id="' + esc(k.id) + '" aria-label="Delete skill">✕</button></div>';
    }).join('');

    const items = st.items.filter(i => i.tabId === tb.id);
    const open = items.filter(i => !i.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    const closed = items.filter(i => i.done);

    const upcoming = st.plan.filter(p => p.tabId === tb.id && p.date >= t && p.date <= S.addDays(t, 13)).sort((a, b) => a.date.localeCompare(b.date) || byTime(a, b));
    let lastDate = '';
    const upHtml = upcoming.map(p => {
      const head = p.date !== lastDate ? '<span class="label" style="margin-top:6px">' + esc(dayShort(p.date)) + '</span>' : '';
      lastDate = p.date;
      return head + '<button class="wk-task' + (p.done ? ' done' : '') + '" style="border-left-color:' + esc(tb.color) + '" data-act="edit-task" data-id="' + esc(p.id) + '"><span class="t">' + esc(p.title) + '</span><span class="m">' + esc([timeLabel(p), p.skill].filter(Boolean).join(' · ')) + '</span></button>';
    }).join('');

    const mGoals = st.goals.filter(g => g.tabId === tb.id && g.period === ym);
    const yGoals = st.goals.filter(g => g.tabId === tb.id && g.period === y);

    h += '<div class="grid-2"><div class="stack">' +
      '<section class="panel"><div class="panel-head"><h2>Skills</h2></div>' +
      (skills.length ? '<div class="skills">' + skillRows + '</div>' : '') +
      '<form data-form="add-skill" data-tab="' + esc(tb.id) + '" class="add-inline"><input type="text" id="ns-name-' + esc(tb.id) + '" data-keep value="' + esc(kv('ns-name-' + tb.id)) + '" placeholder="Add a skill" aria-label="New skill" required><button class="btn sm" type="submit">Add</button></form></section>' +

      '<section class="panel"><div class="panel-head"><h2>Checklist</h2></div>' +
      (open.length ? '<div class="goals">' + open.map(i => checkItem(i, false)).join('') + '</div>' : '') +
      (closed.length ? '<details><summary class="muted small">' + closed.length + ' done</summary><div class="goals" style="margin-top:6px">' + closed.map(i => checkItem(i, false)).join('') + '</div></details>' : '') +
      '<form data-form="add-item" data-tab="' + esc(tb.id) + '" class="add-inline"><input type="text" id="ni-text-' + esc(tb.id) + '" data-keep value="' + esc(kv('ni-text-' + tb.id)) + '" placeholder="Add an item" aria-label="Item"><input type="date" id="ni-due-' + esc(tb.id) + '" data-keep value="' + esc(kv('ni-due-' + tb.id)) + '" aria-label="Due date"><button class="btn sm" type="submit">Add</button></form></section>' +
      '</div><div class="stack">' +

      '<section class="panel"><h2>Goals</h2><span class="label">' + MONTH_NAMES[+ym.slice(5) - 1] + '</span>' + goalList(mGoals, true) + goalForm(ym, true, tb.id) +
      '<span class="label">' + y + '</span>' + goalList(yGoals, true) + goalForm(y, true, tb.id) + '</section>' +

      '<details class="panel fold"><summary><h2>Last 8 weeks</h2></summary>' +
      '<div class="cols-chart" style="height:90px">' + (target ? '<div class="target" style="bottom:' + (target / wmax * 100) + '%"></div>' : '') +
      weeks.map(w => '<div class="c' + (w.v ? '' : ' zero') + '" style="height:' + (w.v / wmax * 100) + '%;background:' + esc(tb.color) + '" title="Week of ' + esc(dayShort(w.s)) + ': ' + fmtH(w.v) + '"></div>').join('') + '</div>' +
      '<div class="cols-axis">' + weeks.map(w => '<span>' + esc(d2(w.s, { day: 'numeric', month: 'short' })) + '</span>').join('') + '</div></details>' +

      (upcoming.length ? '<section class="panel"><h2>Next 14 days</h2><div class="stack" style="gap:4px">' + upHtml + '</div></section>' : '') +

      '<section class="panel"><div class="panel-head"><h2>Notes</h2></div><textarea id="tab-notes-' + esc(tb.id) + '" data-input="tab-notes" data-id="' + esc(tb.id) + '" rows="6" placeholder="Resources, strategy, what\'s working, what isn\'t">' + esc(tb.notes) + '</textarea></section>' +
      '</div></div>';
    return h;
  }

  /* ---------- Import ---------- */
  const FORMAT_REF = [
    '@start 2026-11-09                    optional: lets you write "# Day 1", "# Day 2"…',
    '',
    '# Mon 2026-11-09                     one heading per day (ISO date)',
    '- Coding | 4 graph problems | skill: Graphs',
    '- QuantFest Prep | EV puzzles set 3 | est: 1.5h  est: = rough hours (optional)',
    '- [x] Semester Prep | DA lecture 7          [x] = already done',
    '- Coding | Contest upsolve | note: Div 2 round',
    '',
    '# 2026-11-10 to 2026-11-14 weekdays  same tasks on every weekday',
    '- QuantFest Prep | Mental maths drill | est: 30m',
    '',
    '# Day 3                              needs @start',
    '',
    '# Goals 2026-11                      monthly goals',
    '- Coding | Finish the graphs sheet',
    '# Goals 2026                         yearly goals',
    '# Goals someday                      long-term goals',
    '',
    '# To-dos                             personal to-dos, optional date first',
    '- Clean up my room',
    '- 2026-11-12 | Pay hostel fee',
  ].join('\n');

  function viewImport() {
    const snap = S.getSnapshot();
    return '<div class="page-head"><div><h1>Import a plan</h1><p class="sub">Paste a day-wise plan written in the format below (by you, Claude or ChatGPT). The preview updates as you type; nothing changes until you press Apply.</p></div>' +
      '<div class="row"><button class="btn" data-act="copy-prompt">Copy prompt for Claude / ChatGPT</button>' +
      (snap ? '<button class="btn" data-act="undo-import" title="' + esc(snap.label) + '">' + (/^Import/.test(snap.label) ? 'Undo last import' : 'Restore snapshot') + '</button>' : '') + '</div></div>' +
      '<div class="import"><div class="stack">' +
      '<textarea id="import-text" data-input="import-text" spellcheck="false" placeholder="Paste your plan here…">' + esc(ui.importText) + '</textarea>' +
      '<div class="row"><label class="field" style="flex:1;min-width:220px"><span>When a day already has tasks</span><select id="import-mode" data-change="import-mode">' +
      [['replace-days', 'Replace unfinished tasks on those days'], ['replace-tabs', 'Replace only tasks of the tabs in this plan'], ['add', 'Keep existing tasks and add these']].map(([v, n]) =>
        '<option value="' + v + '"' + (ui.importMode === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
      '<button class="btn ghost" data-act="import-example">Load example</button><button class="btn primary" id="import-apply" data-act="import-apply">Apply plan</button></div>' +
      '<p class="muted small">Finished tasks and logged hours are never removed by an import. Each import can be undone.</p>' +
      '</div><div class="stack"><section class="panel" id="import-preview">' + importPreview() + '</section>' +
      '<section class="panel"><h2>Format</h2><pre class="ref">' + esc(FORMAT_REF) + '</pre>' +
      '<p class="muted small">No clock times: a day is just what to get done. Estimates can be 2h, 90m, 1h30m or 1.5, and clock times in older plans become an estimate. Tab names match loosely ("QuantFest" finds "QuantFest Prep"); unknown names become new tabs. Skills you name are added to the tab automatically.</p></section></div></div>';
  }

  function currentImport() {
    if (!ui.importText.trim()) return null;
    const parsed = P.resolve(P.parse(ui.importText));
    return parsed;
  }
  function importMode(parsed) { return (parsed && parsed.mode) || ui.importMode; }

  function importPreview() {
    const parsed = currentImport();
    if (!parsed) return '<h2>Preview</h2><p class="muted">Paste a plan on the left. Use "Copy prompt" to have an AI write one in this format, or load the example to see how it works.</p>';
    const mode = importMode(parsed);
    const imp = P.impact(parsed, mode);
    const hours = parsed.dates.reduce((s, d) => s + parsed.days[d].reduce((a, it) => a + it.hours, 0), 0);
    let h = '<div class="panel-head"><h2>Preview</h2>' + (parsed.mode ? '<span class="badge warn">@mode ' + esc(parsed.mode) + '</span>' : '') + '</div>';
    h += '<p><strong>' + parsed.taskCount + ' task' + (parsed.taskCount === 1 ? '' : 's') + '</strong>, ' + fmtH(hours) + ' over ' + parsed.dates.length + ' day' + (parsed.dates.length === 1 ? '' : 's') +
      (parsed.dates.length ? ' (' + esc(dayShort(parsed.dates[0])) + ' – ' + esc(dayShort(parsed.dates[parsed.dates.length - 1])) + ')' : '') +
      (parsed.goals.length ? ', ' + parsed.goals.length + ' goal' + (parsed.goals.length === 1 ? '' : 's') : '') +
      (parsed.todos.length ? ', ' + parsed.todos.length + ' to-do' + (parsed.todos.length === 1 ? '' : 's') : '') + '.</p>';
    if (imp.removeTasks || imp.removeGoals) h += '<p class="muted">Replaces ' + [imp.removeTasks ? imp.removeTasks + ' unfinished task' + (imp.removeTasks === 1 ? '' : 's') : '', imp.removeGoals ? imp.removeGoals + ' open goal' + (imp.removeGoals === 1 ? '' : 's') : ''].filter(Boolean).join(' and ') + ' already in the planner.</p>';
    if (parsed.newTabs.length) h += '<p>New tabs: ' + parsed.newTabs.map(n => '<span class="chip">' + esc(n) + '</span>').join(' ') + '</p>';
    if (parsed.newSkills.length) h += '<p class="small">New skills: ' + parsed.newSkills.map(s => esc(s.skill) + ' <span class="muted">(' + esc(s.tabName) + ')</span>').join(', ') + '</p>';
    if (parsed.warnings.length) h += '<div class="warns">' + parsed.warnings.map(w => '<div>Line ' + w.line + ': ' + esc(w.msg) + '</div>').join('') + '</div>';
    h += '<div class="preview-scroll">' + parsed.dates.map(d =>
      '<div class="pre-day"><span class="label">' + esc(dayShort(d)) + ' · ' + fmtH(parsed.days[d].reduce((a, it) => a + it.hours, 0)) + '</span>' +
      parsed.days[d].map(it => '<div class="pre-item"><span class="tm">' + esc(it.hours > 0 ? '~' + fmtH(it.hours) : '–') + '</span><span><span class="chip"><span class="dot" style="background:' + esc(it.tab.id ? tabColor(it.tab.id) : '#8a958f') + '"></span>' + esc(it.tab.name) + '</span> ' + esc(it.title) + (it.skill ? ' <span class="muted small">· ' + esc(it.skill) + '</span>' : '') + (it.done ? ' <span class="badge good">done</span>' : '') + '</span></div>').join('') + '</div>').join('') +
      (parsed.todos.length ? '<div class="pre-day"><span class="label">To-dos</span>' + parsed.todos.map(td => '<div class="pre-item"><span class="tm">' + esc(td.due ? dayShort(td.due) : 'any time') + '</span><span>' + esc(td.text) + '</span></div>').join('') + '</div>' : '') +
      (parsed.goals.length ? '<div class="pre-day"><span class="label">Goals</span>' + parsed.goals.map(g => '<div class="pre-item"><span class="tm">' + esc(g.period) + '</span><span>' + (g.tab ? '<span class="chip">' + esc(g.tab.name) + '</span> ' : '') + esc(g.text) + '</span></div>').join('') + '</div>' : '') +
      '</div>';
    return h;
  }

  /* ---------- Data & sync ---------- */
  function viewData() {
    const st = S.state, c = Y.config(), m = S.meta;
    let theme = 'system';
    try { theme = localStorage.getItem('groundwork.theme') || 'system'; } catch (e) { /* ignore */ }
    const statusLine = Y.status === 'off' ? (Y.configured() ? 'Paused. Changes stay on this device until you turn it back on.' : 'Not set up yet: your data is only on this device.')
      : Y.status === 'error' ? Y.message
      : (Y.message || 'Ready') + (m.lastSyncAt ? ' · last synced ' + new Date(m.lastSyncAt).toLocaleString() : '');
    const fileUrl = 'https://github.com/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo) + '/blob/' + encodeURIComponent(c.branch) + '/' + c.path.split('/').map(encodeURIComponent).join('/');
    return '<div class="page-head"><div><h1>Settings & sync</h1><p class="sub">Last change ' + esc(new Date(st.updatedAt).toLocaleString()) + ' · autosaved ' + (window.desktop ? 'on this Mac' : 'in this browser') + (m.dirty && Y.configured() ? ' · not yet on GitHub' : '') + '</p></div></div>' +
      '<div class="grid-2"><section class="panel"><div class="panel-head"><h2>GitHub sync</h2><span class="badge ' + (Y.status === 'idle' ? 'good' : Y.status === 'off' || Y.status === 'syncing' ? 'warn' : 'bad') + '">' + esc(Y.status === 'idle' ? 'On' : Y.status === 'off' ? 'Off' : Y.status) + '</span></div>' +
      '<p class="muted small">' + esc(statusLine) + '</p>' +
      (Y.configured() ? '<p class="small">Saving to <a href="' + esc(fileUrl) + '" target="_blank" rel="noopener">' + esc(c.owner + '/' + c.repo) + ' · ' + esc(c.branch) + ' branch</a>' + (Y.usingMacLogin() ? ', signed in with your GitHub login on this Mac.' : '.') + ' Every save is a commit, so its history is a backup.</p>' +
        '<div class="row">' + (c.auto ? '<button class="btn" data-act="sync-now">Sync now</button><button class="btn ghost" data-act="sync-off">Pause</button>' : '<button class="btn primary" data-act="sync-on">Turn on</button>') + '</div>'
        : '<p class="small">Paste a GitHub token under Repo and token to turn it on.</p>') +
      '<details' + (Y.configured() ? '' : ' open') + '><summary class="small">Repo and token</summary><form data-form="sync-save" class="form-grid" style="margin-top:8px">' +
      '<label class="field"><span>Owner</span><input type="text" id="sy-owner" value="' + esc(c.owner) + '" autocomplete="off"></label>' +
      '<label class="field"><span>Repo</span><input type="text" id="sy-repo" value="' + esc(c.repo) + '" autocomplete="off"></label>' +
      '<label class="field"><span>Branch</span><input type="text" id="sy-branch" value="' + esc(c.branch) + '"></label>' +
      '<label class="field"><span>File</span><input type="text" id="sy-path" value="' + esc(c.path) + '"></label>' +
      '<label class="field" style="grid-column:1/-1"><span>Token' + (window.desktop ? ' (leave empty to use your gh login)' : ' (stored only in this browser)') + '</span><input type="password" id="sy-token" value="' + esc(Y.usingMacLogin() ? '' : c.token) + '" autocomplete="off" placeholder="github_pat_…"></label>' +
      '<div class="row" style="grid-column:1/-1"><button class="btn" type="submit">Save and sync</button></div></form>' +
      '<p class="muted small">For a browser: GitHub → Settings → Developer settings → Fine-grained tokens. Give it only this repo, with Contents: Read and write.</p></details></section>' +

      '<div class="stack">' + (window.desktop ? '<section class="panel"><h2>Data file on this Mac</h2><p class="muted small">Every change is also written to <span class="mono">' + esc(window.desktop.dataFile) + '</span>, with a dated copy kept each day for the last 30 days.</p><div class="row"><button class="btn" data-act="reveal-data">Show in Finder</button></div></section>' : '') +
      '<section class="panel"><h2>Backup file</h2><p class="muted small">A JSON file with everything: tabs, skills, plans, logs, goals, checklists.</p>' +
      '<div class="row"><button class="btn" data-act="export">Download backup</button><label class="btn">Restore from file<input type="file" id="restore-file" accept="application/json,.json" data-change="restore" hidden></label></div></section>' +

      '<section class="panel"><h2>Size</h2>' + (window.desktop
        ? '<div class="row"><button class="btn" data-act="zoom" data-n="-1" aria-label="Smaller">A−</button><span class="num" id="zoom-pct" style="min-width:48px;text-align:center">' + Math.round(window.desktop.zoom() * 100) + '%</span>' +
          '<button class="btn" data-act="zoom" data-n="1" aria-label="Larger">A+</button><button class="btn ghost" data-act="zoom" data-n="0">Reset</button></div><p class="muted small">Or ⌘+ (⌘⇧=), ⌘− and ⌘0, like any Mac app.</p>'
        : '<p class="muted small">Use your browser\'s zoom: ⌘+ and ⌘− on a Mac, Ctrl + and Ctrl − elsewhere.</p>') + '</section>' +
      '<section class="panel"><h2>Settings</h2><form data-form="settings" class="form-grid">' +
      '<label class="field"><span>Daily target (hours)</span><input type="number" step="0.5" min="0" id="st-daily" value="' + esc(st.settings.dailyTarget) + '"></label>' +
      '<label class="field"><span>Streak counts days with at least (hours)</span><input type="number" step="0.25" min="0" id="st-streak" value="' + esc(st.settings.streakMin) + '"></label>' +
      '<label class="field"><span>Flag a skill as stale after (days)</span><input type="number" step="1" min="1" id="st-stale" value="' + esc(st.settings.staleDays) + '"></label>' +
      '<label class="field"><span>Theme (this device)</span><select id="st-theme">' + [['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']].map(([v, n]) => '<option value="' + v + '"' + (theme === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
      '<button class="btn" type="submit">Save settings</button></form></section>' +

      '<section class="panel"><h2>Start over</h2><p class="muted small">Deletes all tabs, plans and logs on this device (and on GitHub at the next sync). A snapshot is kept so you can undo it once.</p><div class="row"><button class="btn danger" data-act="reset">Erase everything</button></div></section></div></div>' +
      '<div class="grid-2">' + tabsPanel() + guidePanel() + '</div>' + backgroundPanel();
  }

  function backgroundPanel() {
    const st = S.state.settings, choice = st.background || 'golden-sea';
    const today = B.current();
    const opt = (id, label, img, extra) => '<button type="button" class="bg-opt' + (extra || '') + (choice === id ? ' on' : '') + '" data-act="bg-pick" data-id="' + esc(id) + '"' +
      (img ? ' style="background-image:url(&quot;' + esc(img) + '&quot;)"' : '') + ' aria-pressed="' + (choice === id) + '"><span>' + esc(label) + '</span></button>';
    const daily = B.PHOTOS[((Math.floor(S.parseISO(S.today()).getTime() / 86400000) % B.PHOTOS.length) + B.PHOTOS.length) % B.PHOTOS.length];
    return '<section class="panel"><div class="panel-head"><h2>Background</h2><span class="muted small">' + (today ? 'Showing: ' + esc(today.name) : 'Plain colour') + ' · saved with your data, so it follows you to other devices</span></div>' +
      '<div class="bg-grid">' + opt('daily', 'New photo every day', B.thumb(daily)) +
      B.PHOTOS.map(p => opt(p.id, p.name, B.thumb(p))).join('') +
      (st.bgCustom ? opt('custom', 'Your photo', st.bgCustom) : '') +
      opt('none', 'Plain colour', null, ' plain') + '</div>' +
      '<div class="form-grid" style="grid-template-columns:minmax(0,2fr) minmax(160px,1fr)">' +
      '<form data-form="bg-custom" class="add-inline"><input type="text" id="bg-url" placeholder="Or paste a link to any image (https://…)" value="' + esc(st.bgCustom) + '" aria-label="Image link"><button class="btn sm" type="submit">Use this image</button></form>' +
      '<label class="field"><span>Darken the photo: ' + esc(st.bgDim) + '%</span><input type="range" min="0" max="80" step="5" id="bg-dim" data-change="bg-dim" value="' + esc(st.bgDim) + '"></label></div></section>';
  }

  function tabsPanel() {
    const st = S.state;
    const rows = st.tabs.map((t, i) => {
      const nTasks = st.plan.filter(p => p.tabId === t.id).length;
      return '<div class="tab-row"><span class="dot" style="background:' + esc(t.color) + '"></span>' +
        '<div class="stack" style="gap:0;flex:1;min-width:0"><strong>' + esc(t.name) + '</strong><span class="muted small">' + S.skillsOf(t.id).length + ' skills · ' + nTasks + ' tasks · ' + fmtH(S.doneHours({ tabId: t.id })) + ' done</span></div>' +
        '<button class="icon-btn" data-act="tab-move" data-id="' + esc(t.id) + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up">↑</button>' +
        '<button class="icon-btn" data-act="tab-move" data-id="' + esc(t.id) + '" data-dir="1"' + (i === st.tabs.length - 1 ? ' disabled' : '') + ' aria-label="Move down">↓</button>' +
        '<button class="btn sm" data-act="edit-tab" data-id="' + esc(t.id) + '">Edit</button>' +
        '<button class="btn sm danger" data-act="del-tab" data-id="' + esc(t.id) + '">Remove</button></div>';
    }).join('');
    return '<section class="panel"><div class="panel-head"><h2>Tabs</h2><button class="btn sm primary" data-act="new-tab">+ Add a tab</button></div>' +
      (rows ? '<div class="tab-rows">' + rows + '</div>' : '<p class="muted">No tabs yet. Add one for each area you\'re working on.</p>') +
      '<p class="muted small">Removing a tab also removes its skills, tasks, logged hours, goals and checklist. You can undo it straight after.</p></section>';
  }

  const GUIDE = [
    ['Getting started', [
      'Each tab is one area you\'re working on (Coding, QuantFest Prep…). Add, rename, reorder or remove them in the Tabs panel here.',
      'Open a tab to add its skills. Click the bars to set your level from 1 to 5, and pick the level you\'re aiming for.',
      'Use Edit tab to set a weekly hours target. Week and the tab page then show how close you are.',
    ]],
    ['Planning your day', [
      'Today shows the day\'s tasks. There are no set times: add what you want to get done, with a rough estimate if you like.',
      'Tick a task when it\'s done, then type the hours you spent in the box next to it and press Enter.',
      'Use the Timer or Time logged for work you didn\'t plan. It still counts towards your hours.',
      'Unfinished tasks from earlier days show up as a banner on Today, so you can move them to today.',
    ]],
    ['Importing a plan from Claude or ChatGPT', [
      'Go to Import plan and press "Copy prompt for Claude / ChatGPT".',
      'Paste it into the chat, then add what you want planned (for example "a 4-week DSA plan, 3 hours a day").',
      'Paste the reply into Import plan, check the preview on the right, then press Apply plan.',
      'Importing only replaces unfinished tasks on those days. Finished work is never removed, and Undo is shown straight after.',
    ]],
    ['Goals', [
      'Goals has everything you\'re aiming for: this month, this year and long term. Goals set on the Year page and in tabs show here too.',
      'Edit a goal to add why it matters and a target. Progress is either a count you add to with +1, or the hours logged in its tab.',
    ]],
    ['Expenses', [
      'Log what you spend: amount, a category and what it was for. Tap a category button to fill it in quickly. The date defaults to today.',
      'Day, Month and Year switch the period; ‹ and › move through them. Click a day in Month or Year view to see just that day.',
      'Rent, subscriptions and fees: add them once with Repeats set to Every month or Every year. They count on the same date each period until you press Stop.',
      'Set a monthly budget under Currency and budget to see how much is left this month.',
    ]],
    ['Notes and size', [
      'Notes holds as many notes as you like. Each saves as you type; search finds any of them.',
      'Make everything bigger or smaller with ⌘+ (or ⌘⇧=), ⌘− and ⌘0 in the Mac app, or the Size buttons in Settings.',
    ]],
    ['To-dos and checklists', [
      'To-dos are personal things like "clean up my room". Give one a date and it shows on Today from that day.',
      'Each tab also has a checklist for deadlines and applications. Dated items appear under Deadlines on Today.',
    ]],
    ['Week, Year and Stats', [
      'Week: seven days side by side, plus hours per tab against each target. Clear week wipes that week: either just the tasks not done, or everything including logged time (you can undo it).',
      'Year: yearly and monthly goals, and a heatmap of every day you put in hours.',
      'Stats: where your hours went, by tab and by skill, plus skills that moved and skills that need practice.',
    ]],
    ['Keeping your data safe', [
      'Everything saves automatically as you go. In the Mac app it\'s also written to ~/Documents/Schedule Setter/, with a copy kept for each of the last 30 days.',
      'GitHub sync saves everything to your private schedule-setter-data repo a few seconds after each change. The Mac app uses your gh login, so it\'s on by default; in a browser, paste a token once.',
      'Download backup gives you a single file with everything, which you can restore later.',
      'Deleted something by mistake? Press Undo in the message at the bottom of the screen.',
    ]],
  ];
  function guidePanel() {
    return '<section class="panel"><div class="panel-head"><h2>User guide</h2></div><div class="guide">' +
      GUIDE.map(([title, items], i) => '<details' + (i === 0 ? ' open' : '') + '><summary>' + esc(title) + '</summary><ul>' + items.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul></details>').join('') +
      '</div></section>';
  }

  /* ---------- modals ---------- */
  function renderModal() {
    const root = document.getElementById('modal-root');
    const m = ui.modal;
    if (!m) { root.innerHTML = ''; return; }
    let body = '';
    if (m.type === 'task') {
      const p = m.task;
      body = '<h2>' + (m.isNew ? 'New task' : 'Edit task') + '</h2><form data-form="task-modal" class="form-grid">' +
        '<label class="field" style="grid-column:1/-1"><span>Task</span><input type="text" id="m-title" value="' + esc(p.title) + '" required></label>' +
        '<label class="field"><span>Date</span><input type="date" id="m-date" value="' + esc(p.date) + '" required></label>' +
        '<label class="field"><span>Tab</span><select id="m-tab">' + tabOptions(p.tabId) + '</select></label>' +
        '<label class="field"><span>Estimate, hours (optional)</span><input type="number" step="0.25" min="0" id="m-hours" value="' + esc(p.hours > 0 ? p.hours : '') + '"></label>' +
        '<label class="field"><span>Skill</span><input type="text" id="m-skill" list="dl-skills" value="' + esc(p.skill) + '"></label>' +
        '<label class="field" style="grid-column:1/-1"><span>Note</span><input type="text" id="m-note" value="' + esc(p.note) + '"></label>' +
        '<label class="row"><input type="checkbox" id="m-done"' + (p.done ? ' checked' : '') + '> <span>Done</span></label>' +
        '<label class="field"><span>Hours you spent</span><input type="number" step="0.25" min="0" id="m-actual" value="' + esc(p.actual != null ? p.actual : '') + '" placeholder="' + (p.hours > 0 ? 'same as estimate' : 'e.g. 2') + '"></label>' +
        '<div class="row" style="grid-column:1/-1">' + (m.isNew ? '' : '<button class="btn ghost danger" type="button" data-act="del-task" data-id="' + esc(p.id) + '">Delete</button>') +
        '<span class="spacer"></span><button class="btn" type="button" data-act="modal-close">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>' + skillDatalist();
    } else if (m.type === 'tab') {
      const t = m.tab;
      body = '<h2>' + (m.isNew ? 'New tab' : 'Edit tab') + '</h2><form data-form="tab-modal" class="stack">' +
        '<label class="field"><span>Name</span><input type="text" id="m-name" value="' + esc(t.name) + '" required placeholder="e.g. Open source"></label>' +
        '<div class="field"><span>Colour</span><div class="swatches">' + S.COLORS.map(c => '<button type="button" data-act="pick-color" data-color="' + c + '" class="' + (t.color === c ? 'on' : '') + '" style="background:' + c + '" aria-label="Colour ' + c + '"></button>').join('') + '</div></div>' +
        '<label class="field"><span>What this tab is for</span><input type="text" id="m-about" value="' + esc(t.about) + '"></label>' +
        '<label class="field"><span>Weekly target (hours, 0 for none)</span><input type="number" step="0.5" min="0" id="m-weekly" value="' + esc(t.weeklyTarget || 0) + '"></label>' +
        '<div class="row end"><button class="btn" type="button" data-act="modal-close">Cancel</button><button class="btn primary" type="submit">' + (m.isNew ? 'Create tab' : 'Save') + '</button></div></form>';
    } else if (m.type === 'item') {
      const i = m.item;
      body = '<h2>Edit ' + (i.tabId ? 'checklist item' : 'to-do') + '</h2><form data-form="item-modal" class="stack">' +
        '<label class="field"><span>What</span><input type="text" id="m-itext" value="' + esc(i.text) + '" required></label>' +
        '<div class="form-grid"><label class="field"><span>Do by</span><input type="date" id="m-idue" value="' + esc(i.due) + '"></label>' +
        '<label class="field"><span>List</span><select id="m-itab">' + tabOptions(i.tabId) + '<option value=""' + (i.tabId ? '' : ' selected') + '>Personal to-dos</option></select></label></div>' +
        '<label class="field"><span>Note</span><input type="text" id="m-inote" value="' + esc(i.note) + '"></label>' +
        '<div class="row end"><button class="btn" type="button" data-act="modal-close">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>';
    } else if (m.type === 'expense') {
      const e = m.exp, rep = e.repeat && e.repeat !== 'none';
      body = '<h2>Edit expense</h2><form data-form="expense-modal" class="stack">' +
        '<div class="form-grid"><label class="field"><span>Amount</span><input type="number" inputmode="decimal" step="0.01" min="0" id="m-eamt" value="' + esc(e.amount) + '" required></label>' +
        '<label class="field"><span>Category</span><input type="text" id="m-ecat" list="dl-cats-m" value="' + esc(e.category) + '" autocomplete="off"></label></div>' + catDatalist().replace('id="dl-cats"', 'id="dl-cats-m"') +
        '<label class="field"><span>What for</span><input type="text" id="m-enote" value="' + esc(e.note) + '"></label>' +
        '<div class="form-grid"><label class="field"><span>' + (rep ? 'Starts' : 'Date') + '</span><input type="date" id="m-edate" value="' + esc(e.date) + '" required></label>' +
        '<label class="field"><span>Repeats</span><select id="m-erep">' + repeatOptions(e.repeat) + '</select></label>' +
        '<label class="field"><span>Ends (if repeating)</span><input type="date" id="m-euntil" value="' + esc(e.until || '') + '"></label></div>' +
        (rep ? '<p class="muted small">Changing a repeating expense changes every month it counts in. To change it from now on only, press Stop on it and add a new one.</p>' : '') +
        '<div class="row end"><button class="btn ghost danger" type="button" data-act="del-expense" data-id="' + esc(e.id) + '">Delete</button><span class="spacer"></span><button class="btn" type="button" data-act="modal-close">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>';
    } else if (m.type === 'clear-week') {
      const ws = m.from, we = S.addDays(ws, 6), st = S.state;
      const tasks = st.plan.filter(p => p.date >= ws && p.date <= we), open = tasks.filter(p => !p.done).length;
      const logs = st.logs.filter(l => l.date >= ws && l.date <= we).length;
      body = '<h2>Clear the week of ' + esc(d2(ws, { day: 'numeric', month: 'long' })) + '</h2>' +
        '<p>' + tasks.length + ' task' + (tasks.length === 1 ? '' : 's') + ' (' + open + ' not done)' + (logs ? ' and ' + logs + ' logged time entr' + (logs === 1 ? 'y' : 'ies') : '') + ' this week.</p>' +
        '<p class="muted small">Done tasks and logged time are your hours, so the first option keeps them. You can undo either straight after.</p>' +
        '<div class="row end"><button class="btn" type="button" data-act="modal-close">Cancel</button>' +
        '<button class="btn" type="button" data-act="clear-week-go" data-mode="open"' + (open ? '' : ' disabled') + '>Remove tasks not done</button>' +
        '<button class="btn primary danger" type="button" data-act="clear-week-go" data-mode="all">Remove everything</button></div>';
    } else if (m.type === 'goal') {
      const g = m.goal, t = S.today();
      const periods = [[t.slice(0, 7), 'This month (' + MONTH_NAMES[+t.slice(5, 7) - 1] + ')'], [t.slice(0, 4), 'This year (' + t.slice(0, 4) + ')'], ['someday', 'Long term']];
      if (!periods.some(p => p[0] === g.period)) periods.unshift([g.period, /^\d{4}-\d{2}$/.test(g.period) ? MONTH_NAMES[+g.period.slice(5) - 1] + ' ' + g.period.slice(0, 4) : g.period]);
      body = '<h2>Edit goal</h2><form data-form="goal-modal" class="form-grid">' +
        '<label class="field" style="grid-column:1/-1"><span>Goal</span><input type="text" id="m-gtext" value="' + esc(g.text) + '" required></label>' +
        '<label class="field" style="grid-column:1/-1"><span>Why it matters (optional)</span><input type="text" id="m-gwhy" value="' + esc(g.why || '') + '" placeholder="So that…"></label>' +
        '<label class="field"><span>When</span><select id="m-gperiod">' + periods.map(([v, n]) => '<option value="' + esc(v) + '"' + (v === g.period ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></label>' +
        '<label class="field"><span>Tab</span><select id="m-gtab">' + tabOptions(g.tabId || '', true) + '</select></label>' +
        '<label class="field"><span>Target (optional)</span><input type="number" min="0" step="1" id="m-gtarget" value="' + esc(g.target > 0 ? g.target : '') + '" placeholder="e.g. 12"></label>' +
        '<label class="field"><span>Count progress by</span><select id="m-gmeasure"><option value="count"' + (g.measure !== 'hours' ? ' selected' : '') + '>Adding +1 myself</option><option value="hours"' + (g.measure === 'hours' ? ' selected' : '') + '>Hours logged in the tab</option></select></label>' +
        '<div class="row" style="grid-column:1/-1"><span class="spacer"></span><button class="btn" type="button" data-act="modal-close">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>';
    } else if (m.type === 'confirm') {
      body = '<h2>' + esc(m.title) + '</h2><p>' + esc(m.body) + '</p><div class="row end"><button class="btn" data-act="modal-close">Cancel</button><button class="btn primary" data-act="confirm-ok">' + esc(m.ok) + '</button></div>';
    } else if (m.type === 'text') {
      body = '<h2>' + esc(m.title) + '</h2><p class="muted small">Copying was blocked, so select the text below and copy it yourself.</p><textarea id="m-text" rows="14" class="mono" readonly>' + esc(m.text) + '</textarea><div class="row end"><button class="btn" data-act="modal-close">Close</button></div>';
    }
    root.innerHTML = '<div class="modal-back" data-act="modal-back"><div class="modal" role="dialog" aria-modal="true">' + body + '</div></div>';
    const first = root.querySelector('input:not([type=hidden]), textarea, button.primary');
    if (first && !m.focused) { first.focus(); if (first.select && m.type === 'text') first.select(); m.focused = true; }
  }
  function openModal(m) { ui.modal = m; renderModal(); }
  function closeModal() { ui.modal = null; renderModal(); }
  function confirmBox(title, body, ok, onOk) { openModal({ type: 'confirm', title, body, ok, onOk }); }

  function renderToast() {
    const root = document.getElementById('toast-root');
    if (!ui.toast) { root.innerHTML = ''; return; }
    root.innerHTML = '<div class="toast" role="status"><span>' + esc(ui.toast.msg) + '</span>' + (ui.toast.undo ? '<button data-act="toast-undo">Undo</button>' : '') + '</div>';
  }

  /* ---------- render ---------- */
  function view() {
    switch (ui.route) {
      case 'todo': return viewTodo();
      case 'week': return viewWeek();
      case 'year': return viewYear();
      case 'stats': return viewStats();
      case 'import': return viewImport();
      case 'data': return viewData();
      case 'tab': return viewTab();
      case 'goals': return viewGoals();
      case 'notes': return viewNotes();
      case 'money': return viewExpenses();
      default: return viewToday();
    }
  }
  function renderRail() { document.getElementById('rail').innerHTML = rail(); }
  function renderMain() {
    document.querySelectorAll('[data-keep]').forEach(el => { keep[el.id] = el.value; });
    const ae = document.activeElement;
    const focusId = ae && ae.id && document.getElementById('main').contains(ae) ? ae.id : null;
    const sel = focusId && 'selectionStart' in ae ? [ae.selectionStart, ae.selectionEnd] : null;
    document.getElementById('main').innerHTML = '<div class="page">' + banners() + view() + '</div>';
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.focus({ preventScroll: true }); if (sel && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text input */ } }
    }
  }
  function render() { renderRail(); renderMain(); renderModal(); }

  function readHash() {
    const h = decodeURIComponent(location.hash.slice(1)) || 'today';
    if (h.startsWith('tab-')) { ui.route = 'tab'; ui.tabId = h.slice(4); }
    else ui.route = VIEWS.some(v => v[0] === h) ? h : 'today';
  }
  function go(hash) { if (location.hash === '#' + hash) render(); else location.hash = hash; }

  /* ---------- actions ---------- */
  function val(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function newTaskModal(date, tabId) {
    openModal({ type: 'task', isNew: true, task: { id: S.uid(), date: date || ui.day, tabId: tabId || (S.state.tabs[0] && S.state.tabs[0].id), title: '', start: '', end: '', hours: 0, skill: '', note: '', done: false, actual: null } });
  }

  const ACT = {
    'day-shift': el => { ui.day = S.addDays(ui.day, +el.dataset.n); renderMain(); },
    'day-today': () => { ui.day = S.today(); renderMain(); },
    'goto-day': (el, e) => { e.preventDefault(); ui.day = el.dataset.date; go('today'); },
    'week-shift': el => { ui.weekOf = S.addDays(ui.weekOf, +el.dataset.n); renderMain(); },
    'week-now': () => { ui.weekOf = S.today(); renderMain(); },
    'goto-week': (el, e) => { e.preventDefault(); ui.weekOf = el.dataset.date; go('week'); },
    'year-shift': el => { ui.year += +el.dataset.n; renderMain(); },
    'year-now': () => { ui.year = +S.today().slice(0, 4); renderMain(); },
    'range': el => { ui.range = el.dataset.r; renderMain(); },

    'new-task': el => newTaskModal(el.dataset.date, el.dataset.tab),
    'clear-week': el => openModal({ type: 'clear-week', from: el.dataset.date }),
    'clear-week-go': el => {
      const ws = ui.modal.from, we = S.addDays(ws, 6), all = el.dataset.mode === 'all', inWeek = x => x.date >= ws && x.date <= we;
      closeModal();
      undoable(all ? 'Week cleared' : 'Unfinished tasks removed', st => {
        st.plan = st.plan.filter(p => !inWeek(p) || (!all && p.done));
        if (all) st.logs = st.logs.filter(l => !inWeek(l));
      });
    },
    'edit-task': el => {
      const p = S.state.plan.find(x => x.id === el.dataset.id);
      if (p) openModal({ type: 'task', isNew: false, task: Object.assign({}, p) });
    },
    'del-task': el => { closeModal(); undoable('Task deleted', st => { st.plan = st.plan.filter(p => p.id !== el.dataset.id); }); },
    'del-log': el => undoable('Time entry deleted', st => { st.logs = st.logs.filter(l => l.id !== el.dataset.id); }),
    'del-goal': el => undoable('Goal deleted', st => { st.goals = st.goals.filter(g => g.id !== el.dataset.id); }),
    'edit-goal': el => { const g = S.state.goals.find(x => x.id === el.dataset.id); if (g) openModal({ type: 'goal', goal: Object.assign({}, g) }); },
    'goal-inc': el => {
      let reached = false;
      S.mutate(st => {
        const g = st.goals.find(x => x.id === el.dataset.id);
        if (!g) return;
        g.count = (g.count || 0) + 1;
        if (g.target > 0 && g.count >= g.target && !g.done) { g.done = true; reached = true; }
      });
      if (reached) toast('Goal reached');
    },

    'note-new': () => {
      const now = new Date().toISOString(), id = S.uid();
      ui.noteId = id; ui.noteQuery = '';
      S.mutate(st => { st.notebook.push({ id, title: '', body: '', createdAt: now, updatedAt: now }); });
      const t = document.getElementById('note-title-' + id);
      if (t) t.focus();
    },
    'note-open': el => { ui.noteId = el.dataset.id; renderMain(); },
    'note-del': el => {
      const id = el.dataset.id;
      ui.noteId = null;
      undoable('Note deleted', st => { st.notebook = st.notebook.filter(n => n.id !== id); });
    },
    'exp-range': el => { ui.expRange = el.dataset.r; renderMain(); },
    'exp-now': () => { ui.expDate = S.today(); renderMain(); },
    'exp-shift': el => {
      const n = +el.dataset.n, d = ui.expDate;
      if (ui.expRange === 'day') ui.expDate = S.addDays(d, n);
      else if (ui.expRange === 'month') { let y = +d.slice(0, 4), m = +d.slice(5, 7) + n; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } ui.expDate = y + '-' + S.pad(m) + '-01'; }
      else ui.expDate = (+d.slice(0, 4) + n) + '-01-01';
      delete keep['ex-date'];
      renderMain();
    },
    'exp-goto': (el, e) => { e.preventDefault(); ui.expRange = 'day'; ui.expDate = el.dataset.date; delete keep['ex-date']; renderMain(); window.scrollTo(0, 0); },
    'exp-cat': el => { const f = document.getElementById('ex-cat'); if (f) { f.value = el.dataset.c; keep['ex-cat'] = f.value; const a = document.getElementById('ex-amt'); if (a && !a.value) a.focus(); } },
    'edit-expense': el => { const e = S.state.expenses.find(x => x.id === el.dataset.id); if (e) openModal({ type: 'expense', exp: Object.assign({ note: '', category: '', repeat: 'none', until: '' }, e) }); },
    'del-expense': el => {
      const id = el.dataset.id;
      if (ui.modal && ui.modal.type === 'expense') closeModal();
      undoable('Expense deleted', st => { st.expenses = st.expenses.filter(x => x.id !== id); });
    },
    'stop-expense': el => undoable('Stopped: it won\'t count after today', st => { const e = st.expenses.find(x => x.id === el.dataset.id); if (e) e.until = S.today() < e.date ? e.date : S.today(); }),
    'edit-item': el => { const i = S.state.items.find(x => x.id === el.dataset.id); if (i) openModal({ type: 'item', item: Object.assign({ note: '', due: '' }, i) }); },
    'del-item': el => undoable('Item deleted', st => { st.items = st.items.filter(i => i.id !== el.dataset.id); }),
    'del-skill': el => {
      const k = S.state.skills.find(x => x.id === el.dataset.id);
      undoable('Skill "' + (k ? k.name : '') + '" deleted (its hours stay on the tab)', st => { st.skills = st.skills.filter(x => x.id !== el.dataset.id); });
    },
    'skill-level': el => S.mutate(st => { const k = st.skills.find(x => x.id === el.dataset.id); if (k) S.setSkillLevel(st, k, +el.dataset.level); }),

    'overdue-move': () => {
      const t = S.today();
      undoable('Moved unfinished tasks to today', st => { st.plan.forEach(p => { if (!p.done && p.date < t) { p.date = t; } }); });
    },
    'overdue-drop': () => {
      const t = S.today();
      const n = S.state.plan.filter(p => !p.done && p.date < t).length;
      undoable(n + ' unfinished task' + (n === 1 ? '' : 's') + ' dropped', st => { st.plan = st.plan.filter(p => p.done || p.date >= t); });
    },

    'timer-stop': () => {
      const tm = S.state.timer;
      if (!tm) return;
      const hours = Math.round((Date.now() - new Date(tm.startedAt).getTime()) / 36000) / 100;
      if (hours < 0.02) { S.mutate(st => { st.timer = null; }); toast('Under a minute, so nothing was logged'); return; }
      S.mutate(st => {
        st.logs.push({ id: S.uid(), date: S.iso(new Date(tm.startedAt)), tabId: tm.tabId, hours, skill: tm.skill || '', note: tm.note || '', source: 'timer' });
        if (tm.skill) S.ensureSkill(st, tm.tabId, tm.skill);
        st.timer = null;
      });
      toast('Logged ' + fmtH(hours) + ' to ' + tabName(tm.tabId));
    },
    'timer-discard': () => undoable('Timer discarded', st => { st.timer = null; }),

    'new-tab': (el, e) => { e.preventDefault(); openModal({ type: 'tab', isNew: true, tab: { name: '', color: S.COLORS[S.state.tabs.length % S.COLORS.length], about: '', weeklyTarget: 0 } }); },
    'edit-tab': (el, e) => { e.preventDefault(); const t = S.tab(el.dataset.id); if (t) openModal({ type: 'tab', isNew: false, tab: Object.assign({}, t) }); },
    'tab-move': el => S.mutate(st => {
      const i = st.tabs.findIndex(t => t.id === el.dataset.id), j = i + (+el.dataset.dir);
      if (i < 0 || j < 0 || j >= st.tabs.length) return;
      const [t] = st.tabs.splice(i, 1);
      st.tabs.splice(j, 0, t);
    }),
    'pick-color': el => {
      ui.modal.tab.color = el.dataset.color;
      ui.modal.tab.name = val('m-name'); ui.modal.tab.about = val('m-about'); ui.modal.tab.weeklyTarget = val('m-weekly');
      renderModal();
    },
    'del-tab': el => {
      const t = S.tab(el.dataset.id), st = S.state;
      if (!t) return;
      const n = st.plan.filter(p => p.tabId === t.id).length + st.logs.filter(l => l.tabId === t.id).length;
      confirmBox('Remove "' + t.name + '"?', 'This removes the tab with its ' + S.skillsOf(t.id).length + ' skills, ' + n + ' tasks and time entries, its goals and checklist. You can undo right after.', 'Remove tab', () => {
        undoable('Tab "' + t.name + '" removed', s => {
          s.tabs = s.tabs.filter(x => x.id !== t.id);
          ['skills', 'plan', 'logs', 'items'].forEach(k => { s[k] = s[k].filter(x => x.tabId !== t.id); });
          s.goals = s.goals.filter(g => g.tabId !== t.id);
          if (s.timer && s.timer.tabId === t.id) s.timer = null;
        });
        if (ui.route === 'tab') go('today');
      });
    },

    'copy-prompt': () => {
      const text = P.aiPrompt();
      const fallback = () => openModal({ type: 'text', title: 'Prompt for Claude / ChatGPT', text });
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast('Prompt copied. Paste it into Claude or ChatGPT and add what you want planned.'), fallback);
      else fallback();
    },
    'import-example': () => { ui.importText = P.EXAMPLE; saveDraft(); renderMain(); },
    'import-apply': () => {
      const parsed = currentImport();
      if (!parsed || !parsed.taskCount && !parsed.goals.length && !parsed.todos.length) { toast('Nothing to import yet. Paste a plan first.'); return; }
      const before = JSON.parse(JSON.stringify(S.state));
      P.apply(parsed, importMode(parsed));
      ui.importText = ''; saveDraft();
      if (parsed.dates.length) { ui.weekOf = parsed.dates[0]; toast('Imported ' + parsed.taskCount + ' tasks', before); go('week'); }
      else if (parsed.goals.length) { toast('Imported ' + parsed.goals.length + ' goals', before); go('goals'); }
      else { toast('Added ' + parsed.todos.length + ' to-dos', before); go('todo'); }
    },
    'undo-import': () => {
      const snap = S.getSnapshot();
      if (!snap) return;
      confirmBox('Restore the snapshot?', 'This puts back everything as it was on ' + new Date(snap.at).toLocaleString() + ' (' + snap.label + '). Changes made since then are lost.', 'Restore', () => {
        S.replaceState(snap.state); S.clearSnapshot(); toast('Snapshot restored');
      });
    },

    'bg-pick': el => S.mutate(st => { st.settings.background = el.dataset.id; }),
    'zoom': el => { if (window.desktop) window.desktop.zoomStep(+el.dataset.n); },
    'reveal-data': () => { if (window.desktop) window.desktop.reveal(); },
    'sync-now': () => Y.check(),
    'sync-off': () => { Y.setConfig(Object.assign(Y.config(), { auto: false })); toast('Sync paused'); renderMain(); },
    'sync-on': () => { Y.setConfig(Object.assign(Y.config(), { auto: true })); Y.check(); },
    'sync-use-remote': () => Y.useRemote(),
    'sync-keep-local': () => Y.keepLocal(),
    'export': () => {
      const blob = new Blob([JSON.stringify(S.state, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'schedule-setter-backup-' + S.today() + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },
    'reset': () => confirmBox('Erase everything?', 'All tabs, skills, plans, logs, goals and checklists will be removed and the four starting tabs put back.', 'Erase', () => {
      const before = JSON.parse(JSON.stringify(S.state));
      S.replaceState(S.defaultState());
      toast('Everything erased', before);
      go('today');
    }),

    'modal-close': () => closeModal(),
    'modal-back': (el, e) => { if (e.target === el) closeModal(); },
    'confirm-ok': () => { const fn = ui.modal && ui.modal.onOk; closeModal(); if (fn) fn(); },
    'toast-undo': () => {
      if (ui.toast && ui.toast.undo) { S.replaceState(ui.toast.undo); ui.toast = null; renderToast(); }
    },
  };

  const CHANGE = {
    'day-pick': el => { if (S.validISO(el.value)) { ui.day = el.value; renderMain(); } },
    'toggle-task': el => S.mutate(st => {
      const p = st.plan.find(x => x.id === el.dataset.id);
      if (!p) return;
      p.done = el.checked;
      if (p.done && p.actual == null && p.hours > 0) p.actual = p.hours;
      // no estimate: jump straight to the hours box so you can log what it took
      if (p.done && !(p.hours > 0) && p.actual == null) setTimeout(() => { const box = document.getElementById('ac-' + p.id); if (box) box.focus(); }, 0);
    }),
    'task-actual': el => S.mutate(st => { const p = st.plan.find(x => x.id === el.dataset.id); if (p) p.actual = Math.max(0, S.num(el.value)); }),
    'toggle-goal': el => S.mutate(st => { const g = st.goals.find(x => x.id === el.dataset.id); if (g) g.done = el.checked; }),
    'toggle-item': el => S.mutate(st => { const i = st.items.find(x => x.id === el.dataset.id); if (i) { i.done = el.checked; i.doneAt = el.checked ? new Date().toISOString() : null; } }),
    'skill-name': el => {
      const name = el.value.trim();
      if (!name) { renderMain(); return; }
      S.mutate(st => {
        const k = st.skills.find(x => x.id === el.dataset.id);
        if (!k || k.name === name) return;
        // keep hours attached: rename the skill on tasks and logs too
        const old = k.name.toLowerCase();
        st.plan.forEach(p => { if (p.tabId === k.tabId && (p.skill || '').toLowerCase() === old) p.skill = name; });
        st.logs.forEach(l => { if (l.tabId === k.tabId && (l.skill || '').toLowerCase() === old) l.skill = name; });
        k.name = name;
      });
    },
    'skill-target': el => S.mutate(st => { const k = st.skills.find(x => x.id === el.dataset.id); if (k) k.target = +el.value; }),
    'bg-dim': el => S.mutate(st => { st.settings.bgDim = +el.value; }),
    'import-mode': el => { ui.importMode = el.value; document.getElementById('import-preview').innerHTML = importPreview(); },
    'restore': el => {
      const f = el.files && el.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        let data;
        try { data = JSON.parse(r.result); } catch (e) { toast('That file is not a Schedule Setter backup (not valid JSON).'); return; }
        if (!data || !Array.isArray(data.tabs) || !Array.isArray(data.plan)) { toast('That file is not a Schedule Setter backup.'); return; }
        confirmBox('Restore this backup?', 'Replaces everything here with the backup from ' + (data.updatedAt ? new Date(data.updatedAt).toLocaleString() : 'an unknown date') + ' (' + data.tabs.length + ' tabs, ' + data.plan.length + ' tasks).', 'Restore', () => {
          S.snapshot('Everything before restoring a backup');
          S.replaceState(data);
          toast('Backup restored');
        });
      };
      r.readAsText(f);
      el.value = '';
    },
  };

  const INPUT = {
    'import-text': el => {
      ui.importText = el.value; saveDraft();
      clearTimeout(INPUT._t);
      INPUT._t = setTimeout(() => { const pv = document.getElementById('import-preview'); if (pv) pv.innerHTML = importPreview(); }, 150);
    },
    'note-search': el => {
      ui.noteQuery = el.value;
      const list = document.getElementById('note-list');
      if (list) list.innerHTML = noteList();
    },
    'note-edit': el => {
      const id = el.dataset.id, field = el.dataset.field, value = el.value;
      const label = document.getElementById('nt-t-' + id);  // keep the list's title in step while typing
      if (label) label.textContent = noteTitle({ title: val('note-title-' + id), body: (document.getElementById('note-body-' + id) || {}).value || '' });
      const key = '_ne' + field;  // one timer per field, so a title edit isn't lost by typing in the body straight after
      clearTimeout(INPUT[key]);
      INPUT[key] = setTimeout(() => {
        suppressRender = true;
        S.mutate(st => { const n = st.notebook.find(x => x.id === id); if (n) { n[field] = value; n.updatedAt = new Date().toISOString(); } });
        suppressRender = false;
      }, 400);
    },
    'tab-notes': el => {
      clearTimeout(INPUT._n);
      INPUT._n = setTimeout(() => {
        suppressRender = true;
        S.mutate(st => { const t = st.tabs.find(x => x.id === el.dataset.id); if (t) t.notes = el.value; });
        suppressRender = false;
      }, 500);
    },
  };

  const FORM = {
    'add-task': f => {
      const title = val('nt-title'), tabId = val('nt-tab');
      if (!title) return;
      const hours = Math.max(0, S.num(val('nt-hours')));
      const skill = val('nt-skill');
      clearFields(['nt-title', 'nt-hours', 'nt-skill']);
      S.mutate(st => {
        if (skill) S.ensureSkill(st, tabId, skill);
        st.plan.push({ id: S.uid(), date: f.dataset.date, tabId, title, start: '', end: '', hours, skill, done: false, actual: null, note: '' });
      });
      const el = document.getElementById('nt-title'); if (el) el.focus();
    },
    'add-log': f => {
      const hours = S.num(val('nl-hours'));
      if (hours <= 0) { toast('Enter how many hours you spent'); return; }
      const tabId = val('nl-tab'), skill = val('nl-skill'), note = val('nl-note');
      clearFields(['nl-hours', 'nl-skill', 'nl-note']);
      S.mutate(st => {
        if (skill) S.ensureSkill(st, tabId, skill);
        st.logs.push({ id: S.uid(), date: f.dataset.date, tabId, hours, skill, note, source: 'manual' });
      });
    },
    'timer-start': () => {
      const tabId = val('tm-tab');
      if (!tabId) return;
      const timer = { tabId, skill: val('tm-skill'), note: val('tm-note'), startedAt: new Date().toISOString() };
      clearFields(['tm-skill', 'tm-note']);
      S.mutate(st => { st.timer = timer; });
    },
    'add-goal': f => {
      const period = f.dataset.period, fixed = f.dataset.tab;
      const k = 'ng-' + period + (fixed ? '-' + fixed : '');
      const text = val(k + '-text');
      if (!text) return;
      const tabId = fixed || val(k + '-tab') || null;
      clearFields([k + '-text']);
      S.mutate(st => { st.goals.push({ id: S.uid(), period, tabId, text, done: false }); });
      const el = document.getElementById(k + '-text'); if (el) el.focus();
    },
    'goal-modal': () => {
      const text = val('m-gtext');
      if (!text) return;
      const target = Math.max(0, Math.round(S.num(val('m-gtarget'))));
      const patch = { text, why: val('m-gwhy'), period: val('m-gperiod'), tabId: val('m-gtab') || null, target, measure: val('m-gmeasure') };
      if (patch.measure === 'hours' && !patch.tabId && target) { toast('Pick a tab to count hours from'); return; }
      S.mutate(st => { const g = st.goals.find(x => x.id === ui.modal.goal.id); if (g) Object.assign(g, patch); });
      closeModal();
    },
    'add-skill': f => {
      const tabId = f.dataset.tab, name = val('ns-name-' + tabId);
      if (!name) return;
      if (S.findSkill(tabId, name)) { toast('"' + name + '" is already a skill in this tab'); return; }
      const target = document.getElementById('ns-tgt-' + tabId) ? +val('ns-tgt-' + tabId) : 4, level = +val('ns-lvl-' + tabId);  // new skills start at 0, aiming for 4 (Solid)
      clearFields(['ns-name-' + tabId]);
      S.mutate(st => {
        const k = S.ensureSkill(st, tabId, name);
        k.target = target;
        S.setSkillLevel(st, k, level);
        if (!k.history.length) k.history.push({ date: S.today(), level: k.level });
      });
    },
    'add-item': f => {
      const tabId = f.dataset.tab, text = val('ni-text-' + tabId);
      if (!text) return;
      const due = val('ni-due-' + tabId);
      clearFields(['ni-text-' + tabId, 'ni-due-' + tabId]);
      S.mutate(st => { st.items.push({ id: S.uid(), tabId, text, due: S.validISO(due) ? due : '', done: false }); });
    },
    'add-todo': f => {
      const quick = !!document.getElementById('td-quick') && f.contains(document.getElementById('td-quick'));
      const text = quick ? val('td-quick') : val('td-text');
      if (!text) return;
      const due = quick ? (f.dataset.date || '') : val('td-due');
      clearFields(quick ? ['td-quick'] : ['td-text', 'td-due']);
      S.mutate(st => { st.items.push({ id: S.uid(), tabId: '', text, due: S.validISO(due) ? due : '', note: '', done: false }); });
      const el = document.getElementById(quick ? 'td-quick' : 'td-text'); if (el) el.focus();
    },
    'add-expense': () => {
      const amount = Math.round(S.num(val('ex-amt')) * 100) / 100;
      if (!(amount > 0)) { toast('Enter an amount'); return; }
      const date = S.validISO(val('ex-date')) ? val('ex-date') : S.today();
      const e = { id: S.uid(), date, amount, category: val('ex-cat') || 'Other', note: val('ex-note'), repeat: val('ex-rep') || 'none', until: '', createdAt: new Date().toISOString() };
      clearFields(['ex-amt', 'ex-cat', 'ex-note', 'ex-date']);
      const sel = document.getElementById('ex-rep'); if (sel) sel.value = 'none'; delete keep['ex-rep'];
      S.mutate(st => { st.expenses.push(e); });
      toast('Added ' + moneyText(amount) + (e.repeat === 'none' ? '' : e.repeat === 'monthly' ? ' every month' : ' every year'));
      const a = document.getElementById('ex-amt'); if (a) a.focus();
    },
    'expense-modal': () => {
      const amount = Math.round(S.num(val('m-eamt')) * 100) / 100, date = val('m-edate'), until = val('m-euntil'), repeat = val('m-erep') || 'none';
      if (!(amount > 0)) { toast('Enter an amount'); return; }
      if (!S.validISO(date)) { toast('Pick a date'); return; }
      const patch = { amount, date, category: val('m-ecat') || 'Other', note: val('m-enote'), repeat, until: repeat !== 'none' && S.validISO(until) && until >= date ? until : '' };
      S.mutate(st => { const e = st.expenses.find(x => x.id === ui.modal.exp.id); if (e) Object.assign(e, patch); });
      closeModal();
    },
    'exp-settings': () => {
      S.mutate(st => { st.settings.currency = val('es-cur').slice(0, 4); st.settings.monthlyBudget = Math.max(0, S.num(val('es-budget'))); });
      toast('Saved');
    },
    'item-modal': () => {
      const text = val('m-itext');
      if (!text) return;
      const due = val('m-idue');
      const patch = { text, due: S.validISO(due) ? due : '', tabId: val('m-itab'), note: val('m-inote') };
      S.mutate(st => { const i = st.items.find(x => x.id === ui.modal.item.id); if (i) Object.assign(i, patch); });
      closeModal();
    },
    'task-modal': () => {
      const m = ui.modal, p = m.task;
      const title = val('m-title'), date = val('m-date');
      if (!title || !S.validISO(date)) { toast('A task needs a title and a date'); return; }
      const hours = Math.max(0, S.num(val('m-hours')));
      const done = document.getElementById('m-done').checked;
      const actualRaw = val('m-actual');
      const next = Object.assign({}, p, {
        title, date, tabId: val('m-tab'), start: '', end: '', hours,
        skill: val('m-skill'), note: val('m-note'), done,
        actual: actualRaw !== '' ? Math.max(0, S.num(actualRaw)) : (done && hours > 0 ? hours : null),
      });
      S.mutate(st => {
        if (next.skill) next.skill = S.ensureSkill(st, next.tabId, next.skill).name;
        const i = st.plan.findIndex(x => x.id === p.id);
        if (i >= 0) st.plan[i] = next; else st.plan.push(next);
      });
      closeModal();
    },
    'tab-modal': () => {
      const m = ui.modal, name = val('m-name');
      if (!name) return;
      const clash = S.state.tabs.find(t => t.name.toLowerCase() === name.toLowerCase() && t.id !== m.tab.id);
      if (clash) { toast('You already have a tab called "' + clash.name + '"'); return; }
      const patch = { name, color: m.tab.color, about: val('m-about'), weeklyTarget: Math.max(0, S.num(val('m-weekly'))) };
      let id = m.tab.id;
      S.mutate(st => {
        if (m.isNew) { id = S.uid(); st.tabs.push(Object.assign({ id, notes: '' }, patch)); }
        else Object.assign(st.tabs.find(t => t.id === id), patch);
      });
      closeModal();
      if (m.isNew) go('tab-' + id);
    },
    'sync-save': () => {
      const c = { owner: val('sy-owner'), repo: val('sy-repo'), branch: val('sy-branch'), path: val('sy-path'), token: val('sy-token'), auto: true };
      if (!c.token && !(window.desktop && window.desktop.githubToken)) { toast('Paste a GitHub token'); return; }
      Y.setConfig(c);
      Y.check();
    },
    'bg-custom': () => {
      const url = val('bg-url');
      if (!/^https:\/\/\S+$/i.test(url)) { toast('Paste a full image link starting with https://'); return; }
      S.mutate(st => { st.settings.bgCustom = url; st.settings.background = 'custom'; });
    },
    'settings': () => {
      S.mutate(st => {
        st.settings.dailyTarget = Math.max(0, S.num(val('st-daily')));
        st.settings.streakMin = Math.max(0, S.num(val('st-streak')));
        st.settings.staleDays = Math.max(1, Math.round(S.num(val('st-stale'))) || 14);
      });
      setTheme(val('st-theme'));
      toast('Settings saved');
    },
  };

  /* ---------- misc ---------- */
  function saveDraft() { try { localStorage.setItem('groundwork.importDraft', ui.importText); } catch (e) { /* ignore */ } }
  function loadDraft() { try { return localStorage.getItem('groundwork.importDraft') || ''; } catch (e) { return ''; } }
  function setTheme(v) {
    try { localStorage.setItem('groundwork.theme', v); } catch (e) { /* ignore */ }
    if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme;
  }

  function boot() {
    if (window.desktop) document.documentElement.classList.add('is-desktop'); // Mac app window styling
    S.load();
    try { setTheme(localStorage.getItem('groundwork.theme') || 'system'); } catch (e) { /* ignore */ }
    ui.importText = loadDraft();
    readHash();

    document.addEventListener('click', e => {
      const el = e.target.closest('[data-act]');
      if (el && ACT[el.dataset.act]) ACT[el.dataset.act](el, e);
    });
    document.addEventListener('change', e => {
      const el = e.target.closest('[data-change]');
      if (el && CHANGE[el.dataset.change]) CHANGE[el.dataset.change](el, e);
    });
    document.addEventListener('input', e => {
      const el = e.target.closest('[data-input]');
      if (el && INPUT[el.dataset.input]) INPUT[el.dataset.input](el, e);
    });
    document.addEventListener('submit', e => {
      const f = e.target.closest('[data-form]');
      if (!f) return;
      e.preventDefault();
      if (FORM[f.dataset.form]) FORM[f.dataset.form](f, e);
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.modal) closeModal(); });
    window.addEventListener('hashchange', () => { readHash(); render(); window.scrollTo(0, 0); });
    if (window.desktop && window.desktop.onZoom) window.desktop.onZoom(z => { const el = document.getElementById('zoom-pct'); if (el) el.textContent = Math.round(z * 100) + '%'; });

    S.on(() => { B.apply(); if (!suppressRender) render(); else renderRail(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') B.apply(); });
    Y.on(() => {
      renderRail();
      const conflictChanged = (Y.status === 'conflict') !== (lastSyncStatus === 'conflict');
      if (ui.route === 'data' || conflictChanged) renderMain();
      lastSyncStatus = Y.status;
    });

    setInterval(() => {
      const tm = S.state.timer;
      if (!tm) return;
      const s = elapsed(tm);
      const a = document.getElementById('timer-clock'), b = document.getElementById('rail-timer');
      if (a) a.textContent = s;
      if (b) b.textContent = s;
    }, 1000);

    B.apply();
    render();
    Y.init();
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
  }

  boot();
})();
