/* Schedule Setter — plain-text plan format.
 *
 *   @start 2026-11-03                 optional, lets you write "# Day 1", "# Day 2" ...
 *   @mode replace | replace-tabs | add  optional, overrides the import mode
 *
 *   # 2026-11-03                      a day (weekday names are fine: "# Mon 2026-11-03")
 *   - Coding | Graphs: 4 BFS problems | skill: Graphs
 *   - QuantFest Prep | Blitzstein ch.2 exercises | skill: Probability | est: 1.5h
 *   - [x] Semester Prep | DA lecture 7 revision        ([x] = already done)
 *
 *   Days have no clock times: a day is a list of tasks, each with an optional
 *   hours estimate. A leading duration ("2h | Coding | …") also sets the
 *   estimate, and clock times from older plans ("09:00-11:00 | …") are turned
 *   into an estimate with the times dropped.
 *
 *   # 2026-11-10 to 2026-11-14 weekdays   same tasks on every (week)day of a range
 *   # Day 3                            relative to @start
 *
 *   # Goals 2026-11                    monthly goals ("# Goals 2026" for the year, "# Goals someday" for long term)
 *   - Coding | Finish 60 graph problems
 *
 *   # To-dos                          personal to-dos (chores, errands)
 *   - Clean up my room
 *   - 2026-11-12 | Pay hostel fee     optional do-by date first
 */
(function () {
  const S = window.GW.store;
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  function parseClock(h, m, ap) {
    let hh = parseInt(h, 10);
    const mm = m ? parseInt(m, 10) : 0;
    if (ap) {
      ap = ap.toLowerCase();
      if (ap === 'pm' && hh < 12) hh += 12;
      if (ap === 'am' && hh === 12) hh = 0;
    }
    if (hh > 24 || mm > 59) return null;
    return S.pad(hh % 24) + ':' + S.pad(mm);
  }

  /* "09:00-11:00", "9am-11:30am", "2h", "1.5h", "90m", "1h30m", "2 hours" */
  function parseTime(raw) {
    const t = raw.trim().toLowerCase();
    let m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/.exec(t);
    if (m) {
      const ap1 = m[3] || (m[6] && +m[1] <= +m[4] ? m[6] : null);
      const start = parseClock(m[1], m[2], ap1);
      const end = parseClock(m[4], m[5], m[6]);
      if (!start || !end) return null;
      return { start, end, hours: S.spanHours(start, end) };
    }
    m = /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+)\s*(?:m|min|mins|minutes))?$/.exec(t);
    if (m && (m[1] || m[2])) {
      const hours = (m[1] ? parseFloat(m[1]) : 0) + (m[2] ? parseInt(m[2], 10) / 60 : 0);
      if (hours <= 0) return null;
      return { start: '', end: '', hours: Math.round(hours * 100) / 100 };
    }
    return null;
  }

  function parsePeriod(rest) {
    const r = rest.trim().toLowerCase();
    if (/^(someday|some day|long[- ]term|later|life)$/.test(r)) return 'someday';
    let m = /(\d{4})-(\d{2})\b/.exec(r);
    if (m && +m[2] >= 1 && +m[2] <= 12) return m[1] + '-' + m[2];
    m = /([a-z]{3,})\s*,?\s*(\d{4})/.exec(r);
    if (m && MONTHS.indexOf(m[1].slice(0, 3)) >= 0) return m[2] + '-' + S.pad(MONTHS.indexOf(m[1].slice(0, 3)) + 1);
    m = /^(\d{4})$/.exec(r) || /\b(\d{4})\b/.exec(r);
    if (m) return m[1];
    return null;
  }

  function cleanLine(line) {
    return line.replace(/\*\*/g, '').replace(/`/g, '').trim();
  }

  function parse(text) {
    const out = {
      days: {},          // date -> [item]
      goals: [],         // {period, tabName, text, line}
      todos: [],         // {text, due, done, line}
      warnings: [],      // {line, msg}
      mode: null,
      taskCount: 0,
    };
    let start = null;
    let ctx = null;        // {type:'days', dates:[...]} | {type:'goals', period}
    const lines = (text || '').split(/\r?\n/);

    lines.forEach((rawLine, i) => {
      const ln = i + 1;
      const line = cleanLine(rawLine);
      if (!line || line.startsWith('//') || line.startsWith('>') || /^```/.test(line)) return;

      // directives
      let m = /^@(\w+)\s*[:=]?\s*(.*)$/.exec(line);
      if (m) {
        const key = m[1].toLowerCase(), val = m[2].trim();
        if (key === 'start') {
          const d = (/\d{4}-\d{2}-\d{2}/.exec(val) || [])[0];
          if (d && S.validISO(d)) start = d; else out.warnings.push({ line: ln, msg: '@start needs a date like 2026-11-03' });
        } else if (key === 'mode') {
          const v = val.toLowerCase();
          if (v === 'replace' || v === 'replace-days') out.mode = 'replace-days';
          else if (v === 'replace-tabs') out.mode = 'replace-tabs';
          else if (v === 'add') out.mode = 'add';
          else out.warnings.push({ line: ln, msg: '@mode must be replace, replace-tabs or add' });
        } else {
          out.warnings.push({ line: ln, msg: 'Unknown directive @' + key });
        }
        return;
      }

      // headings
      if (line.startsWith('#')) {
        const h = line.replace(/^#+\s*/, '').replace(/[:\s]+$/, '');
        if (/^(to-?dos?|personal|errands|chores)\b/i.test(h)) { ctx = { type: 'todos' }; return; }
        const gm = /^(goals?|targets?|milestones?)\b\s*(?:for)?\s*(.*)$/i.exec(h);
        if (gm) {
          const period = parsePeriod(gm[2]);
          if (period) ctx = { type: 'goals', period };
          else { ctx = null; out.warnings.push({ line: ln, msg: 'Goals heading needs a month (2026-11), a year (2026) or "someday"' }); }
          return;
        }
        const dates = h.match(/\d{4}-\d{2}-\d{2}/g) || [];
        if (dates.length >= 2) {
          const [a, b] = dates;
          if (!S.validISO(a) || !S.validISO(b) || b < a) { ctx = null; out.warnings.push({ line: ln, msg: 'Bad date range' }); return; }
          if (S.daysBetween(a, b) > 366) { ctx = null; out.warnings.push({ line: ln, msg: 'Range is longer than a year' }); return; }
          const weekdays = /weekdays?|mon\s*-\s*fri/i.test(h);
          const weekends = /weekends?|sat\s*-\s*sun/i.test(h);
          const list = [];
          for (let d = a; d <= b; d = S.addDays(d, 1)) {
            const dow = S.parseISO(d).getDay();
            if (weekdays && (dow === 0 || dow === 6)) continue;
            if (weekends && dow !== 0 && dow !== 6) continue;
            list.push(d);
          }
          ctx = { type: 'days', dates: list };
          return;
        }
        if (dates.length === 1) {
          if (!S.validISO(dates[0])) { ctx = null; out.warnings.push({ line: ln, msg: dates[0] + ' is not a real date' }); return; }
          ctx = { type: 'days', dates: [dates[0]] };
          return;
        }
        const dm = /\bday\s*(\d+)\b/i.exec(h);
        if (dm) {
          if (!start) { ctx = null; out.warnings.push({ line: ln, msg: '"Day ' + dm[1] + '" needs an @start date above it' }); return; }
          ctx = { type: 'days', dates: [S.addDays(start, parseInt(dm[1], 10) - 1)] };
          return;
        }
        ctx = null;
        out.warnings.push({ line: ln, msg: 'Heading not understood: "' + h + '" (use a date like 2026-11-03)' });
        return;
      }

      // item lines
      let body = line;
      const isBullet = /^(?:[-*•+]|\d+[.)])\s+/.test(body);
      body = body.replace(/^(?:[-*•+]|\d+[.)])\s+/, '');
      let done = false;
      const cb = /^\[( |x|X)\]\s*/.exec(body);
      if (cb) { done = cb[1].toLowerCase() === 'x'; body = body.slice(cb[0].length); }
      if (ctx && ctx.type === 'todos') {
        if (!isBullet && !cb) { out.warnings.push({ line: ln, msg: 'Skipped: to-dos start with "- "' }); return; }
        const tp = body.split('|').map(s => s.trim());
        const due = tp.length > 1 && /^\d{4}-\d{2}-\d{2}$/.test(tp[0]) ? tp.shift() : '';
        if (due && !S.validISO(due)) { out.warnings.push({ line: ln, msg: due + ' is not a real date' }); return; }
        const text = tp.join(' | ');
        if (!text) { out.warnings.push({ line: ln, msg: 'Empty to-do' }); return; }
        out.todos.push({ text, due, done, line: ln });
        return;
      }
      if (!isBullet && body.indexOf('|') < 0) {
        out.warnings.push({ line: ln, msg: 'Skipped: not a task line' });
        return;
      }
      const parts = body.split('|').map(s => s.trim());

      if (!ctx) { out.warnings.push({ line: ln, msg: 'Task has no date heading above it' }); return; }

      if (ctx.type === 'goals') {
        const g = parts.length >= 2
          ? { tabName: parts[0], text: parts.slice(1).join(' | ') }
          : { tabName: '', text: parts[0] };
        if (!g.text) { out.warnings.push({ line: ln, msg: 'Empty goal' }); return; }
        out.goals.push({ period: ctx.period, tabName: g.tabName, text: g.text, done, line: ln });
        return;
      }

      let rest = parts, hours = 0;
      const lead = parts.length >= 3 ? parseTime(parts[0]) : null;
      if (lead) { hours = lead.hours; rest = parts.slice(1); }
      if (rest.length < 2 || (parts.length === 2 && parseTime(parts[0]))) { out.warnings.push({ line: ln, msg: 'Needs: tab | task' }); return; }
      const item = { start: '', end: '', hours, tabName: rest[0], title: rest[1], skill: '', note: '', done, line: ln };
      if (!item.tabName) { out.warnings.push({ line: ln, msg: 'Missing tab name' }); return; }
      if (!item.title) { out.warnings.push({ line: ln, msg: 'Missing task text' }); return; }
      for (const extra of rest.slice(2)) {
        const kv = /^(\w+)\s*:\s*(.*)$/.exec(extra);
        const key = kv ? kv[1].toLowerCase() : '';
        if (key === 'skill') item.skill = kv[2].trim();
        else if (key === 'est' || key === 'estimate' || key === 'hours') {
          const t = parseTime(kv[2]) || (isFinite(parseFloat(kv[2])) ? { hours: parseFloat(kv[2]) } : null);
          if (t) item.hours = t.hours; else out.warnings.push({ line: ln, msg: 'Estimate not understood: "' + kv[2] + '" (use 2h, 90m or 1.5)' });
        }
        else if (key === 'note') item.note = (item.note ? item.note + ' · ' : '') + kv[2].trim();
        else if (extra) item.note = (item.note ? item.note + ' · ' : '') + extra;
      }
      for (const d of ctx.dates) {
        (out.days[d] = out.days[d] || []).push(Object.assign({}, item));
        out.taskCount++;
      }
    });
    return out;
  }

  /* Work out which tabs and skills an import refers to, before anything is written. */
  function resolve(parsed) {
    const newTabs = {};   // lower name -> display name
    const newSkills = {}; // tabKey|skill -> {tabName, skill}
    const tabFor = name => {
      const t = S.findTabByName(name);
      if (t) return { id: t.id, name: t.name, isNew: false };
      newTabs[name.trim().toLowerCase()] = newTabs[name.trim().toLowerCase()] || name.trim();
      return { id: null, name: newTabs[name.trim().toLowerCase()], isNew: true };
    };
    const dates = Object.keys(parsed.days).sort();
    for (const d of dates) {
      for (const it of parsed.days[d]) {
        it.tab = tabFor(it.tabName);
        if (it.skill && (it.tab.isNew || !S.findSkill(it.tab.id, it.skill))) {
          newSkills[it.tab.name.toLowerCase() + '|' + it.skill.toLowerCase()] = { tabName: it.tab.name, skill: it.skill };
        }
      }
    }
    for (const g of parsed.goals) g.tab = g.tabName ? tabFor(g.tabName) : null;
    parsed.dates = dates;
    parsed.newTabs = Object.values(newTabs);
    parsed.newSkills = Object.values(newSkills);
    return parsed;
  }

  /* Count what an import would remove, for the preview. */
  function impact(parsed, mode) {
    const st = S.state;
    if (mode === 'add') return { removeTasks: 0, removeGoals: 0 };
    const tabsByDate = {};
    for (const d of parsed.dates) tabsByDate[d] = new Set(parsed.days[d].map(it => it.tab.id).filter(Boolean));
    const removeTasks = st.plan.filter(p => !p.done && tabsByDate[p.date] && (mode === 'replace-days' || tabsByDate[p.date].has(p.tabId))).length;
    const goalKeys = new Set(parsed.goals.map(g => g.period + '|' + (mode === 'replace-tabs' ? (g.tab && g.tab.id) || '' : '*')));
    const removeGoals = st.goals.filter(g => !g.done && goalKeys.has(g.period + '|' + (mode === 'replace-tabs' ? g.tabId || '' : '*'))).length;
    return { removeTasks, removeGoals };
  }

  /* Write the import into state. Unfinished tasks on the imported days are
   * replaced; finished tasks and logged time are never touched. */
  function apply(parsed, mode) {
    S.snapshot('Import of ' + parsed.taskCount + ' tasks' + (parsed.todos.length ? ' and ' + parsed.todos.length + ' to-dos' : ''));
    S.mutate(st => {
      const tabIds = {};
      const getTab = ref => {
        if (!ref) return null;
        if (ref.id) return ref.id;
        const key = ref.name.toLowerCase();
        if (!tabIds[key]) {
          const t = { id: S.uid(), name: ref.name, color: S.COLORS[st.tabs.length % S.COLORS.length], about: '', weeklyTarget: 0, notes: '' };
          st.tabs.push(t);
          tabIds[key] = t.id;
        }
        return tabIds[key];
      };

      if (mode !== 'add') {
        const tabsByDate = {};
        for (const d of parsed.dates) tabsByDate[d] = new Set(parsed.days[d].map(it => getTab(it.tab)));
        st.plan = st.plan.filter(p => !(!p.done && tabsByDate[p.date] && (mode === 'replace-days' || tabsByDate[p.date].has(p.tabId))));
        const goalKeys = new Set(parsed.goals.map(g => g.period + '|' + (mode === 'replace-tabs' ? getTab(g.tab) || '' : '*')));
        st.goals = st.goals.filter(g => !(!g.done && goalKeys.has(g.period + '|' + (mode === 'replace-tabs' ? g.tabId || '' : '*'))));
      }

      const doneKey = p => p.date + '|' + p.tabId + '|' + p.title.trim().toLowerCase();
      const alreadyDone = new Set(st.plan.filter(p => p.done).map(doneKey));
      for (const d of parsed.dates) {
        for (const it of parsed.days[d]) {
          const tabId = getTab(it.tab);
          // re-importing the same plan shouldn't duplicate tasks you've already finished
          if (alreadyDone.has(doneKey({ date: d, tabId, title: it.title }))) continue;
          if (it.skill) S.ensureSkill(st, tabId, it.skill);
          st.plan.push({
            id: S.uid(), date: d, tabId, title: it.title, start: it.start, end: it.end, hours: it.hours,
            skill: it.skill ? (S.ensureSkill(st, tabId, it.skill).name) : '', done: it.done, actual: it.done ? it.hours : null, note: it.note,
          });
        }
      }
      const openTodos = new Set(st.items.filter(i => !i.tabId && !i.done).map(i => i.text.trim().toLowerCase()));
      for (const td of parsed.todos) {
        if (openTodos.has(td.text.trim().toLowerCase())) continue; // already on the list
        st.items.push({ id: S.uid(), tabId: '', text: td.text, due: td.due, note: '', done: td.done, doneAt: td.done ? new Date().toISOString() : null });
      }
      for (const g of parsed.goals) {
        st.goals.push({ id: S.uid(), period: g.period, tabId: getTab(g.tab), text: g.text, done: g.done });
      }
    });
  }

  function aiPrompt() {
    const st = S.state;
    const tabs = st.tabs.map(t => {
      const sk = S.skillsOf(t.id).map(k => k.name);
      return '- ' + t.name + (sk.length ? ' (skills: ' + sk.join(', ') + ')' : '');
    }).join('\n');
    return [
      'I use a planner app that imports schedules written in a plain-text format. Make the schedule I ask for below and write it in exactly this format, inside a single code block. Put nothing else inside the code block.',
      '',
      'My tabs (use these names exactly; only invent a new tab if something clearly fits none of them):',
      tabs,
      '',
      'FORMAT',
      '# YYYY-MM-DD                      one heading per day, ISO date. A weekday is fine: "# Mon 2026-11-03"',
      '- Tab | Task | skill: Skill name',
      '- Tab | Task | skill: Skill name | est: 1.5h     est: = rough hours it should take (optional: 2h, 90m, 1h30m)',
      '- Tab | Task | note: anything extra',
      '# YYYY-MM-DD to YYYY-MM-DD weekdays   the tasks below repeat on every weekday of the range (drop "weekdays" for every day)',
      '# Goals YYYY-MM                   monthly goals; "# Goals YYYY" for yearly goals; "# Goals someday" for long-term goals',
      '- Tab | Goal text',
      '# To-dos                          personal to-dos that aren\'t study (chores, errands, admin)',
      '- Clean up my room',
      '- YYYY-MM-DD | Pay hostel fee     optional do-by date first',
      '',
      'RULES',
      '- Do NOT give clock times or time slots. A day is just the list of what to get done; I decide when to do it.',
      '- One task per line. Every task line starts with "- ".',
      '- "skill:" is optional but use it whenever a task trains one specific skill, and reuse my existing skill names where they fit.',
      '- Keep task text short and concrete (what exactly to do, e.g. "8 DP problems from CSES" rather than "practice DP").',
      '- Today is ' + S.today() + '.',
      '',
      'EXAMPLE',
      '# Mon 2026-11-09',
      '- Coding | 4 graph problems (BFS/DFS) | skill: Graphs | est: 2h',
      '- QuantFest Prep | Expected value puzzles set 3 | skill: Probability',
      '# Goals 2026-11',
      '- Coding | Finish the graphs sheet',
      '',
      'MY REQUEST:',
      '',
    ].join('\n');
  }

  const EXAMPLE = [
    '@start ' + S.weekStart(S.addDays(S.today(), 7)),
    '',
    '# Day 1',
    '- Coding | 4 graph problems (BFS/DFS) | skill: Graphs | est: 2h',
    '- QuantFest Prep | Expected value puzzles, set 1 | skill: Probability',
    '- Semester Prep | Revise this week\'s lectures | est: 1.5h',
    '',
    '# Day 2',
    '- Coding | Shortest paths: Dijkstra + 2 problems | skill: Graphs',
    '- QuantFest Prep | Mental maths drill | skill: Mental maths | est: 30m',
    '',
    '# Goals ' + S.today().slice(0, 7),
    '- Coding | Finish the graphs problem sheet',
    '- QuantFest Prep | Complete probability chapters 1-3',
  ].join('\n');

  window.GW.parser = { parse, resolve, impact, apply, parseTime, aiPrompt, EXAMPLE };
})();
