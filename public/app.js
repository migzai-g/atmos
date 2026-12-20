/* ============================================================================
   Atmosphere: uma tela viva.
   O servidor entrega a atividade (/api/atmosphere) e o clima (/api/weather).
   Aqui decidimos quem tem o foco e deixamos o resto reagir:
     - música tocando > filme visto hoje/ontem > a própria hora;
     - a cor do céu nasce da capa/pôster em foco (ou da hora, sem eles);
     - o canvas desenha o céu: luzes à deriva, sol/lua seguindo a hora,
       chuva, neve, estrelas e raios conforme o clima.
   ========================================================================== */

import { createSky, createBackdrop, skyModel, themeFor, hslToRgb, rgbToHsl, isSouth } from './sky.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const body = document.body;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

const proxy = (u) => `/img?u=${encodeURIComponent(u)}`;

function safeUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function setLink(el, item) {
  const href = item && safeUrl(item.url);
  if (href) {
    el.setAttribute('href', href);
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noopener noreferrer');
  } else {
    el.removeAttribute('href');
    el.removeAttribute('target');
    el.removeAttribute('rel');
  }
}

/* ============================================================ datas */

const fmtClock = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', hour12: false });
const fmtDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtDay = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' });
const fmtDayYear = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
const isDateOnly = (at) => /^\d{4}-\d{2}-\d{2}$/.test(at || '');

function daysSince(dateOnly) {
  if (!isDateOnly(dateOnly)) return Infinity;
  const [y, m, d] = dateOnly.split('-').map(Number);
  const t = new Date();
  return Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(y, m - 1, d)) / 86_400_000);
}

function dayLabel(dateOnly) {
  const diff = daysSince(dateOnly);
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'ontem';
  const [y, m, d] = dateOnly.split('-').map(Number);
  return (y === new Date().getFullYear() ? fmtDay : fmtDayYear).format(new Date(y, m - 1, d));
}

function relative(iso) {
  const secs = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 90) return 'agora há pouco';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `há ${mins} min`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `há ${hrs} h`;
  const days = Math.round(hrs / 24);
  return days <= 30 ? rtf.format(-days, 'day') : fmtDayYear.format(new Date(iso));
}

const when = (it) => (it.at ? (isDateOnly(it.at) ? dayLabel(it.at) : relative(it.at)) : '');
const stars = (r) => '★'.repeat(Math.floor(r)) + (r - Math.floor(r) >= 0.5 ? '½' : '');

/* ============================================================ cor */

/** Duas cores dominantes de uma imagem (matiz e saturação), pesadas pela saturação. */
function extractPalette(img) {
  try {
    const size = 28;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, size, size);
    const d = cx.getImageData(0, 0, size, size).data;
    const bins = Array.from({ length: 12 }, () => ({ w: 0, x: 0, y: 0, s: 0 }));
    let total = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [hue, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
      if (s < 0.14 || l < 0.1 || l > 0.92) continue;
      const w = s * s * (1 - Math.abs(l - 0.5));
      const b = bins[Math.floor(hue / 30) % 12];
      const rad = (hue * Math.PI) / 180;
      b.w += w; b.x += Math.cos(rad) * w; b.y += Math.sin(rad) * w; b.s += s * w;
      total += w;
    }
    if (total < 0.8) return { h1: 220, s1: 0.08, h2: 220, s2: 0.06 }; // capa quase cinza
    const order = bins.map((b, i) => [b, i]).sort((a, b) => b[0].w - a[0].w);
    const toHue = (b) => ((Math.atan2(b.y, b.x) * 180) / Math.PI + 360) % 360;
    const [b1, i1] = order[0];
    const second = order.find(([b, i]) => b.w > b1.w * 0.15 && Math.min((i - i1 + 12) % 12, (i1 - i + 12) % 12) >= 2);
    const h1 = toHue(b1), s1 = b1.s / b1.w;
    return second
      ? { h1, s1, h2: toHue(second[0]), s2: second[0].s / second[0].w }
      : { h1, s1, h2: h1 + 35, s2: s1 * 0.8 };
  } catch {
    return null; // canvas bloqueado: segue com a cor da hora
  }
}

const palettes = { music: null, film: null };
let weatherState = null; // { category, isDay }

function phaseOf(date = new Date()) {
  const hr = date.getHours() + date.getMinutes() / 60;
  if (hr >= 22 || hr < 5) return 'night';
  if (hr < 8) return 'dawn';
  if (hr < 17) return 'day';
  if (hr < 20) return 'dusk';
  return 'evening';
}

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const backdrops = { music: null, film: null }; // capas desfocadas (sky.js)
let focus = 'time';
let mx = 0.5;
let lastThemeKey = '';
let tone = 'dark';
let theme = null;
let sky = null;
const south = isSouth();

function retheme() {
  const now = new Date();
  const phase = phaseOf(now);
  const pal = (focus === 'music' || focus === 'film') ? palettes[focus] : null;
  if (pal) mx = clamp(pal.h1 / 360, 0, 1);
  theme = themeFor({ focus, pal, weather: weatherState, date: now, tone });
  tone = theme.tone;
  const css = (c) => `rgb(${c.map(Math.round).join(' ')})`;
  const key = [css(theme.ground), css(theme.ink), css(theme.accent), focus, phase, theme.light, mx.toFixed(2)].join('|');
  if (key === lastThemeKey) return;
  lastThemeKey = key;
  root.style.setProperty('--ground', css(theme.ground));
  root.style.setProperty('--ink', css(theme.ink));
  root.style.setProperty('--accent', css(theme.accent));
  root.style.setProperty('--mx', mx.toFixed(3));
  body.dataset.focus = focus;
  body.dataset.phase = phase;
  body.dataset.tone = theme.light ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', css(theme.ground));
  if (reduceMotion) sky?.drawOnce();
}

/* O fundo (sky.js): capa/pôster desfocado com música ou filme; céu de verdade só com a hora. */
function startSky() {
  sky = createSky($('sky'), () => ({ focus, now: new Date(), weather: weatherState, backdrops, theme, south }), { reduceMotion });
  sky.start();
}

/* ============================================================ hora e clima */

const clockEl = $('clock');
let lastMinute = '';
function tickClock() {
  const [hh, mm] = fmtClock.format(new Date()).split(':');
  const text = `${hh}:${mm}`;
  if (text === lastMinute) return;
  lastMinute = text;
  clockEl.textContent = text;
  clockEl.dateTime = text;
  const now = new Date();
  const hr = now.getHours();
  $('greet').textContent = hr < 5 ? 'boa madrugada' : hr < 12 ? 'bom dia' : hr < 18 ? 'boa tarde' : 'boa noite';
  $('datetext').textContent = fmtDate.format(now);
  retheme();
  for (const el of document.querySelectorAll('[data-at]')) el.textContent = relative(el.dataset.at);
}

const weatherEl = $('weather');
let geo = null;
try { geo = JSON.parse(localStorage.getItem('atmosphere.geo') || 'null'); } catch { /* sem storage */ }
let geoDenied = false;

function askLocation() {
  if (!navigator.geolocation) { geoDenied = true; renderWeather({ status: 'denied' }); return; }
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

/** Ícones de traço fino (32×32). Só atributos de apresentação e classes: o CSP não aceita estilo inline. */
const RAYS = (cx, cy, r1, r2, angles) => angles.map((a) => {
  const rad = (a * Math.PI) / 180;
  const f = (n) => n.toFixed(1);
  return `<line x1="${f(cx + Math.cos(rad) * r1)}" y1="${f(cy + Math.sin(rad) * r1)}" x2="${f(cx + Math.cos(rad) * r2)}" y2="${f(cy + Math.sin(rad) * r2)}"/>`;
}).join('');
const CLOUD = '<path d="M10 24h12a5 5 0 0 0 .6-9.96A7 7 0 0 0 9.2 13.6 5.2 5.2 0 0 0 10 24z"/>';
const lift = (inner) => `<g transform="translate(0 -3)"><g class="cloud">${CLOUD}</g></g>${inner}`;

function weatherIcon(category, isDay) {
  let inner;
  switch (category) {
    case 'clear':
      inner = isDay
        ? `<g class="spin"><circle cx="16" cy="16" r="5"/>${RAYS(16, 16, 8.5, 11.5, [0, 45, 90, 135, 180, 225, 270, 315])}</g>`
        : '<path d="M23.5 19.2A9 9 0 0 1 12.8 8.5a9 9 0 1 0 10.7 10.7z"/><path d="M24 7v3M22.5 8.5h3" />';
      break;
    case 'clouds':
      inner = isDay
        ? `<g class="spin-p"><circle cx="10" cy="10" r="3.4"/>${RAYS(10, 10, 5.8, 7.8, [180, 225, 270, 315, 135])}</g><g transform="translate(3 3)"><g class="cloud">${CLOUD}</g></g>`
        : `<g class="cloud">${CLOUD}</g>`;
      break;
    case 'rain':
      inner = lift('<path class="drop" d="M11 24.5l-1.2 3"/><path class="drop d2" d="M16 24.5l-1.2 3"/><path class="drop d3" d="M21 24.5l-1.2 3"/>');
      break;
    case 'drizzle':
      inner = lift('<path class="drop" d="M12.5 25l-.8 2"/><path class="drop d2" d="M19.5 25l-.8 2"/>');
      break;
    case 'storm':
      inner = lift('<path class="bolt" d="M17 20.5l-3 4.5h3.2l-1.4 4 4.4-5.5h-3.2l1.2-3z"/>');
      break;
    case 'snow':
      inner = lift('<circle class="flake" cx="11" cy="26" r=".9" fill="currentColor"/><circle class="flake d2" cx="16" cy="27" r=".9" fill="currentColor"/><circle class="flake d3" cx="21" cy="26" r=".9" fill="currentColor"/>');
      break;
    case 'fog':
      inner = '<path class="mist" d="M7 12h18"/><path class="mist d2" d="M5 17h20"/><path class="mist" d="M9 22h18"/>';
      break;
    default:
      inner = `<g class="cloud">${CLOUD}</g>`;
  }
  const wrap = h('span', { class: 'wx__icon' });
  wrap.innerHTML = `<svg viewBox="0 0 32 32" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  return wrap;
}

function renderWeather(res) {
  weatherEl.replaceChildren();
  weatherEl.removeAttribute('title');
  if (res.status === 'ok') {
    const w = res.data;
    const dec = (iso) => (iso ? Number(iso.slice(11, 13)) + Number(iso.slice(14, 16)) / 60 : null);
    weatherState = { category: w.category, isDay: w.isDay, sunrise: dec(w.sunrise), sunset: dec(w.sunset) };
    const hm = (iso) => (iso ? iso.slice(11, 16) : '');
    const sun = w.sunrise && w.sunset ? `nascer ${hm(w.sunrise)} · pôr do sol ${hm(w.sunset)}` : '';
    weatherEl.append(
      weatherIcon(w.category, w.isDay),
      h('span', { class: 'wx__text' },
        h('span', { class: 'wx__main' }, h('b', { text: `${w.temperature}°` }), w.label.toLowerCase(), w.place ? h('span', { class: 'wx__place', text: w.place }) : null),
        h('span', { class: 'wx__more', text: `máx ${w.high}° · mín ${w.low}° · sensação ${w.feelsLike}° · vento ${w.wind} km/h` }),
        sun || w.place ? h('span', { class: 'wx__more', text: [sun, w.place].filter(Boolean).join(' · ') }) : null));
  } else if (res.status === 'not_configured') {
    weatherEl.append(h('button', { class: 'linkish', type: 'button', onclick: askLocation, text: 'ver o clima daqui' }));
  } else if (res.status === 'denied') {
    weatherEl.append(h('span', { class: 'wx__main', text: 'defina LOCATION_NAME no .env para ver o clima' }));
  }
  retheme();
}

async function pullWeather() {
  try {
    const q = geo ? `?lat=${encodeURIComponent(geo.lat)}&lon=${encodeURIComponent(geo.lon)}` : '';
    const res = await (await fetch(`/api/weather${q}`, { cache: 'no-store' })).json();
    if (res.status === 'not_configured' && geoDenied) return renderWeather({ status: 'denied' });
    renderWeather(res);
  } catch { /* mantém o último clima */ }
}

/* ============================================================ música e filme */

const trackEl = $('track'), filmEl = $('film');
const sigs = {};
const changed = (key, value) => {
  const s = JSON.stringify(value);
  if (sigs[key] === s) return false;
  sigs[key] = s;
  return true;
};

function setImage(box, item, key) {
  const old = [...box.children];
  const initial = () => h('span', { class: 'initial', text: (item.title || '?').trim().charAt(0).toUpperCase() });
  if (!item.image) { box.replaceChildren(initial()); palettes[key] = null; backdrops[key] = null; retheme(); return; }
  const img = h('img', { alt: '', decoding: 'async' });
  img.addEventListener('load', () => {
    palettes[key] = extractPalette(img);
    backdrops[key] = createBackdrop(img);
    retheme();
    setTimeout(() => old.forEach((o) => o.remove()), 1300);
  }, { once: true });
  img.addEventListener('error', () => {
    img.remove();
    box.replaceChildren(initial());
    palettes[key] = null;
    backdrops[key] = null;
    retheme();
  }, { once: true });
  img.src = proxy(item.image);
  box.append(img);
}

function whenText(el, item) {
  if (item.at && !isDateOnly(item.at)) el.dataset.at = item.at; else delete el.dataset.at;
}

function merge(providers) {
  const live = providers.filter((p) => p.data);
  const byAt = (a, b) => (b.at || '').localeCompare(a.at || '');
  return {
    now: live.map((p) => p.data.now).find(Boolean) || null,
    recent: live.flatMap((p) => p.data.recent || []).sort(byAt),
  };
}

function renderTrack(track, live) {
  trackEl.hidden = !track;
  if (!track) { palettes.music = null; backdrops.music = null; return; }
  if (changed('trackImg', [track.image, track.title])) setImage($('cover'), track, 'music');
  if (changed('trackText', [track.title, track.subtitle, track.meta, track.url, live])) {
    setLink(trackEl, track);
    $('trackTitle').textContent = track.title;
    $('trackArtist').textContent = track.subtitle || '';
    $('trackAlbum').textContent = track.meta || '';
    const st = $('trackStatus');
    st.className = live ? 'status live' : 'status';
    st.textContent = live ? 'ouvindo agora' : '';
    trackEl.setAttribute('aria-label', `${track.title}, ${track.subtitle || ''}`);
  }
}

function renderFilm(film) {
  filmEl.hidden = !film;
  if (!film) { palettes.film = null; backdrops.film = null; return; }
  if (changed('filmImg', [film.image, film.title])) setImage($('poster'), film, 'film');
  if (changed('filmText', [film.title, film.subtitle, film.meta, film.rating, film.liked, film.rewatch, film.at, film.url])) {
    setLink(filmEl, film);
    $('filmTitle').textContent = film.title;
    $('filmFacts').textContent = [film.subtitle, film.rating ? stars(film.rating) : '', film.liked ? '♥' : '', film.rewatch ? '↺' : ''].filter(Boolean).join(' · ');
    $('filmReview').textContent = film.meta || '';
    $('filmStatus').textContent = film.at ? `visto ${dayLabel(film.at)}` : '';
    filmEl.setAttribute('aria-label', `${film.title}${film.subtitle ? `, ${film.subtitle}` : ''}`);
  }
}

const notesEl = $('notes');
function notes(providers) {
  const out = [];
  for (const p of providers) {
    if (p.status === 'not_configured') out.push([p.name, p.setup]);
    else if (p.status === 'error') out.push([p.name, p.error?.message || 'Indisponível no momento.']);
    else if (p.stale) out.push([p.name, 'mostrando dados anteriores.']);
  }
  const sig = JSON.stringify(out);
  if (notesEl.dataset.sig === sig) return;
  notesEl.dataset.sig = sig;
  notesEl.replaceChildren(...out.map(([name, msg]) => h('span', {}, h('b', { text: name }), ` ${msg}`)));
}

/* ---------- recentes: duas fileiras (músicas e filmes), da mais nova para a mais antiga ---------- */

const recentsEl = $('recents');
let lastRecents = null;

function renderRecents(tracks, films) {
  lastRecents = [tracks, films];
  const narrow = innerWidth < 720;
  const seen = new Set();
  const pick = (list, kind, max) => list.filter((it) => {
    const k = `${kind}|${it.title}|${it.subtitle || ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, max);
  const t = pick(tracks, 'm', narrow ? 6 : 10);
  const f = pick(films, 'f', narrow ? 5 : 8);
  const sig = [t, f].map((l) => l.map((i) => [i.title, i.subtitle, i.image, i.at]));
  if (!changed('recents', [sig, narrow])) return;

  const cap = h('p', { class: 'rcap', 'aria-hidden': 'true' });
  const group = (label, items, kind) => items.length === 0 ? null : h('section', { class: 'rgroup' },
    h('h2', { class: 'rlabel', text: label }),
    h('div', { class: 'row', role: 'list' }, items.map((it, i) => {
      const detail = [it.subtitle, kind === 'f' && it.rating ? stars(it.rating) : '', when(it)].filter(Boolean).join(' · ');
      const el = h('a', {
        class: `rc ${kind}`, role: 'listitem', tabindex: safeUrl(it.url) ? null : '0',
        'aria-label': `${it.title}${detail ? `, ${detail}` : ''}`,
      }, it.image ? h('img', { src: proxy(it.image), alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'ph' }));
      setLink(el, it);
      el.style.setProperty('--o', String(Math.max(0.4, 1 - i * 0.06).toFixed(2)));
      const show = () => { cap.textContent = detail ? `${it.title}, ${detail}` : it.title; };
      const hide = () => { cap.textContent = ''; };
      el.addEventListener('mouseenter', show); el.addEventListener('focus', show);
      el.addEventListener('mouseleave', hide); el.addEventListener('blur', hide);
      el.querySelector('img')?.addEventListener('error', (e) => e.target.replaceWith(h('span', { class: 'ph' })), { once: true });
      return el;
    })));

  const groups = [group('ouvido recentemente', t, 'm'), group('visto recentemente', f, 'f')].filter(Boolean);
  recentsEl.hidden = groups.length === 0;
  recentsEl.replaceChildren(...groups, cap);
}
let resizeTimer = 0;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (lastRecents) renderRecents(...lastRecents); }, 200);
});

function render(payload) {
  const by = (kind) => payload.providers.filter((p) => p.kind === kind);
  const audio = by('audio'), screens = by('screen');
  const am = merge(audio), sm = merge(screens);

  const track = am.now || am.recent[0] || null;
  const live = Boolean(am.now);
  const films = sm.now ? [sm.now, ...sm.recent] : sm.recent;
  const film = films[0] || null;

  // quem tem o foco: música tocando > filme de hoje/ontem > só a hora
  const next = live ? 'music' : film && daysSince(film.at) <= 1 ? 'film' : 'time';
  const src = next === 'music' ? track : next === 'film' ? film : null;
  focus = next;
  mx = src ? hashHue(src.title) / 360 : 0.5; // retheme() troca pela matiz real da capa quando ela carrega

  trackEl.dataset.role = focus === 'music' ? 'focus' : 'whisper';
  filmEl.dataset.role = focus === 'film' ? 'focus' : 'whisper';
  renderTrack(track, live);
  renderFilm(film);
  const same = (a, b) => a && b && a.title === b.title && (a.subtitle || '') === (b.subtitle || '');
  renderRecents(
    am.recent.filter((t) => !same(t, track)),
    films.filter((f) => !same(f, film)),
  );

  document.title = live ? `♪ ${track.title}, ${track.subtitle} · Atmosphere` : 'Atmosphere';
  notes(payload.providers);
  retheme();
}

function hashHue(s = '') {
  let x = 0;
  for (const ch of s) x = (x * 31 + ch.charCodeAt(0)) % 360;
  return x;
}

/* ============================================================ ciclo de atualização */

const offlineEl = $('offline');
let firstLoad = true;
let timer = 0;

async function pull() {
  try {
    const res = await fetch('/api/atmosphere', { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    render(await res.json());
    offlineEl.hidden = true;
  } catch {
    offlineEl.hidden = false;
  } finally {
    if (firstLoad) { firstLoad = false; body.dataset.state = 'ready'; }
    clearTimeout(timer);
    timer = setTimeout(pull, document.hidden ? 60_000 : 20_000);
  }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) { clearTimeout(timer); pull(); } });

function announceAuth() {
  const q = new URLSearchParams(location.search);
  const ok = q.get('connected'), bad = q.get('auth_error');
  if (!ok && !bad) return;
  const name = { spotify: 'Spotify' }[ok || bad] || 'o serviço';
  const msg = h('span', {}, ok ? `${name} conectado.` : `Não foi possível conectar ${name}. Tente de novo.`);
  notesEl.append(msg);
  setTimeout(() => msg.remove(), 9000);
  history.replaceState(null, '', location.pathname);
}

startSky();
tickClock();
setInterval(tickClock, 1000);
retheme();
announceAuth();
pullWeather();
setInterval(pullWeather, 15 * 60_000);
pull();
