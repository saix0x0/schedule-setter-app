/* Schedule Setter — background photos.
 * Photos are from Unsplash (free to use under the Unsplash License) and load
 * straight from Unsplash's image CDN. The choice is stored in
 * state.settings.background: a photo id, 'daily', 'custom' or 'none'.
 */
(function () {
  const S = window.GW.store;
  const CDN = 'https://images.unsplash.com/';
  const PHOTOS = [
    { id: 'golden-sea', name: 'Golden sea', photo: 'photo-1503803548695-c2a7b4a5b875', page: 'sea-under-white-clouds-at-golden-hour--IMlv9Jlb24' },
    { id: 'sunset', name: 'Sunset', photo: 'photo-1495567720989-cebdbdd97913', page: 'sunset-GPPAjJicemU' },
    { id: 'pink-sky', name: 'Pink sky', photo: 'photo-1490735891913-40897cdaafd1', page: 'pink-yellow-and-purple-cloudy-sky-iW1WzbuWMcA' },
    { id: 'shoreline', name: 'Shoreline', photo: 'photo-1474524955719-b9f87c50ce47', page: 'shoreline-during-golden-hour-4V8JxijgZ_c' },
    { id: 'ridge-sunset', name: 'Ridge at sunset', photo: 'photo-1500534623283-312aade485b7', page: 'silhoutte-of-mountains-during-sunset-dQejX2ucPBs' },
    { id: 'golden-peaks', name: 'Golden peaks', photo: 'photo-1490682143684-14369e18dce8', page: 'mountains-and-tree-range-during-golden-hour-8c6eS43iq1o' },
    { id: 'above-clouds', name: 'Above the clouds', photo: 'photo-1506905925346-21bda4d32df4', page: 'aerial-photo-of-foggy-mountains-1527pjeb6jg' },
    { id: 'aurora', name: 'Aurora', photo: 'photo-1531366936337-7c912a4589a7', page: 'northern-lights-over-snow-capped-mountian-LtnPejWDSAY' },
    { id: 'aurora-trees', name: 'Aurora forest', photo: 'photo-1483347756197-71ef80e95f73', page: 'silhouette-of-trees-near-aurora-borealis-at-night-62V7ntlKgL8' },
    { id: 'star-peak', name: 'Peak under stars', photo: 'photo-1519681393784-d120267933ba', page: 'snow-mountain-under-stars-phIFdC6lA4E' },
    { id: 'milky-way', name: 'Milky Way', photo: 'photo-1515705576963-95cad62945b6', page: 'milky-way-on-mountains-9wH624ALFQA' },
    { id: 'moraine', name: 'Moraine Lake', photo: 'photo-1506104489822-562ca25152fe', page: 'moraine-lake-reflecting-rocky-mountain-peaks-gdQnsMbhkUs' },
    { id: 'turquoise-lake', name: 'Turquoise lake', photo: 'photo-1559310589-2673bfe16970', page: 'turquoise-lake-reflecting-snow-capped-mountains-GA09PKfRIQY' },
    { id: 'sunlit-forest', name: 'Sunlit forest', photo: 'photo-1448375240586-882707db888b', page: 'trees-on-forest-with-sun-rays-sp-p7uuT0tw' },
    { id: 'city-night', name: 'City at night', photo: 'photo-1458869612855-bb6009d50368', page: 'aerial-view-of-city-during-night-time-jmJ62_Zq1bo' },
  ];

  function full(p) { return CDN + p.photo + '?auto=format&fit=crop&w=2400&q=80'; }
  function thumb(p) { return CDN + p.photo + '?auto=format&fit=crop&w=360&h=220&q=60'; }
  function pageUrl(p) { return 'https://unsplash.com/photos/' + p.page; }

  /* The photo to show today: a fixed choice, or one per calendar day. */
  function current() {
    const st = S.state.settings;
    const choice = st.background || 'golden-sea';
    if (choice === 'none') return null;
    if (choice === 'custom') return st.bgCustom ? { id: 'custom', name: 'Your photo', url: st.bgCustom, link: '' } : null;
    let p = PHOTOS.find(x => x.id === choice);
    if (choice === 'daily' || !p) {
      const n = Math.floor(S.parseISO(S.today()).getTime() / 86400000);
      p = PHOTOS[((n % PHOTOS.length) + PHOTOS.length) % PHOTOS.length];
    }
    return { id: p.id, name: p.name, url: full(p), link: pageUrl(p) };
  }

  let shown = null;
  /* Paint the background layer once the new photo has loaded. */
  function apply() {
    const layer = document.getElementById('bg');
    const pic = current();
    const dim = Math.max(0, Math.min(80, S.num(S.state.settings.bgDim != null ? S.state.settings.bgDim : 25)));
    document.documentElement.style.setProperty('--bg-dim', dim / 100);
    document.documentElement.classList.toggle('has-photo', !!pic);
    if (!layer) return;
    if (!pic) { layer.style.backgroundImage = ''; shown = null; return; }
    if (shown === pic.url) return;
    shown = pic.url;
    const img = new Image();
    img.onload = () => {
      if (shown !== pic.url) return;
      const scrim = 'rgb(var(--scrim) / var(--bg-dim, 0.25))';
      layer.style.backgroundImage = 'linear-gradient(' + scrim + ', ' + scrim + '), url("' + pic.url.replace(/"/g, '%22') + '")';
    };
    img.onerror = () => { if (shown === pic.url) document.documentElement.classList.remove('has-photo'); };
    img.src = pic.url;
  }

  window.GW.backgrounds = { PHOTOS, thumb, current, apply };
})();
