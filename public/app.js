import { createSky } from './sky.js';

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

const when = (item) => (item.at ? (/^\d{4}-\d{2}-\d{2}$/.test(item.at) ? dayLabel(item.at) : relative(item.at)) : '');
const stars = (r) => '★'.repeat(Math.floor(r)) + (r - Math.floor(r) >= 0.5 ? '½' : '');

/** Texto que se atualiza sozinho ("há 3 min"). */
function whenEl(item) {
  if (!item.at || /^\d{4}-\d{2}-\d{2}$/.test(item.at)) return document.createTextNode(when(item));
  return h('span', { class: 'rel', 'data-at': item.at, text: relative(item.at) });
}

function refreshRelative() {
  for (const el of document.querySelectorAll('.rel[data-at]')) el.textContent = relative(el.dataset.at);
}

/* ============================================================ cor e atmosfera */

let coverTinted = false;
let weatherState = null; // { category, isDay }

function setTint(c1, c2) {
  root.style.setProperty('--tint', c1);
  root.style.setProperty('--tint2', c2);
}

function ambientTint() {
  const d = new Date();
  const hr = d.getHours() + d.getMinutes() / 60;
  let hue, sat, light;
  if (hr < 5) [hue, sat, light] = [235, 38, 24];
  else if (hr < 8) [hue, sat, light] = [16, 56, 40];
  else if (hr < 16) [hue, sat, light] = [205, 46, 38];
  else if (hr < 19) [hue, sat, light] = [24, 62, 40];
  else if (hr < 21.5) [hue, sat, light] = [285, 38, 32];
  else [hue, sat, light] = [238, 38, 24];
  const c = weatherState?.category;
  if (c === 'rain' || c === 'storm' || c === 'drizzle' || c === 'fog' || c === 'clouds') sat *= 0.55;
  if (c === 'snow') light += 8;
  setTint(`hsl(${hue} ${sat}% ${light}%)`, `hsl(${(hue + 38) % 360} ${sat * 0.8}% ${light * 0.7}%)`);
}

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

/** Cor dominante da capa (ponderada por saturação) → tinge toda a página. */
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
    const [hue, s0, l0] = rgbToHsl(r / w, g / w, b / w);
    const s = Math.min(Math.max(s0 * 1.1, 0.35), 0.82);
    const l = Math.min(Math.max(l0, 0.36), 0.56);
    setTint(`hsl(${hue.toFixed(0)} ${(s * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)`, `hsl(${((hue + 40) % 360).toFixed(0)} ${(s * 80).toFixed(0)}% ${(l * 70).toFixed(0)}%)`);
    coverTinted = true;
  } catch {
    coverTinted = false; // canvas bloqueado: segue com a cor ambiente
  }
}

/* ============================================================ estrutura das cenas */

const sections = new Map(); // id -> { el, navLink }

function ensureScene(id, label, build) {
  if (sections.has(id)) return sections.get(id);
  const el = build();
  el.id = id;
  const navLink = h('a', { href: `#${id}`, text: label });
  scenesEl.append(el);
  navEl.append(navLink);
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
    if (p.status === 'not_configured') out.push(h('p', { class: 'note' }, h('b', { text: p.name }), ' — ', p.setup));
    else if (p.status === 'error') out.push(h('p', { class: 'note', role: 'status' }, h('b', { text: p.name }), ` — ${p.error?.message || 'indisponível no momento.'}`));
    else if (p.status === 'empty') out.push(h('p', { class: 'note' }, h('b', { text: p.name }), ' — nada por aqui ainda.'));
    else if (p.stale) out.push(h('p', { class: 'note' }, h('b', { text: p.name }), ' — mostrando dados anteriores; o serviço não respondeu agora.'));
  }
  return out;
}

/** Chave de comparação: sem acentos, sem "(Remastered)", sem " - Live", só letras e números. */
const norm = (str) =>
  String(str || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s[-–—]\s.*$/, '')
    .replace(/[(\[].*?[)\]]/g, '')
    .replace(/[^a-z0-9]+/g, '');

const DUP_WINDOW = 15 * 60_000; // Last.fm marca o início da faixa; o Spotify, o fim

/** Várias fontes de áudio contam a mesma audição (o Last.fm registra o Spotify): junta, sem repetir. */
function dedupeRecent(list) {
  const kept = [];
  for (const it of list) {
    const key = `${norm(it.title)}|${norm(it.subtitle.split(',')[0])}`;
    const t = Date.parse(it.at || '') || 0;
    const twin = kept.find((k) => k._key === key && Math.abs(k._t - t) < DUP_WINDOW);
    if (twin) {
      twin.image ||= it.image;
      twin.imageHD ||= it.imageHD;
      twin.url ||= it.url;
      continue;
    }
    kept.push({ ...it, _key: key, _t: t });
  }
  return kept.map(({ _key, _t, ...rest }) => rest);
}

function dedupeBy(list, keyFn) {
  const byKey = new Map();
  for (const it of list) {
    const k = keyFn(it);
    const prev = byKey.get(k);
    if (!prev) byKey.set(k, { ...it });
    else {
      prev.image ||= it.image; // ex.: foto do artista vinda do Spotify
      prev.imageHD ||= it.imageHD;
      prev.url ||= it.url;
    }
  }
  return [...byKey.values()];
}

function merge(providers, { dedupe = false } = {}) {
  const live = providers.filter((p) => p.data);
  const byAt = (a, b) => (b.at || '').localeCompare(a.at || '');
  const recent = live.flatMap((p) => p.data.recent || []).sort(byAt);
  const top = live.flatMap((p) => p.data.top || []);
  const highlights = live.flatMap((p) => p.data.highlights || []);
  return {
    now: live.map((p) => p.data.now).find(Boolean) || null,
    recent: dedupe ? dedupeRecent(recent) : recent,
    top: dedupe ? dedupeBy(top, (a) => norm(a.title)).slice(0, 8) : top,
    highlights: dedupe ? dedupeBy(highlights, (a) => `${norm(a.title)}|${norm(a.subtitle.split(',')[0])}`).slice(0, 12) : highlights,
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
const hhEl = h('span');
const mmEl = h('span');
clockEl.append(hhEl, h('span', { class: 'colon', text: ':' }), mmEl);
const dateEl = h('div', { class: 'date' });
const weatherEl = h('div', { class: 'weather', 'aria-live': 'polite' });
const recordEl = h('div', { class: 'record record--empty', 'aria-hidden': 'true' });
const nowEl = h('div', { class: 'now', 'aria-live': 'polite' });
const trailEl = h('div', { class: 'trail' });
const trailCap = h('p', { class: 'trail-cap', 'aria-hidden': 'true' });
const notesAudio = h('div', { class: 'notes' });

ensureScene('agora', 'Agora', () =>
  h('section', { class: 'scene hero', 'aria-label': 'Agora' },
    h('div', { class: 'hero__time' }, clockEl, dateEl, weatherEl),
    h('div', { class: 'hero__sound' }, recordEl, nowEl, trailEl, trailCap, notesAudio)));

let lastMinute = '';
function tickClock() {
  const now = new Date();
  const [hh, mm] = fmtClock.format(now).split(':');
  if (`${hh}:${mm}` !== lastMinute) {
    lastMinute = `${hh}:${mm}`;
    hhEl.textContent = hh;
    mmEl.textContent = mm;
    dateEl.textContent = fmtDate.format(now);
    clockEl.setAttribute('title', `${hh}:${mm}`);
    if (!coverTinted) ambientTint();
    refreshRelative();
  }
}

function renderNow(m, providers) {
  const track = m.now || m.recent[0] || null;
  const live = Boolean(m.now);

  if (changed('track', track && [track.title, track.subtitle, track.image, live])) {
    const olds = [...recordEl.querySelectorAll('.art')];
    olds.forEach((o) => {
      o.classList.add('art--leave');
      setTimeout(() => o.remove(), 1700);
    });
    recordEl.classList.toggle('record--empty', !track);
    if (track) {
      const el = art(track, { hd: true, cls: 'art--enter', alt: track.meta ? `Capa de ${track.meta}` : `Capa de ${track.title}` });
      recordEl.append(el);
      coverTinted = false;
      if (el.tagName === 'IMG') {
        el.addEventListener('load', () => tintFromImage(el), { once: true });
      }
      document.title = live ? `♪ ${track.title} — ${track.subtitle} · Atmosphere` : 'Atmosphere';
    } else {
      document.title = 'Atmosphere';
      if (!coverTinted) ambientTint();
    }
  }

  if (changed('nowText', track && [track.title, track.subtitle, track.meta, live, track.at])) {
    nowEl.replaceChildren();
    if (track) {
      put(nowEl,
        h('p', { class: 'label' },
          h('span', { class: live ? 'dot dot--live' : 'dot', 'aria-hidden': 'true' }),
          live ? 'Ouvindo agora' : ['Ouvido por último · ', whenEl(track)]),
        h('h1', { class: 'now__title' }, link(track, {}, track.title)),
        h('p', { class: 'now__artist', text: track.subtitle }),
        track.meta ? h('p', { class: 'now__album', text: track.meta }) : null);
    }
  }

  const trailItems = m.recent.filter((t) => t !== track).slice(0, 14);
  if (changed('trail', trailItems.map((t) => [t.title, t.subtitle, t.at]))) {
    trailEl.replaceChildren(...trailItems.map((t, i) =>
      link(t, {
        vars: { '--i': i },
        'aria-label': `${t.title}, ${t.subtitle}`,
        onmouseenter: () => { trailCap.textContent = `${t.title} · ${t.subtitle} · ${when(t)}`; },
        onfocus: () => { trailCap.textContent = `${t.title} · ${t.subtitle} · ${when(t)}`; },
        onmouseleave: () => { trailCap.textContent = ''; },
        onblur: () => { trailCap.textContent = ''; },
      }, art(t, { alt: '' }))));
  }

  notesAudio.replaceChildren(...noteLines(providers));
}

/* ============================================================ cena 2: som */

const artistsEl = h('div', { class: 'artists' });
const clusterEl = h('div', { class: 'cluster' });
const clusterCap = h('p', { class: 'cap', 'aria-hidden': 'true' });
const topLabelEl = h('p', { class: 'label' });
const portraitEl = h('div', { class: 'portrait', 'aria-hidden': 'true' });

function showPortrait(a) {
  if (!a?.image) { portraitEl.classList.remove('on'); return; }
  portraitEl.style.setProperty('--portrait', `url("${proxy(a.imageHD || a.image)}")`);
  portraitEl.classList.add('on');
}

const soundScene = ensureScene('som', 'Som', () =>
  h('section', { class: 'scene scene--sound', 'aria-label': 'Som' },
    portraitEl,
    h('div', { class: 'sound' },
      h('div', {}, topLabelEl, artistsEl),
      h('div', { class: 'cluster-wrap' }, clusterEl, clusterCap))));

function spiral(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = i * 2.399963;
    const rad = Math.sqrt(i / Math.max(n - 1, 1)) * 33;
    out.push({
      x: 50 + Math.cos(a) * rad * 1.08,
      y: 50 + Math.sin(a) * rad,
      s: 34 - (14 * i) / Math.max(n - 1, 1),
      r: (((i * 37) % 11) - 5) * 0.8,
      z: n - i,
    });
  }
  return out;
}

function renderSound(m) {
  const has = m.top.length > 0 || m.highlights.length > 0;
  setSceneVisible(soundScene, has);
  if (!has) return;

  if (changed('top', m.top.map((a) => [a.title, a.subtitle, a.image]))) {
    topLabelEl.textContent = m.topLabel;
    artistsEl.replaceChildren(...m.top.map((a, i) =>
      link(a, {
        vars: { '--i': i },
        onmouseenter: () => showPortrait(a),
        onfocus: () => showPortrait(a),
        onmouseleave: () => showPortrait(null),
        onblur: () => showPortrait(null),
      }, a.title, h('span', { class: 'n', text: a.subtitle }))));
  }
  if (changed('highlights', m.highlights.map((a) => [a.title, a.subtitle, a.image]))) {
    const pos = spiral(m.highlights.length);
    clusterEl.replaceChildren(...m.highlights.map((a, i) => {
      const cap = `${a.title} · ${a.subtitle}${a.meta ? ` · ${a.meta}` : ''}`;
      return link(a, {
        class: 'tile',
        vars: { '--x': pos[i].x.toFixed(2), '--y': pos[i].y.toFixed(2), '--s': pos[i].s.toFixed(2), '--r': `${pos[i].r.toFixed(2)}deg`, '--z': pos[i].z },
        'aria-label': cap,
        onmouseenter: () => { clusterCap.textContent = cap; },
        onfocus: () => { clusterCap.textContent = cap; },
        onmouseleave: () => { clusterCap.textContent = ''; },
        onblur: () => { clusterCap.textContent = ''; },
      }, art(a, { alt: '' }));
    }));
  }
}

/* ============================================================ cenas de telas / leituras */

const SHELF = {
  screen: { id: 'telas', label: 'Telas', last: 'Visto por último', now: 'Assistindo agora' },
  reading: { id: 'leituras', label: 'Leituras', last: 'Lido por último', now: 'Lendo agora' },
};
const shelfParts = {};

function renderShelf(kind, providers) {
  const cfg = SHELF[kind];
  if (!shelfParts[kind]) {
    const parts = { feature: h('div', { class: 'feature' }), field: h('div', { class: 'field' }), cap: h('p', { class: 'cap', 'aria-hidden': 'true' }), notes: h('div', { class: 'notes' }) };
    parts.scene = ensureScene(cfg.id, cfg.label, () =>
      h('section', { class: 'scene', 'aria-label': cfg.label },
        h('div', { class: 'shelf' }, parts.feature, h('div', { class: 'field-wrap' }, parts.field, parts.cap, parts.notes))));
    shelfParts[kind] = parts;
  }
  const parts = shelfParts[kind];
  const m = merge(providers);
  const items = m.now ? [m.now, ...m.recent] : m.recent;
  const first = items[0];

  if (changed(`shelf:${kind}`, items.slice(0, 16).map((i) => [i.title, i.at, i.rating, i.image]))) {
    parts.feature.replaceChildren();
    parts.field.replaceChildren();
    if (first) {
      const facts = [first.subtitle, first.rating ? stars(first.rating) : '', first.liked ? '♥' : '', first.rewatch ? '↺ revisto' : '', when(first)].filter(Boolean).join('  ·  ');
      put(parts.feature,
        h('p', { class: 'label', text: m.now ? cfg.now : cfg.last }),
        link(first, {}, art(first, { alt: `Pôster de ${first.title}` })),
        h('h2', {}, link(first, {}, first.title)),
        facts ? h('p', { class: 'facts', text: facts }) : null,
        first.meta ? h('p', { class: 'excerpt', text: first.meta }) : null);
      let lastMonth = '';
      parts.field.append(...items.slice(1, 16).flatMap((it) => {
        const out = [];
        const month = monthLabel(it.at);
        if (month && month !== lastMonth) {
          lastMonth = month;
          out.push(h('span', { class: 'month', text: month, 'aria-hidden': 'true' }));
        }
        const cap = [it.title, it.subtitle && `(${it.subtitle})`, it.rating ? stars(it.rating) : '', when(it)].filter(Boolean).join(' ');
        out.push(link(it, {
          'aria-label': cap,
          onmouseenter: () => { parts.cap.textContent = cap; },
          onfocus: () => { parts.cap.textContent = cap; },
          onmouseleave: () => { parts.cap.textContent = ''; },
          onblur: () => { parts.cap.textContent = ''; },
        }, art(it, { alt: '' })));
        return out;
      }));
    }
  }
  parts.feature.hidden = !first;
  parts.field.hidden = !first;
  parts.notes.replaceChildren(...noteLines(providers));
  setSceneVisible(parts.scene, Boolean(first) || providers.some((p) => p.status !== 'ok'));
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
    sky.set(w.category, w.isDay);
    if (!coverTinted) ambientTint();
    const sun = w.sunrise && w.sunset ? `nascer ${w.sunrise.slice(11, 16)}  ·  pôr do sol ${w.sunset.slice(11, 16)}` : '';
    weatherEl.append(
      h('div', { class: 'wx__main' }, h('span', { class: 'wx__temp', text: `${w.temperature}°` }), h('span', { class: 'wx__label', text: w.label })),
      h('div', { class: 'wx__sub' },
        [w.place, `máx ${w.high}°  ·  mín ${w.low}°`, `sensação ${w.feelsLike}°  ·  vento ${w.wind} km/h`, sun].filter(Boolean).map((t) => h('div', { text: t }))));
  } else if (res.status === 'not_configured' || res.status === 'denied') {
    weatherEl.append(
      res.status === 'denied'
        ? h('p', { class: 'note', text: 'Sem localização, não consigo ver o clima. Defina LOCATION_NAME no .env ou permita a localização no navegador.' })
        : h('button', { class: 'linkish', type: 'button', onclick: askLocation, text: 'permitir localização para ver o clima' }));
  } else {
    weatherEl.append(h('p', { class: 'note' }, h('b', { text: 'Clima' }), ` — ${res.error?.message || 'indisponível no momento.'}`));
  }
}

async function pullWeather() {
  try {
    const q = geo ? `?lat=${encodeURIComponent(geo.lat)}&lon=${encodeURIComponent(geo.lon)}` : '';
    const res = await (await fetch(`/api/weather${q}`, { cache: 'no-store' })).json();
    if (res.status === 'not_configured' && geoDenied) return renderWeather({ status: 'denied' });
    renderWeather(res);
  } catch {
    renderWeather({ status: 'error', error: { message: 'sem conexão com o servidor.' } });
  }
}

/* ============================================================ ciclo de atualização */

const sky = createSky(document.getElementById('sky'));
const updatedEl = document.getElementById('updated');
const sourcesEl = document.getElementById('sources');
const offlineEl = document.getElementById('offline');
let firstLoad = true;

function render(payload) {
  const by = (kind) => payload.providers.filter((p) => p.kind === kind);
  const audio = by('audio');
  const m = merge(audio, { dedupe: true });
  renderNow(m, audio);
  renderSound(m);
  for (const kind of ['screen', 'reading']) {
    const list = by(kind);
    if (list.length) renderShelf(kind, list);
  }
  updatedEl.textContent = `atualizado às ${fmtClock.format(new Date(payload.generatedAt))}`;
  const connected = payload.providers.filter((p) => p.status === 'ok' || p.status === 'empty' || p.stale).map((p) => p.name);
  sourcesEl.textContent = [...connected, 'Open-Meteo'].join(' · ');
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
  const name = { lastfm: 'Last.fm', spotify: 'Spotify' }[ok || bad] || 'o serviço';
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
