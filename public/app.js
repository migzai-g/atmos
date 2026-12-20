/* ============================================================ utilidades */

const root = document.documentElement;
const scenesEl = document.getElementById('scenes');
const navEl = document.getElementById('nav');

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'vars') for (const [n, val] of Object.entries(v)) el.style.setProperty(n, String(val));
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

/** Element.append(null) escreve o texto "null"; este helper ignora vazios. */
const put = (el, ...kids) => el.append(...kids.flat().filter((k) => k != null && k !== false));

const proxy = (u) => `/img?u=${encodeURIComponent(u)}`;

function safeUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function link(item, props, ...kids) {
  const href = safeUrl(item.url);
  return href
    ? h('a', { href, target: '_blank', rel: 'noopener noreferrer', ...props }, ...kids)
    : h('a', { tabindex: '0', ...props }, ...kids);
}

function missingArt(item, cls = '') {
  return h('div', { class: `art art--missing ${cls}`.trim(), 'aria-hidden': 'true' }, h('span', { text: (item.title || '?').trim().charAt(0).toUpperCase() }));
}

/** Imagem via proxy do servidor; tenta a versão HD e cai para a normal. */
function art(item, { hd = false, cls = '', alt = '' } = {}) {
  if (!item.image) return missingArt(item, cls);
  let stage = hd && item.imageHD ? 0 : 1;
  const img = h('img', { class: `art ${cls}`.trim(), alt, loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => {
    if (stage === 0) {
      stage = 1;
      img.src = proxy(item.image);
    } else {
      img.replaceWith(missingArt(item, cls));
    }
  });
  img.src = proxy(stage === 0 ? item.imageHD : item.image);
  return img;
}

const fmtClock = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', hour12: false });
const fmtDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtDay = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' });
const fmtDayYear = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });

function relative(iso) {
  const secs = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 90) return 'agora há pouco';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `há ${mins} min`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `há ${hrs} h`;
  const days = Math.round(hrs / 24);
  if (days <= 30) return rtf.format(-days, 'day');
  return fmtDayYear.format(new Date(iso));
}

function dayLabel(dateOnly) {
  const [y, m, d] = dateOnly.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  const diff = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - date) / 86_400_000);
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'ontem';
  return (y === today.getFullYear() ? fmtDay : fmtDayYear).format(date);
}

const fmtMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });
function monthLabel(at) {
  if (!at) return '';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(at) ? new Date(...at.split('-').map((n, i) => (i === 1 ? n - 1 : +n))) : new Date(at);
  return Number.isNaN(d.getTime()) ? '' : fmtMonth.format(d);
}

const isDateOnly = (at) => /^\d{4}-\d{2}-\d{2}$/.test(at);
const when = (item) => (item.at ? (isDateOnly(item.at) ? dayLabel(item.at) : relative(item.at)) : '');
const stars = (r) => '★'.repeat(Math.floor(r)) + (r - Math.floor(r) >= 0.5 ? '½' : '');

/** Texto que se atualiza sozinho ("há 3 min"). */
function whenEl(item, cls = '') {
  if (!item.at || isDateOnly(item.at)) return h('span', { class: cls, text: when(item) });
  return h('span', { class: `rel ${cls}`.trim(), 'data-at': item.at, text: relative(item.at) });
}

function refreshRelative() {
  for (const el of document.querySelectorAll('.rel[data-at]')) el.textContent = relative(el.dataset.at);
}

/* ============================================================ cor: papel, tinta e capa */

/*
 * A página tem três cores: papel (--ground), tinta (--ink) e a cor da capa (--accent).
 * Com uma capa tocando, o matiz do papel vem dela, bem dessaturado; só o bloco atrás da
 * capa e os destaques usam a cor com força. Sem capa, o matiz segue a hora do dia e o clima.
 * Claro ou escuro segue a preferência do sistema.
 */

const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const themeMeta = document.querySelector('meta[name="theme-color"]');
let coverTinted = false;
let palette = null; // { h, s } — matiz 0–360, saturação 0–1
let weatherState = null; // { category, isDay }

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function applyPalette({ h: hue, s }) {
  palette = { h: hue, s };
  const dark = darkMQ.matches;
  const hh = Math.round(hue);
  const sg = Math.round(clamp(6 + s * 22, 6, 26));
  const sa = Math.round(clamp(s * 100, 42, 80));
  const ground = dark ? `hsl(${hh} ${sg}% 9%)` : `hsl(${hh} ${sg}% 88%)`;
  const ink = dark ? `hsl(${hh} 18% 92%)` : `hsl(${hh} 30% 9%)`;
  const accent = dark ? `hsl(${hh} ${sa}% 52%)` : `hsl(${hh} ${sa}% 48%)`;
  root.style.setProperty('--ground', ground);
  root.style.setProperty('--ink', ink);
  root.style.setProperty('--accent', accent);
  themeMeta?.setAttribute('content', ground);
}

function ambientTint() {
  const d = new Date();
  const hr = d.getHours() + d.getMinutes() / 60;
  let hue, s;
  if (hr < 5) [hue, s] = [235, 0.3];
  else if (hr < 8) [hue, s] = [16, 0.55];
  else if (hr < 16) [hue, s] = [205, 0.4];
  else if (hr < 19) [hue, s] = [24, 0.6];
  else if (hr < 21.5) [hue, s] = [285, 0.35];
  else [hue, s] = [238, 0.3];
  const c = weatherState?.category;
  if (c === 'rain' || c === 'storm' || c === 'drizzle' || c === 'fog' || c === 'clouds') s *= 0.55;
  applyPalette({ h: hue, s });
}

darkMQ.addEventListener('change', () => (palette ? applyPalette(palette) : ambientTint()));

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let hh = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hh = (hh * 60 + 360) % 360;
  return [hh, s, l];
}

/** Cor dominante da capa (ponderada por saturação) → define o matiz da página. */
function tintFromImage(img) {
  try {
    const size = 24;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, size, size);
    const d = cx.getImageData(0, 0, size, size).data;
    let r = 0, g = 0, b = 0, w = 0;
    for (let i = 0; i < d.length; i += 4) {
      const max = Math.max(d[i], d[i + 1], d[i + 2]);
      const min = Math.min(d[i], d[i + 1], d[i + 2]);
      const sat = max ? (max - min) / max : 0;
      const lum = (d[i] + d[i + 1] + d[i + 2]) / 765;
      const weight = 0.15 + sat * sat * 3 * (lum > 0.08 && lum < 0.95 ? 1 : 0.2);
      r += d[i] * weight; g += d[i + 1] * weight; b += d[i + 2] * weight; w += weight;
    }
    const [hue, s0] = rgbToHsl(r / w, g / w, b / w);
    applyPalette({ h: hue, s: clamp(s0 * 1.1, 0.3, 0.85) });
    coverTinted = true;
  } catch {
    coverTinted = false; // canvas bloqueado: segue com a cor ambiente
  }
}

/* ============================================================ estrutura das cenas */

const sections = new Map(); // id -> { el, navLink }

const current = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    for (const [id, s] of sections) {
      if (id === e.target.id) s.navLink.setAttribute('aria-current', 'true');
      else s.navLink.removeAttribute('aria-current');
    }
  }
}, { rootMargin: '-40% 0px -55% 0px' });

function ensureScene(id, label, build) {
  if (sections.has(id)) return sections.get(id);
  const el = build();
  el.id = id;
  const navLink = h('a', { href: `#${id}`, text: label });
  scenesEl.append(el);
  navEl.append(navLink);
  current.observe(el);
  const entry = { el, navLink };
  sections.set(id, entry);
  return entry;
}

function setSceneVisible(entry, visible) {
  entry.el.hidden = !visible;
  entry.navLink.hidden = !visible;
}

function noteLines(providers) {
  const out = [];
  for (const p of providers) {
    if (p.status === 'not_configured') out.push(h('p', { class: 'note' }, h('b', { text: p.name }), ' ', p.setup));
    else if (p.status === 'error') out.push(h('p', { class: 'note', role: 'status' }, h('b', { text: p.name }), ` ${p.error?.message || 'Indisponível no momento.'}`));
    else if (p.status === 'empty') out.push(h('p', { class: 'note' }, h('b', { text: p.name }), ' Nada por aqui ainda.'));
    else if (p.stale) out.push(h('p', { class: 'note' }, h('b', { text: p.name }), ' Mostrando dados anteriores; o serviço não respondeu agora.'));
  }
  return out;
}

function folio(left, right) {
  return h('div', { class: 'folio' }, h('h2', { text: left }), right || null);
}

function merge(providers) {
  const live = providers.filter((p) => p.data);
  const byAt = (a, b) => (b.at || '').localeCompare(a.at || '');
  return {
    now: live.map((p) => p.data.now).find(Boolean) || null,
    recent: live.flatMap((p) => p.data.recent || []).sort(byAt),
    top: live.flatMap((p) => p.data.top || []),
    highlights: live.flatMap((p) => p.data.highlights || []),
    topLabel: live.map((p) => p.data.topLabel).find(Boolean) || '',
  };
}

const signatures = {};
function changed(key, value) {
  const sig = JSON.stringify(value);
  if (signatures[key] === sig) return false;
  signatures[key] = sig;
  return true;
}

/* ============================================================ cena 1: agora */

const clockEl = h('div', { class: 'clock', 'aria-hidden': 'true' });
const dateEl = document.getElementById('dateline');
const weatherEl = h('div', { class: 'weather', 'aria-live': 'polite' });
const recordEl = h('div', { class: 'record', 'aria-hidden': 'true' });
const coverEl = h('div', { class: 'cover cover--empty' }, h('div', { class: 'cover__block', 'aria-hidden': 'true' }), recordEl);
const statusEl = h('p', { class: 'status' });
const titleEl = h('h1', { class: 'title' });
const albumEl = h('p', { class: 'album' });
const artistEl = h('p', { class: 'artist artist--empty', text: 'silêncio' });
const stripEl = h('div', { class: 'strip' });
const notesAudio = h('div', { class: 'notes' });
const recentWrap = h('div', { class: 'recent' }, folio('Antes disso'), stripEl);

ensureScene('agora', 'Agora', () =>
  h('section', { class: 'agora', 'aria-label': 'Agora' },
    h('div', { class: 'agora__top' },
      h('div', { class: 'agora__text' },
        h('div', { class: 'agora__now', 'aria-live': 'polite' }, statusEl, titleEl, albumEl, notesAudio),
        h('div', { class: 'agora__margin' }, clockEl, weatherEl)),
      coverEl),
    artistEl,
    recentWrap));

let lastMinute = '';
function tickClock() {
  const now = new Date();
  const [hh, mm] = fmtClock.format(now).split(':');
  if (`${hh}:${mm}` !== lastMinute) {
    lastMinute = `${hh}:${mm}`;
    clockEl.textContent = `${hh}:${mm}`;
    clockEl.setAttribute('title', `${hh}:${mm}`);
    dateEl.textContent = fmtDate.format(now);
    if (!coverTinted) ambientTint();
    refreshRelative();
  }
}

/**
 * Tamanho do nome do artista: o maior que cabe em uma linha; senão, em duas;
 * senão, reduz. Estima a largura pela média de ~0,36em por letra (Archivo condensada).
 */
let artistName = '';
function fitArtist(name) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const avail = vw * 0.92;
  const words = String(name).trim().split(/\s+/);
  const base = (lines) => clamp(Math.min(vw * 0.19, (vh * 0.34) / lines), 72, 304);
  const wraps = (cap) => {
    if (words.some((w) => w.length > cap)) return Infinity;
    let lines = 1, cur = 0;
    for (const w of words) {
      const add = cur ? w.length + 1 : w.length;
      if (cur + add > cap) { lines += 1; cur = w.length; } else cur += add;
    }
    return lines;
  };
  for (const [lines, fit] of [[1, 1], [2, 1], [2, 0.85], [2, 0.7], [2, 0.56], [2, 0.45], [2, 0.36]]) {
    const size = base(lines) * fit;
    if (wraps(Math.floor(avail / (0.36 * size))) <= lines) return { fit, lines };
  }
  return { fit: 0.3, lines: 2 };
}

function setArtist(name) {
  artistName = name;
  const { fit, lines } = fitArtist(name);
  artistEl.style.setProperty('--fit', fit);
  artistEl.style.setProperty('--lines', lines);
}

window.addEventListener('resize', () => { if (artistName) setArtist(artistName); });

function renderNow(m, providers) {
  const track = m.now || m.recent[0] || null;
  const live = Boolean(m.now);

  if (changed('track', track && [track.title, track.subtitle, track.image, live])) {
    const olds = [...recordEl.querySelectorAll('.art')];
    olds.forEach((o) => {
      o.classList.add('art--leave');
      setTimeout(() => o.remove(), 1100);
    });
    coverEl.classList.toggle('cover--empty', !track);
    if (track) {
      const el = art(track, { hd: true, cls: 'art--enter', alt: track.meta ? `Capa de ${track.meta}` : `Capa de ${track.title}` });
      recordEl.append(el);
      coverTinted = false;
      if (el.tagName === 'IMG') el.addEventListener('load', () => tintFromImage(el), { once: true });
      document.title = live ? `♪ ${track.title}, ${track.subtitle} · Atmosphere` : 'Atmosphere';
    } else {
      document.title = 'Atmosphere';
      if (!coverTinted) ambientTint();
    }
  }

  if (changed('nowText', track && [track.title, track.subtitle, track.meta, live, track.at])) {
    statusEl.replaceChildren();
    titleEl.replaceChildren();
    albumEl.replaceChildren();
    if (track) {
      statusEl.className = live ? 'status status--live' : 'status';
      put(statusEl, live ? 'Ouvindo agora' : ['Ouvido por último, ', whenEl(track)]);
      put(titleEl, link(track, {}, track.title));
      albumEl.textContent = track.meta || '';
      artistEl.textContent = track.subtitle;
      artistEl.className = 'artist';
      setArtist(track.subtitle);
    } else {
      statusEl.className = 'status';
      statusEl.textContent = 'Nada tocando por enquanto';
      artistEl.textContent = 'silêncio';
      artistEl.className = 'artist artist--empty';
      artistName = '';
      artistEl.style.removeProperty('--fit');
      artistEl.style.removeProperty('--lines');
    }
  }

  const items = m.recent.filter((t) => t !== track).slice(0, 14);
  if (changed('trail', items.map((t) => [t.title, t.subtitle, t.at, t.image]))) {
    stripEl.replaceChildren(...items.map((t) =>
      link(t, { class: 'rec', 'aria-label': `${t.title}, ${t.subtitle}, ${when(t)}` },
        art(t, { alt: '' }),
        h('span', { class: 'rec__t', text: t.title }),
        h('span', { class: 'rec__a', text: t.subtitle }),
        whenEl(t, 'rec__w'))));
  }
  recentWrap.hidden = items.length === 0;

  notesAudio.replaceChildren(...noteLines(providers));
}

/* ============================================================ cena 2: som */

const topLabelEl = h('p');
const artistsEl = h('ol', { class: 'artists' });
const portraitImg = h('img', { class: 'portrait__img', alt: '', decoding: 'async', hidden: true });
const portraitIni = h('span', { class: 'portrait__ini', 'aria-hidden': 'true' });
const portraitEl = h('figure', { class: 'portrait', 'aria-hidden': 'true' }, portraitImg, portraitIni);
const mosaicEl = h('div', { class: 'mosaic__grid' });
let portraitDefault = null;
let portraitKey = '';

portraitImg.addEventListener('error', () => {
  portraitImg.hidden = true;
  portraitIni.textContent = portraitIni.dataset.initial || '';
});

function showPortrait(a) {
  const artist = a || portraitDefault;
  if (!artist) return;
  const key = `${artist.title}|${artist.image}`;
  if (key === portraitKey) return;
  portraitKey = key;
  portraitIni.dataset.initial = (artist.title || '?').trim().charAt(0).toUpperCase();
  if (artist.image) {
    portraitIni.textContent = '';
    portraitImg.hidden = false;
    portraitImg.classList.remove('wipe');
    void portraitImg.offsetWidth; // reinicia a animação
    portraitImg.classList.add('wipe');
    portraitImg.src = proxy(artist.imageHD || artist.image);
  } else {
    portraitImg.hidden = true;
    portraitIni.textContent = portraitIni.dataset.initial;
  }
}

const soundScene = ensureScene('som', 'Som', () =>
  h('section', { class: 'som', 'aria-label': 'Som' },
    folio('Som', topLabelEl),
    h('div', { class: 'som__body' }, artistsEl, portraitEl),
    h('div', { class: 'mosaic' }, folio('Discos'), mosaicEl)));

function renderSound(m) {
  const has = m.top.length > 0 || m.highlights.length > 0;
  setSceneVisible(soundScene, has);
  if (!has) return;

  if (changed('top', m.top.map((a) => [a.title, a.subtitle, a.image]))) {
    topLabelEl.textContent = m.topLabel;
    portraitDefault = m.top[0] || null;
    portraitKey = '';
    artistsEl.replaceChildren(...m.top.map((a, i) =>
      h('li', {}, link(a, {
        vars: { '--i': i },
        onmouseenter: () => showPortrait(a),
        onfocus: () => showPortrait(a),
        onmouseleave: () => showPortrait(null),
        onblur: () => showPortrait(null),
      }, a.title, a.subtitle ? h('span', { class: 'gn', text: a.subtitle }) : null))));
    portraitEl.hidden = !portraitDefault;
    showPortrait(null);
  }
  if (changed('highlights', m.highlights.map((a) => [a.title, a.subtitle, a.image]))) {
    mosaicEl.replaceChildren(...m.highlights.slice(0, 12).map((a) =>
      link(a, { class: 'mo', 'aria-label': `${a.title}, ${a.subtitle}${a.meta ? `, ${a.meta}` : ''}` },
        art(a, { alt: '' }),
        h('span', { class: 'mo__t', text: a.title }),
        h('span', { class: 'mo__a', text: a.subtitle }))));
    mosaicEl.parentElement.hidden = m.highlights.length === 0;
  }
}

/* ============================================================ cena 3: telas */

const telaEl = h('article', { class: 'tela' });
const monthsEl = h('div', { class: 'months' });
const notesScreen = h('div', { class: 'notes' });

const screenScene = ensureScene('telas', 'Telas', () =>
  h('section', { class: 'telas', 'aria-label': 'Telas' }, folio('Telas'), telaEl, monthsEl, notesScreen));

function renderScreens(providers) {
  const m = merge(providers);
  const items = m.now ? [m.now, ...m.recent] : m.recent;
  const first = items[0];

  if (changed('screens', items.slice(0, 16).map((i) => [i.title, i.at, i.rating, i.image]))) {
    telaEl.replaceChildren();
    monthsEl.replaceChildren();
    if (first) {
      const facts = [
        first.subtitle,
        first.rating ? stars(first.rating) : '',
        first.liked ? '♥ curtido' : '',
        first.rewatch ? '↺ revisto' : '',
        when(first),
      ].filter(Boolean);
      put(telaEl,
        link(first, { class: 'tela__poster' }, art(first, { alt: `Pôster de ${first.title}` })),
        h('div', {},
          h('h2', { class: 'tela__title' }, link(first, {}, first.title)),
          facts.length ? h('p', { class: 'tela__facts' }, facts.map((f) => h('span', { text: f }))) : null,
          first.meta ? h('p', { class: 'tela__excerpt', text: first.meta }) : null));

      const groups = [];
      for (const it of items.slice(1, 16)) {
        const label = monthLabel(it.at);
        const last = groups[groups.length - 1];
        if (last && last.label === label) last.items.push(it);
        else groups.push({ label, items: [it] });
      }
      monthsEl.append(...groups.map((g) =>
        h('section', { class: 'month' },
          g.label ? h('h3', { text: g.label }) : null,
          h('div', { class: 'posters' }, g.items.map((it) => {
            const cap = [it.title, it.subtitle && `(${it.subtitle})`, it.rating ? stars(it.rating) : '', when(it)].filter(Boolean).join(' ');
            return link(it, { class: 'poster', 'aria-label': cap },
              art(it, { alt: '' }),
              h('span', { class: 'poster__t', text: it.title }),
              it.rating ? h('span', { class: 'poster__r', text: stars(it.rating) }) : null);
          })))));
    }
  }
  telaEl.hidden = !first;
  monthsEl.hidden = !first || monthsEl.childElementCount === 0;
  notesScreen.replaceChildren(...noteLines(providers));
  setSceneVisible(screenScene, Boolean(first) || providers.some((p) => p.status !== 'ok'));
}

/* ============================================================ clima */

let geo = null;
try { geo = JSON.parse(localStorage.getItem('atmosphere.geo') || 'null'); } catch { /* sem storage */ }
let geoDenied = false;

function askLocation() {
  if (!navigator.geolocation) { geoDenied = true; weatherEl.textContent = 'Seu navegador não oferece localização.'; return; }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geo = { lat: +pos.coords.latitude.toFixed(2), lon: +pos.coords.longitude.toFixed(2) };
      try { localStorage.setItem('atmosphere.geo', JSON.stringify(geo)); } catch { /* ok */ }
      pullWeather();
    },
    () => { geoDenied = true; renderWeather({ status: 'denied' }); },
    { maximumAge: 3_600_000, timeout: 15_000 },
  );
}

function renderWeather(res) {
  weatherEl.replaceChildren();
  if (res.status === 'ok') {
    const w = res.data;
    weatherState = { category: w.category, isDay: w.isDay };
    if (!coverTinted) ambientTint();
    const rows = [
      ['máxima', `${w.high}°`], ['mínima', `${w.low}°`],
      ['sensação', `${w.feelsLike}°`], ['vento', `${w.wind} km/h`],
      w.sunrise && w.sunset ? ['nascer do sol', w.sunrise.slice(11, 16)] : null,
      w.sunrise && w.sunset ? ['pôr do sol', w.sunset.slice(11, 16)] : null,
    ].filter(Boolean);
    weatherEl.append(
      h('p', { class: 'wx__head' }, h('span', { class: 'wx__temp', text: `${w.temperature}°` }), h('span', { class: 'wx__label', text: w.label })),
      w.place ? h('p', { class: 'wx__place', text: w.place }) : null,
      h('dl', { class: 'wx__list' }, rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])));
  } else if (res.status === 'not_configured' || res.status === 'denied') {
    weatherEl.append(
      res.status === 'denied'
        ? h('p', { class: 'note', text: 'Sem localização, não consigo ver o clima. Defina LOCATION_NAME no .env ou permita a localização no navegador.' })
        : h('button', { class: 'linkish', type: 'button', onclick: askLocation, text: 'Permitir localização para ver o clima' }));
  } else {
    weatherEl.append(h('p', { class: 'note' }, h('b', { text: 'Clima' }), ` ${res.error?.message || 'Indisponível no momento.'}`));
  }
}

async function pullWeather() {
  try {
    const q = geo ? `?lat=${encodeURIComponent(geo.lat)}&lon=${encodeURIComponent(geo.lon)}` : '';
    const res = await (await fetch(`/api/weather${q}`, { cache: 'no-store' })).json();
    if (res.status === 'not_configured' && geoDenied) return renderWeather({ status: 'denied' });
    renderWeather(res);
  } catch {
    renderWeather({ status: 'error', error: { message: 'Sem conexão com o servidor.' } });
  }
}

/* ============================================================ ciclo de atualização */

const updatedEl = document.getElementById('updated');
const sourcesEl = document.getElementById('sources');
const offlineEl = document.getElementById('offline');
let firstLoad = true;

function render(payload) {
  const by = (kind) => payload.providers.filter((p) => p.kind === kind);
  const audio = by('audio');
  const m = merge(audio);
  renderNow(m, audio);
  renderSound(m);
  const screens = by('screen');
  if (screens.length) renderScreens(screens);
  updatedEl.textContent = `Atualizado às ${fmtClock.format(new Date(payload.generatedAt))}`;
  const connected = payload.providers.filter((p) => p.status === 'ok' || p.status === 'empty' || p.stale).map((p) => p.name);
  sourcesEl.textContent = [...connected, 'Open-Meteo'].join(', ');
}

async function pull() {
  try {
    const res = await fetch('/api/atmosphere', { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    render(await res.json());
    offlineEl.hidden = true;
  } catch {
    offlineEl.hidden = false;
  } finally {
    if (firstLoad) {
      firstLoad = false;
      document.body.dataset.state = 'ready';
    }
    schedule();
  }
}

let timer = 0;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(pull, document.hidden ? 60_000 : 20_000);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { clearTimeout(timer); pull(); refreshRelative(); }
});

function announceAuth() {
  const q = new URLSearchParams(location.search);
  const ok = q.get('connected');
  const bad = q.get('auth_error');
  if (!ok && !bad) return;
  const name = { spotify: 'Spotify' }[ok || bad] || 'o serviço';
  const text = ok ? `${name} conectado. Sua atividade já aparece aqui.` : `Não foi possível concluir a conexão com ${name}. Tente de novo.`;
  const toast = h('p', { class: 'note note--toast', role: 'status', text });
  document.body.append(toast);
  setTimeout(() => toast.remove(), 9000);
  history.replaceState(null, '', location.pathname);
}

tickClock();
setInterval(tickClock, 1000);
ambientTint();
announceAuth();
pullWeather();
setInterval(pullWeather, 15 * 60_000);
pull();
