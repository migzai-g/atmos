/* ============================================================================
   Atmosphere: uma tela viva.
   O servidor entrega a atividade (/api/atmosphere) e o clima (/api/weather).
   Aqui decidimos quem tem o foco e deixamos o resto reagir:
     - música tocando > filme visto hoje/ontem > a própria hora;
     - a cor do céu nasce da capa/pôster em foco (ou da hora, sem eles);
     - o canvas desenha o céu: luzes à deriva, sol/lua seguindo a hora,
       chuva, neve, estrelas e raios conforme o clima.
   ========================================================================== */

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

function hslToRgb(hue, s, l) {
  const hh = ((hue % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + hh / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hue * 60 + 360) % 360, s, l];
}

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

const AMBIENT = {
  dawn:    { h1: 18,  s1: 0.6,  h2: 340, s2: 0.5 },
  day:     { h1: 205, s1: 0.4,  h2: 170, s2: 0.35 },
  dusk:    { h1: 22,  s1: 0.65, h2: 320, s2: 0.5 },
  evening: { h1: 285, s1: 0.4,  h2: 235, s2: 0.4 },
  night:   { h1: 235, s1: 0.35, h2: 262, s2: 0.3 },
};

function phaseOf(date = new Date()) {
  const hr = date.getHours() + date.getMinutes() / 60;
  if (hr >= 22 || hr < 5) return 'night';
  if (hr < 8) return 'dawn';
  if (hr < 17) return 'day';
  if (hr < 20) return 'dusk';
  return 'evening';
}

const MUTED = new Set(['rain', 'storm', 'drizzle', 'fog', 'clouds', 'snow']);
const PRECIP = new Set(['rain', 'storm', 'drizzle', 'snow']);

/* O que o canvas persegue. Números e vetores RGB, todos suavizados quadro a quadro. */
const target = {
  ground: [11, 13, 18], orb1: [60, 70, 200], orb2: [90, 60, 160], orb3: [40, 90, 170],
  sun: [255, 214, 140], orbA: 0.6, sunA: 0.25, cinema: 0, speed: 1, stars: 0,
};
const cur = structuredClone(target);
let focus = 'time';
let mx = 0.5;
let lastThemeKey = '';

function retheme() {
  const now = new Date();
  const phase = phaseOf(now);
  const pal = (focus === 'music' || focus === 'film') ? palettes[focus] : null;
  const light = phase === 'day' && focus !== 'film';
  const muted = MUTED.has(weatherState?.category);
  if (pal) mx = clamp(pal.h1 / 360, 0, 1);
  let { h1, s1, h2, s2 } = pal || AMBIENT[phase];
  if (!pal && muted) { s1 *= 0.55; s2 *= 0.55; }
  const sa = clamp(s1 * 100, 38, 85) / 100;
  const sb = clamp(s2 * 100, 30, 80) / 100;
  const css = (c) => `rgb(${c.join(' ')})`;

  let ground, ink, accent, o1, o2, o3;
  if (light) {
    ground = hslToRgb(h1, 0.2 + s1 * 0.14, 0.92);
    ink = hslToRgb(h1, 0.35, 0.1);
    accent = hslToRgb(h1, sa, 0.45);
    [o1, o2, o3] = [hslToRgb(h1, sa, 0.72), hslToRgb(h2, sb, 0.78), hslToRgb(h1 - 25, sa, 0.82)];
  } else {
    const depth = focus === 'film' ? 0.04 : 0.07;
    ground = hslToRgb(h1, clamp(s1 * 0.35, 0.08, 0.3), depth);
    ink = hslToRgb(h1, 0.14, 0.93);
    accent = hslToRgb(h1, sa, 0.6);
    [o1, o2, o3] = [hslToRgb(h1, sa, 0.42), hslToRgb(h2, sb, 0.36), hslToRgb(h1 + 25, sa, 0.3)];
  }

  const hr = now.getHours() + now.getMinutes() / 60;
  const sunP = (hr >= 6 && hr < 18) ? (hr - 6) / 12 : null;
  const sunHue = sunP == null ? 215 : 40 - 25 * (1 - Math.sin(Math.PI * sunP));
  Object.assign(target, {
    ground, orb1: o1, orb2: o2, orb3: o3,
    sun: sunP == null ? hslToRgb(215, 0.4, 0.88) : hslToRgb(sunHue, 0.95, 0.66),
    orbA: light ? 0.7 : focus === 'film' ? 0.5 : 0.62,
    sunA: sunP == null ? 0.16 : light ? 0.5 : 0.24,
    cinema: focus === 'film' ? 1 : 0,
    speed: focus === 'music' ? 1.7 : 1,
    stars: !light && !PRECIP.has(weatherState?.category) && weatherState?.category !== 'fog' && (phase === 'night' || phase === 'evening' || focus === 'film') ? 1 : 0,
  });

  const key = [css(ground), css(ink), css(accent), focus, phase, light, mx.toFixed(2)].join('|');
  if (key === lastThemeKey) return;
  lastThemeKey = key;
  root.style.setProperty('--ground', css(ground));
  root.style.setProperty('--ink', css(ink));
  root.style.setProperty('--accent', css(accent));
  root.style.setProperty('--mx', mx.toFixed(3));
  body.dataset.focus = focus;
  body.dataset.phase = phase;
  body.dataset.tone = light ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', css(ground));
  if (reduceMotion) { Object.assign(cur, structuredClone(target)); drawOnce(); }
}

/* ============================================================ o céu (canvas) */

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const cv = $('sky');
const ctx = cv.getContext('2d');
const SCALE = 0.6; // resolução reduzida: degradês ficam macios e o custo cai
let W = 0, H = 0;
let rain = [], flakes = [], starsPts = [];
let particleKind = '';

const orbSpec = [
  { ax: 0.30, ay: 0.22, fx: 0.050, fy: 0.037, px: 0.0, py: 1.3, r: 0.62 },
  { ax: 0.34, ay: 0.26, fx: 0.041, fy: 0.058, px: 2.1, py: 0.4, r: 0.55 },
  { ax: 0.26, ay: 0.30, fx: 0.063, fy: 0.045, px: 4.2, py: 2.6, r: 0.48 },
];
const halo = { x: 0.5, y: 0.5, a: 0 };
let tt = 0;
let lightning = 0, nextBolt = 6;

function resize() {
  W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * SCALE);
  cv.height = Math.round(H * SCALE);
  starsPts = Array.from({ length: Math.round(clamp((W * H) / 14000, 40, 140)) }, () => ({
    x: Math.random(), y: Math.random() * 0.72, r: 0.4 + Math.random() * 1.1, ph: Math.random() * 6.28, sp: 0.4 + Math.random() * 1.2,
  }));
  particleKind = '';
  if (reduceMotion) drawOnce();
}

function seedParticles(kind) {
  particleKind = kind;
  const n = { rain: 110, storm: 160, drizzle: 60, snow: 90 }[kind] || 0;
  rain = kind === 'snow' ? [] : Array.from({ length: n }, () => ({ x: Math.random() * (W + 200), y: Math.random() * H, len: 14 + Math.random() * 22, v: 520 + Math.random() * 420 }));
  flakes = kind === 'snow' ? Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, r: 1 + Math.random() * 2.2, v: 20 + Math.random() * 40, ph: Math.random() * 6.28 })) : [];
}

const rgba = (c, a) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;

function drawOrb(x, y, r, c, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(c, a));
  g.addColorStop(0.55, rgba(c, a * 0.35));
  g.addColorStop(1, rgba(c, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function followHalo(rect) {
  // posição suavizada do halo: a luz que fica atrás da capa/pôster em foco
  if (!rect) { halo.a += (0 - halo.a) * 0.05; return; }
  const tx = (rect.left + rect.width / 2) / W, ty = (rect.top + rect.height / 2) / H;
  halo.x += (tx - halo.x) * 0.08; halo.y += (ty - halo.y) * 0.08; halo.a += (1 - halo.a) * 0.05;
}

function frame(dt, time) {
  // suaviza cores e números em direção ao alvo (~2,5 s)
  const k = reduceMotion ? 1 : 1 - Math.exp(-dt / 0.9);
  for (const key of Object.keys(target)) {
    if (Array.isArray(target[key])) for (let i = 0; i < 3; i++) cur[key][i] += (target[key][i] - cur[key][i]) * k;
    else cur[key] += (target[key] - cur[key]) * k;
  }
  tt += dt * cur.speed;

  const el = focus === 'music' ? $('cover') : focus === 'film' ? $('poster') : null;
  followHalo(el && !el.closest('[hidden]') ? el.getBoundingClientRect() : null);

  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = rgba(cur.ground, 1);
  ctx.fillRect(0, 0, W, H);

  const big = Math.max(W, H);
  const breathe = 1 + 0.06 * Math.sin(tt * 0.6);
  [cur.orb1, cur.orb2, cur.orb3].forEach((c, i) => {
    const o = orbSpec[i];
    const x = W * (0.5 + o.ax * Math.cos(tt * o.fx * 6.28 + o.px));
    const y = H * (0.5 + o.ay * Math.sin(tt * o.fy * 6.28 + o.py));
    drawOrb(x, y, big * o.r * breathe, c, cur.orbA);
  });

  if (halo.a > 0.01) drawOrb(halo.x * W, halo.y * H, big * 0.34, cur.orb1, cur.orbA * 0.9 * halo.a);

  // sol de dia, lua de noite: acompanham a hora e descem ao horizonte
  const now = new Date();
  const hr = now.getHours() + now.getMinutes() / 60;
  const day = hr >= 6 && hr < 18;
  const p = (day ? hr - 6 : (hr >= 18 ? hr - 18 : hr + 6)) / 12;
  const arc = Math.sin(Math.PI * p);
  const fade = clamp(arc / 0.14, 0, 1);
  const cloud = MUTED.has(weatherState?.category) ? 0.5 : 1;
  drawOrb(W * (0.08 + 0.84 * p), H * (0.8 - 0.58 * arc), big * (day ? 0.2 : 0.11), cur.sun, cur.sunA * fade * cloud);

  if (cur.stars > 0.02) {
    ctx.fillStyle = '#fff';
    for (const s of starsPts) {
      ctx.globalAlpha = cur.stars * (0.2 + 0.55 * (0.5 + 0.5 * Math.sin(time * s.sp + s.ph)));
      ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const cat = weatherState?.category;
  const kind = PRECIP.has(cat) ? cat : '';
  if (kind !== particleKind) seedParticles(kind);
  if (kind === 'snow') {
    ctx.fillStyle = rgba([255, 255, 255], 0.7);
    for (const f of flakes) {
      f.y += f.v * dt; f.x += Math.sin(time * 0.6 + f.ph) * 12 * dt;
      if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
    }
  } else if (kind) {
    ctx.strokeStyle = rgba(cur.sun.map(() => 255), kind === 'drizzle' ? 0.12 : 0.2);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const r of rain) {
      r.y += r.v * dt; r.x -= r.v * 0.16 * dt;
      if (r.y > H + r.len) { r.y = -r.len; r.x = Math.random() * (W + 200); }
      ctx.moveTo(r.x, r.y); ctx.lineTo(r.x + r.len * 0.16, r.y - r.len);
    }
    ctx.stroke();
    if (kind === 'storm') {
      nextBolt -= dt;
      if (nextBolt <= 0) { lightning = 1; nextBolt = 6 + Math.random() * 9; }
      if (lightning > 0.01) {
        ctx.fillStyle = rgba([255, 255, 255], lightning * 0.16);
        ctx.fillRect(0, 0, W, H);
        lightning *= Math.exp(-dt * 5);
      }
    }
  }

  if (cat === 'fog') { ctx.fillStyle = rgba(cur.ground, 0.35); ctx.fillRect(0, 0, W, H); }

  if (cur.cinema > 0.01) {
    const g = ctx.createRadialGradient(W / 2, H / 2, big * 0.2, W / 2, H / 2, big * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${0.55 * cur.cinema})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

let last = 0;
let raf = 0;
function loop(ts) {
  raf = requestAnimationFrame(loop);
  if (ts - last < 32) return; // ~30 quadros por segundo bastam para algo tão lento
  const dt = Math.min(0.1, (ts - last) / 1000 || 0.033);
  last = ts;
  frame(dt, ts / 1000);
}

function drawOnce() { if (W) frame(0.016, performance.now() / 1000); }

function startSky() {
  resize();
  addEventListener('resize', resize);
  if (reduceMotion) { drawOnce(); setInterval(drawOnce, 30_000); return; }
  raf = requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf);
    if (!document.hidden) { last = 0; raf = requestAnimationFrame(loop); }
  });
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
    weatherState = { category: w.category, isDay: w.isDay };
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
  if (!item.image) { box.replaceChildren(initial()); palettes[key] = null; retheme(); return; }
  const img = h('img', { alt: '', decoding: 'async' });
  img.addEventListener('load', () => {
    palettes[key] = extractPalette(img);
    retheme();
    setTimeout(() => old.forEach((o) => o.remove()), 1300);
  }, { once: true });
  img.addEventListener('error', () => {
    img.remove();
    box.replaceChildren(initial());
    palettes[key] = null;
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
  if (!track) { palettes.music = null; return; }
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
  if (!film) { palettes.film = null; return; }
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
