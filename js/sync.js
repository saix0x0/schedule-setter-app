/* Schedule Setter — GitHub sync.
 * Keeps one JSON file in a GitHub repo in step with this browser's data,
 * through the GitHub contents API. Every push is a commit, so the repo's
 * history doubles as a full version history of your plan.
 *
 * It's set up for one person: by default the file goes to the private
 * saix0x0/schedule-setter-data repo, kept apart from the code so a token that
 * can write your data can't change the app. The Mac app
 * signs in with the GitHub CLI's login on that Mac (`gh auth token`), so it
 * needs no setup; a browser needs a token pasted once in Settings.
 * The token is never written into the synced file.
 */
(function () {
  const S = window.GW.store;
  const LS_SYNC = 'groundwork.sync.v1';
  const API = 'https://api.github.com';

  let status = 'off';      // off | idle | syncing | error | conflict
  let message = '';
  let remoteOnConflict = null;
  let timer = null;
  let busy = false;
  const listeners = [];
  const DEFAULTS = { owner: 'saix0x0', repo: 'schedule-setter-data', branch: 'main', path: 'planner.json', token: '', auto: true };
  const macToken = (window.desktop && window.desktop.githubToken) || '';

  /* Saved settings over the defaults; an empty saved field means "use the default". */
  function config() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS_SYNC) || '{}') || {}; } catch (e) { /* ignore */ }
    const c = Object.assign({}, DEFAULTS);
    for (const k of Object.keys(saved)) if (saved[k] !== '' && saved[k] != null) c[k] = saved[k];
    return c;
  }
  function token() { return config().token || macToken; }
  function usingMacLogin() { return !config().token && !!macToken; }
  function setConfig(c) {
    try { localStorage.setItem(LS_SYNC, JSON.stringify(c)); } catch (e) { /* ignore */ }
    S.saveMeta({ lastSha: null, syncTarget: null }); // a new target starts fresh
    setStatus(configured() && config().auto ? 'idle' : 'off', '');
  }
  function target() { const c = config(); return [c.owner, c.repo, c.branch, c.path].join('/'); }
  function hasContent(st) { return !!st && ['plan', 'logs', 'goals', 'items', 'notebook', 'expenses', 'skills'].some(k => Array.isArray(st[k]) && st[k].length > 0); }
  function newTarget() { return S.meta.syncTarget !== target(); }
  function configured() { const c = config(); return !!(c.owner && c.repo && c.path && token()); }

  function setStatus(s, msg) { status = s; message = msg || ''; listeners.forEach(fn => fn()); }
  function on(fn) { listeners.push(fn); }

  function url(c) {
    return API + '/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo) + '/contents/' +
      c.path.split('/').map(encodeURIComponent).join('/');
  }
  function headers(c) {
    return { 'Authorization': 'Bearer ' + token(), 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  }

  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function explain(res, body) {
    if (res.status === 401) return 'GitHub rejected the token. Check that it is correct and not expired.';
    if (res.status === 403) return 'The token is not allowed to write to this repo. Give it "Contents: Read and write" access.';
    if (res.status === 404) return 'Repo or branch not found. Check owner, repo and branch, and that the token can access the repo.';
    return 'GitHub error ' + res.status + (body && body.message ? ': ' + body.message : '');
  }

  /* Returns {sha, data} or null when the file doesn't exist yet. */
  async function fetchRemote() {
    const c = config();
    const res = await fetch(url(c) + '?ref=' + encodeURIComponent(c.branch) + '&t=' + Date.now(), { headers: headers(c), cache: 'no-store' });
    if (res.status === 404) {
      // Distinguish "file missing" from "repo missing".
      const repo = await fetch(API + '/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo), { headers: headers(c) });
      if (repo.ok) return null;
      throw new Error(explain(repo, await repo.json().catch(() => null)));
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(explain(res, body));
    let text = body.content ? b64decode(body.content) : '';
    if (!text && body.download_url) {
      const raw = await fetch(url(c) + '?ref=' + encodeURIComponent(c.branch), { headers: Object.assign(headers(c), { Accept: 'application/vnd.github.raw' }) });
      text = await raw.text();
    }
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('The file on GitHub is not valid JSON. Fix or delete it, then sync again.'); }
    return { sha: body.sha, data };
  }

  /* A sync branch other than the default starts as a copy of it, made on the first sync. */
  async function ensureBranch() {
    const c = config(), base = API + '/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo);
    const has = await fetch(base + '/branches/' + encodeURIComponent(c.branch), { headers: headers(c) });
    if (has.ok) return;
    const repo = await fetch(base, { headers: headers(c) });
    if (!repo.ok) throw new Error(explain(repo, await repo.json().catch(() => null)));
    const def = (await repo.json()).default_branch;
    const head = await fetch(base + '/git/ref/heads/' + encodeURIComponent(def), { headers: headers(c) });
    if (!head.ok) throw new Error(explain(head, await head.json().catch(() => null)));
    const made = await fetch(base + '/git/refs', { method: 'POST', headers: Object.assign(headers(c), { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ ref: 'refs/heads/' + c.branch, sha: (await head.json()).object.sha }) });
    if (!made.ok && made.status !== 422) throw new Error(explain(made, await made.json().catch(() => null)));
  }

  async function putRemote(sha) {
    const c = config();
    if (!sha) await ensureBranch();
    const st = S.state;
    const payload = {
      message: 'Update plan · ' + new Date().toLocaleString(),
      content: b64encode(JSON.stringify(Object.assign({}, st), null, 2) + '\n'),
      branch: c.branch,
    };
    if (sha) payload.sha = sha;
    const res = await fetch(url(c), { method: 'PUT', headers: Object.assign(headers(c), { 'Content-Type': 'application/json' }), body: JSON.stringify(payload) });
    const body = await res.json().catch(() => null);
    if (res.status === 409 || res.status === 422) return { conflict: true };
    if (!res.ok) throw new Error(explain(res, body));
    return { sha: body.content.sha };
  }

  function same(a, b) {
    // Compare as the app sees them: filled-in defaults, key order ignored, save time ignored,
    // so a file written by an older version of the app still counts as the same data.
    const sorted = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((r, x) => { r[x] = v[x]; return r; }, {}) : v);
    const strip = o => { const c = S.normalize(JSON.parse(JSON.stringify(o))); delete c.updatedAt; return JSON.stringify(c, sorted); };
    return strip(a) === strip(b);
  }

  /* Push local changes. Refuses to overwrite a newer GitHub copy. */
  async function push(opts) {
    if (!configured() || busy) return;
    if (status === 'conflict' && !(opts && opts.force)) return;
    if (newTarget() && !(opts && opts.force)) return check();  // first contact with this repo: compare before writing
    busy = true;
    setStatus('syncing', 'Saving to GitHub…');
    try {
      const startedAt = S.state.updatedAt;
      let sha = opts && opts.force ? (remoteOnConflict && remoteOnConflict.sha) : S.meta.lastSha;
      if (opts && opts.force && !remoteOnConflict) { const r = await fetchRemote(); sha = r && r.sha; }
      const r = await putRemote(sha);
      if (r.conflict) {
        const remote = await fetchRemote();
        if (remote && same(remote.data, S.state)) {
          S.saveMeta({ lastSha: remote.sha, dirty: false, lastSyncAt: new Date().toISOString() });
          setStatus('idle', 'Saved');
        } else {
          remoteOnConflict = remote;
          setStatus('conflict', 'GitHub has changes made on another device.');
        }
      } else {
        remoteOnConflict = null;
        // If more edits landed while pushing, stay dirty so they go up next.
        S.saveMeta({ lastSha: r.sha, dirty: S.state.updatedAt !== startedAt, lastSyncAt: new Date().toISOString() });
        setStatus('idle', 'Saved');
        if (S.meta.dirty) schedule();
      }
    } catch (e) {
      setStatus('error', e.message || String(e));
    } finally {
      busy = false;
    }
  }

  /* Bring in GitHub's copy if it changed and this device has no unsaved edits. */
  async function check() {
    if (!configured() || busy) return;
    busy = true;
    setStatus('syncing', 'Checking GitHub…');
    let pushAfter = false;
    try {
      const remote = await fetchRemote();
      if (!remote) {
        pushAfter = true; // first sync: create the file
        S.saveMeta({ lastSha: null, syncTarget: target() });
      } else if (newTarget()) {
        // First sync with this repo (new device, or the sync target changed). Nothing is
        // overwritten blindly: an empty side takes the other's copy, and when both have
        // different content you're asked which to keep (the other stays recoverable).
        S.saveMeta({ syncTarget: target() });
        if (same(remote.data, S.state)) {
          S.saveMeta({ lastSha: remote.sha, dirty: false, lastSyncAt: new Date().toISOString() });
          setStatus('idle', 'Up to date');
        } else if (!hasContent(S.state)) {
          S.saveMeta({ lastSha: remote.sha, lastSyncAt: new Date().toISOString() });
          S.replaceState(remote.data, { clean: true });
          setStatus('idle', 'Loaded from GitHub');
        } else if (!hasContent(remote.data)) {
          S.saveMeta({ lastSha: remote.sha, dirty: true });
          pushAfter = true;
        } else {
          remoteOnConflict = remote;
          setStatus('conflict', 'GitHub and this device have different data.');
        }
      } else if (remote.sha === S.meta.lastSha) {
        pushAfter = S.meta.dirty;
        setStatus('idle', 'Up to date');
      } else if (!S.meta.dirty || same(remote.data, S.state)) {
        S.saveMeta({ lastSha: remote.sha, lastSyncAt: new Date().toISOString() });
        S.replaceState(remote.data, { clean: true });
        setStatus('idle', 'Loaded from GitHub');
      } else {
        remoteOnConflict = remote;
        setStatus('conflict', 'GitHub has changes made on another device.');
      }
    } catch (e) {
      setStatus('error', e.message || String(e));
    } finally {
      busy = false;
    }
    if (pushAfter) await push();
  }

  /* Resolve a conflict: take GitHub's copy, or overwrite it with this device's. */
  async function useRemote() {
    if (!remoteOnConflict) return;
    S.snapshot('This device before loading the GitHub copy');
    S.saveMeta({ lastSha: remoteOnConflict.sha, lastSyncAt: new Date().toISOString() });
    S.replaceState(remoteOnConflict.data, { clean: true });
    remoteOnConflict = null;
    setStatus('idle', 'Loaded from GitHub');
  }
  async function keepLocal() { await push({ force: true }); }

  function schedule() {
    if (!configured() || !config().auto) return;
    clearTimeout(timer);
    timer = setTimeout(push, 8000);
  }

  function init() {
    setStatus(configured() && config().auto ? 'idle' : 'off', '');
    S.on(kind => { if (kind === 'local') schedule(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && config().auto) check();
      if (document.visibilityState === 'hidden' && S.meta.dirty && config().auto) push();
    });
    if (configured() && config().auto) check();
    // pick up changes made on another device while this one stays open
    setInterval(() => { if (document.visibilityState === 'visible' && configured() && config().auto && status !== 'conflict') check(); }, 5 * 60 * 1000);
  }

  window.GW.sync = {
    init, config, setConfig, configured, usingMacLogin, DEFAULTS, push, check, useRemote, keepLocal, on,
    get status() { return status; },
    get message() { return message; },
  };
})();
