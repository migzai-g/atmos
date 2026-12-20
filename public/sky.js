/* ============================================================================
   Atmosphere: o fundo que conta o que está acontecendo.
     - música ou filme em foco: a própria capa/pôster, ampliada, muito
       desfocada e flutuando devagar, mais escura nas bordas; o filme ganha
       um feixe de projetor com poeira, tremor de luz e riscos de película;
     - só a hora em foco: um céu de verdade (cor pela altura do sol, sol, lua
       com fase real, estrelas, nuvens finas, chuva, neve, névoa, raios).
   Tudo desenhado num <canvas>; nada de estilo inline (o CSP continua estrito).
   ========================================================================== */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);

export function hslToRgb(hue, s, l) {
  const hh = ((hue % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + hh / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hue * 60 + 360) % 360, s, l];
}

/* ------------------------------------------------------------ o céu por altura do sol */

const T = (rows) => rows.map(([a, z, m, h]) => [a, hex(z), hex(m), hex(h)]);
const NIGHT = ['#04060f', '#070b1a', '#0d1328'];
const DAYS = [[14, '#4f8fd0', '#93c0e8', '#e0ecf3'], [40, '#3f86dc', '#80b7ee', '#c6e2f8']];
// [altitude do sol em graus, zênite, meio, horizonte]
const DAWN = T([[-18, ...NIGHT], [-8, '#0a1233', '#1d2250', '#52386a'], [-2, '#27386f', '#7a5a8c', '#f0a07a'], [4, '#4a73b4', '#a2aed0', '#ffd2a0'], ...DAYS]);
const DUSK = T([[-18, ...NIGHT], [-8, '#0b1032', '#201d4c', '#4a2f62'], [-2, '#2a2f6a', '#8a4a82', '#ff8a55'], [4, '#456fb0', '#b79aa8', '#ffc080'], ...DAYS]);

function pick(tab, alt) {
  if (alt <= tab[0][0]) return tab[0].slice(1);
  const i = tab.findIndex((r) => alt < r[0]);
  if (i < 0) return tab.at(-1).slice(1);
  const t = (alt - tab[i - 1][0]) / (tab[i][0] - tab[i - 1][0]);
  return [1, 2, 3].map((j) => mix(tab[i - 1][j], tab[i][j], t));
}

const COVER = { clear: 0.12, clouds: 0.55, drizzle: 0.7, rain: 0.82, snow: 0.8, fog: 0.6, storm: 0.95 };
const GREY = { clear: 0, clouds: 0.3, drizzle: 0.5, rain: 0.6, snow: 0.45, fog: 0.6, storm: 0.75 };

/** Estado do céu num instante. `w` = { category, sunrise, sunset } (horas decimais, opcionais). */
export function skyModel(date, w = null) {
  const hr = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  const sr = w?.sunrise ?? 6, ss = w?.sunset ?? 18;
  const day = hr >= sr && hr < ss;
  const p = day ? (hr - sr) / (ss - sr) : (hr >= ss ? hr - ss : hr + 24 - ss) / (24 - (ss - sr));
  const alt = day ? 70 * Math.sin(Math.PI * p) : -50 * Math.sin(Math.PI * p);
  const cat = w?.category || 'clear';
  const cover = COVER[cat] ?? 0.3, grey = GREY[cat] ?? 0;
  const dim = cat === 'storm' ? 0.5 : cat === 'rain' ? 0.22 : 0;
  const [zen, mid, hor] = pick(hr < 12 ? DAWN : DUSK, alt).map((c) => {
    const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    return mix(c, [l, l, l], grey).map((v) => v * (1 - dim));
  });
  return { hr, day, p, alt, cat, cover, zen, mid, hor, L: lum(mix(zen, mid, 0.67)), date };
}

/** Hemisfério sul vê a lua "ao contrário". Aproximação pelo fuso, ou pela latitude se houver. */
export function isSouth(lat) {
  if (Number.isFinite(lat)) return lat < 0;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  return /^(America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Belem|Manaus|Cuiaba|Campo_Grande|Argentina|Buenos_Aires|Santiago|Lima|La_Paz|Asuncion|Montevideo)|Australia|Pacific\/Auckland|Africa\/(Johannesburg|Maputo|Harare|Windhoek))/.test(tz);
}

/** Cores da interface (fundo, tinta, destaque) para o foco atual. `tone` é a memória para evitar piscar. */
export function themeFor({ focus, pal, weather, date, tone }) {
  if (focus !== 'time') {
    const { h1, s1, h2, s2 } = pal || { h1: 235, s1: 0.3, h2: 262, s2: 0.25 };
    const sa = clamp(s1 * 100, 38, 85) / 100, sb = clamp(s2 * 100, 30, 80) / 100;
    return {
      tone: 'dark', light: false,
      ground: hslToRgb(h1, clamp(s1 * 0.35, 0.08, 0.3), focus === 'film' ? 0.04 : 0.07),
      ink: hslToRgb(h1, 0.14, 0.93), accent: hslToRgb(h1, sa, 0.6),
      orbs: [hslToRgb(h1, sa, 0.42), hslToRgb(h2, sb, 0.36), hslToRgb(h1 + 25, sa, 0.3)],
    };
  }
  const m = skyModel(date, weather);
  const next = tone === 'dark' ? (m.L > 0.24 ? 'light' : 'dark') : (m.L < 0.18 ? 'dark' : 'light');
  const light = next === 'light';
  const hue = rgbToHsl(...m.mid)[0], hh = rgbToHsl(...m.hor);
  return {
    tone: next, light, ground: m.mid,
    ink: light ? hslToRgb(hue, 0.35, 0.1) : hslToRgb(hue, 0.14, 0.93),
    accent: hslToRgb(hh[0], clamp(hh[1], 0.5, 0.85), light ? 0.4 : 0.68),
    orbs: [m.zen, m.mid, m.hor],
  };
}

/* ------------------------------------------------------------ fundo desfocado de uma capa */

/** Miniatura já desfocada (64 px): ampliada na tela, o filtro bilinear termina o serviço. */
export function createBackdrop(img) {
  try {
    const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1;
    const w = 64, h = Math.max(32, Math.round((64 * ih) / iw));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingQuality = 'high';
    if ('filter' in c) c.filter = 'blur(3px)';
    c.drawImage(img, -6, -6, w + 12, h + 12);
    const d = c.getImageData(0, 0, w, h).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += lum([d[i], d[i + 1], d[i + 2]]);
    return { cv, w, h, dim: clamp(0.34 + (sum / (d.length / 4)) * 0.9, 0.34, 0.72) };
  } catch {
    return null; // canvas bloqueado: cai nas luzes de cor
  }
}

/* ------------------------------------------------------------ o canvas */

export function createSky(cv, getState, { reduceMotion = false } = {}) {
  const ctx = cv.getContext('2d');
  const SCALE = 0.6;
  const R = Math.random;
  let W = 0, H = 0, tt = 0, last = 0, raf = 0;
  let stars = [], clouds = [], dust = [], rain = [], flakes = [], kind = '';
  let layers = [], lightning = 0, nextBolt = 6, scratch = 0, nextScratch = 4, moon = { key: '', cv: null };
  const cur = { skyA: 1, vig: 0.14, dust: 0, ground: [11, 13, 18], o0: [60, 70, 200], o1: [90, 60, 160], o2: [40, 90, 170] };

  function resize() {
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * SCALE); cv.height = Math.round(H * SCALE);
    stars = Array.from({ length: Math.round(clamp((W * H) / 9000, 60, 220)) }, () => ({ x: R(), y: R() * 0.78, r: 0.4 + R() ** 3 * 1.5, ph: R() * 6.28, sp: 0.4 + R() * 1.4 }));
    clouds = Array.from({ length: 11 }, (_, i) => ({
      x: R() * 1.5, y: 0.05 + R() * 0.5, w: 0.3 + R() * 0.45, sp: 0.002 + R() * 0.004, k: i / 11,
      puffs: Array.from({ length: 7 }, (_, j) => { const dx = (j / 6 - 0.5) * 0.9 + (R() - 0.5) * 0.1; return { dx, dy: (R() - 0.5) * 0.2, r: (0.14 + R() * 0.12) * (1 - Math.abs(dx) * 0.8) }; }),
    }));
    dust = Array.from({ length: 70 }, () => ({ x: R(), y: R(), r: 0.5 + R() ** 2 * 2.2, vx: (R() - 0.5) * 0.004, vy: -0.002 - R() * 0.006, ph: R() * 6.28, sp: 0.5 + R() * 2, bokeh: R() < 0.18 }));
    kind = '';
    if (reduceMotion) drawOnce();
  }

  function seed(k) {
    kind = k;
    const n = { rain: 110, storm: 160, drizzle: 60, snow: 90 }[k] || 0;
    rain = k === 'snow' ? [] : Array.from({ length: n }, () => ({ x: R() * (W + 200), y: R() * H, len: 14 + R() * 22, v: 520 + R() * 420 }));
    flakes = k === 'snow' ? Array.from({ length: n }, () => ({ x: R() * W, y: R() * H, r: 1 + R() * 2.2, v: 20 + R() * 40, ph: R() * 6.28 })) : [];
  }

  function orb(x, y, r, c, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(c, a)); g.addColorStop(0.55, rgba(c, a * 0.35)); g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  function moonSprite(ph, south) {
    const key = `${ph.toFixed(2)}${south}`;
    if (moon.key === key) return moon.cv;
    const S = 128, c0 = S / 2, r = S * 0.46, m = document.createElement('canvas');
    m.width = m.height = S;
    const c = m.getContext('2d');
    const k = Math.cos(2 * Math.PI * ph), side = (ph < 0.5 ? 1 : -1) * (south ? -1 : 1);
    c.fillStyle = 'rgba(190,205,240,.1)'; c.beginPath(); c.arc(c0, c0, r, 0, 6.283); c.fill(); // luz cinzenta
    c.beginPath();
    c.arc(c0, c0, r, -Math.PI / 2, Math.PI / 2, side < 0);
    c.ellipse(c0, c0, Math.max(0.5, r * Math.abs(k)), r, 0, Math.PI / 2, -Math.PI / 2, (k > 0) === (side > 0));
    const g = c.createRadialGradient(c0 - r * 0.3, c0 - r * 0.3, r * 0.1, c0, c0, r);
    g.addColorStop(0, '#fffaf0'); g.addColorStop(1, '#d9dff0');
    c.fillStyle = g; c.fill();
    moon = { key, cv: m };
    return m;
  }

  /* ---------- céu ---------- */
  function drawSky(m, s, time, dt) {
    const big = Math.max(W, H), small = Math.min(W, H);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, rgba(m.zen, 1)); g.addColorStop(0.6, rgba(m.mid, 1)); g.addColorStop(1, rgba(m.hor, 1));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    const vis = 1 - 0.85 * m.cover ** 1.5;
    const sx = W * (0.1 + 0.8 * m.p), arc = Math.sin(Math.PI * m.p);
    ctx.globalCompositeOperation = 'screen';

    // brilho do horizonte ao amanhecer e ao pôr do sol
    const glow = smooth(16, 0, m.alt) * smooth(-14, -3, m.alt);
    if (glow > 0.01) orb(m.day ? sx : W * (m.hr < 12 ? 0.12 : 0.88), H * 0.88, big * 0.75, mix(m.hor, [255, 140, 70], 0.5), 0.4 * glow * (1 - 0.6 * m.cover));

    // estrelas
    const sa = smooth(-4, -13, m.alt) * (1 - m.cover * 0.95);
    if (sa > 0.02) {
      ctx.fillStyle = '#fff';
      for (const st of stars) {
        ctx.globalAlpha = sa * (0.25 + 0.6 * (0.5 + 0.5 * Math.sin(time * st.sp + st.ph)));
        ctx.beginPath(); ctx.arc(st.x * W, st.y * H, st.r, 0, 6.283); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (m.day) { // sol: maior e mais quente perto do horizonte
      const low = 1 - smooth(0, 22, m.alt), a = vis * clamp(arc / 0.06, 0, 1);
      const col = mix([255, 244, 214], [255, 150, 70], low), x = sx, y = H * (0.84 - 0.66 * arc), r = small * 0.032 * (1 + 0.5 * low);
      orb(x, y, big * (0.22 + 0.2 * low), col, 0.4 * a);
      orb(x, y, r * 4, col, 0.7 * a);
      ctx.fillStyle = rgba(col, 0.95 * a); ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
    } else { // lua com a fase de verdade
      const ph = (((s.now.getTime() - 947182440000) / 86400000) / 29.530588853 % 1 + 1) % 1;
      const illum = (1 - Math.cos(2 * Math.PI * ph)) / 2;
      const x = sx, y = H * (0.84 - 0.6 * arc), r = small * 0.045, a = vis * clamp(arc / 0.1, 0, 1);
      orb(x, y, r * 5, [190, 205, 255], 0.22 * illum * a);
      ctx.globalAlpha = a; ctx.drawImage(moonSprite(ph, s.south), x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'source-over';

    // nuvens finas, empurradas pelo vento e tingidas pela luz do sol
    const lit = mix([250, 250, 253], mix(m.hor, [255, 170, 120], 0.4), glow * 0.8);
    let cc = mix([58, 68, 100], lit, smooth(-9, 0, m.alt));
    cc = mix(cc, [78, 84, 98], (GREY[m.cat] ?? 0) * 0.9);
    const n = Math.round(1 + m.cover * 10), thin = m.cover < 0.3 ? 0.55 : 1;
    for (const c of clouds) {
      if (c.k * 11 > n) continue;
      c.x += dt * c.sp * (m.cat === 'storm' ? 3 : 1);
      const cx = ((c.x % 1.5) - 0.25) * W, cy = c.y * H, cw = c.w * W;
      const a = (0.16 + 0.34 * m.cover) * thin * (1 - c.k * 0.3);
      for (const p of c.puffs) {
        ctx.save(); ctx.translate(cx + p.dx * cw, cy + p.dy * cw * 0.3); ctx.scale(1, 0.3 + 0.12 * m.cover);
        orb(0, 0, p.r * cw, cc, a); ctx.restore();
      }
    }

    // chuva, neve, névoa e raios
    const pk = ['rain', 'storm', 'drizzle', 'snow'].includes(m.cat) ? m.cat : '';
    if (pk !== kind) seed(pk);
    if (pk === 'snow') {
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      for (const f of flakes) {
        f.y += f.v * dt; f.x += Math.sin(time * 0.6 + f.ph) * 12 * dt;
        if (f.y > H + 4) { f.y = -4; f.x = R() * W; }
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
      }
    } else if (pk) {
      ctx.strokeStyle = `rgba(255,255,255,${pk === 'drizzle' ? 0.12 : 0.2})`; ctx.lineWidth = 1.4; ctx.beginPath();
      for (const r of rain) {
        r.y += r.v * dt; r.x -= r.v * 0.16 * dt;
        if (r.y > H + r.len) { r.y = -r.len; r.x = R() * (W + 200); }
        ctx.moveTo(r.x, r.y); ctx.lineTo(r.x + r.len * 0.16, r.y - r.len);
      }
      ctx.stroke();
      if (pk === 'storm') {
        nextBolt -= dt;
        if (nextBolt <= 0) { lightning = 1; nextBolt = 6 + R() * 9; }
        if (lightning > 0.01) { ctx.fillStyle = `rgba(255,255,255,${lightning * 0.16})`; ctx.fillRect(0, 0, W, H); lightning *= Math.exp(-dt * 5); }
      }
    }
    if (m.cat === 'fog') {
      ctx.fillStyle = rgba(m.mid, 0.35); ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 3; i++) orb(W * (0.5 + 0.35 * Math.sin(time * 0.03 + i * 2)), H * (0.55 + i * 0.15), big * 0.6, mix(m.hor, [255, 255, 255], 0.4), 0.18);
    }
  }

  /* ---------- capa desfocada ---------- */
  function drawLayers(s, k) {
    const want = s.focus === 'time' ? null : (s.backdrops?.[s.focus] || null);
    if (!layers.length || layers.at(-1).bd !== want) layers.push({ bd: want, a: 0 });
    layers.forEach((l, i) => { l.a += ((i === layers.length - 1 ? 1 : 0) - l.a) * k; });
    layers = layers.filter((l, i) => i === layers.length - 1 || l.a > 0.01);
    const top = layers.at(-1);
    for (const l of layers) {
      if (!l.bd || l.a < 0.01) continue;
      const b = l.bd, z = Math.max(W / b.w, H / b.h) * 1.45 * (1 + 0.04 * Math.sin(tt * 0.03));
      ctx.save();
      ctx.globalAlpha = l.a;
      ctx.translate(W / 2 + Math.sin(tt * 0.045) * W * 0.04, H / 2 + Math.cos(tt * 0.037) * H * 0.04);
      ctx.rotate(Math.sin(tt * 0.02) * 0.03); ctx.scale(z, z);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(b.cv, -b.w / 2, -b.h / 2);
      ctx.restore();
      ctx.fillStyle = rgba(cur.ground, b.dim * l.a); ctx.fillRect(0, 0, W, H);
    }
    return top.bd ? top.a : 0;
  }

  /* ---------- poeira e luz de projetor ---------- */
  function drawProjector(time, dt) {
    const a = cur.dust, px = W * 0.62;
    if (a < 0.01) return;
    const beam = ctx.createLinearGradient(0, 0, 0, H);
    beam.addColorStop(0, `rgba(255,240,215,${0.03 * a})`); beam.addColorStop(1, 'rgba(255,240,215,0)');
    ctx.fillStyle = beam;
    for (let i = 0; i < 5; i++) { // camadas sobrepostas: bordas macias, núcleo mais claro
      const sp = 1 - i * 0.14;
      ctx.beginPath();
      ctx.moveTo(px - W * 0.05 * sp, 0); ctx.lineTo(px + W * 0.05 * sp, 0);
      ctx.lineTo(px + W * (0.34 * sp), H); ctx.lineTo(px - W * (0.34 * sp) - W * 0.1, H); ctx.fill();
    }
    for (const d of dust) {
      d.x += d.vx * dt * (1 + 0.5 * Math.sin(time * 0.3 + d.ph)); d.y += d.vy * dt;
      if (d.y < -0.02) { d.y = 1.02; d.x = R(); } if (d.x < -0.02) d.x = 1.02; if (d.x > 1.02) d.x = -0.02;
      const y = d.y * H, t = y / H, inBeam = d.x * W > px - W * 0.05 - (W * 0.34 + W * 0.1) * t * 0.9 && d.x * W < px + W * 0.05 + W * 0.34 * t * 0.9;
      const tw = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(time * d.sp + d.ph)), al = a * tw * (inBeam ? 1 : 0.4);
      if (d.bokeh) orb(d.x * W, y, d.r * 5, [255, 240, 215], al * 0.22);
      else { ctx.fillStyle = `rgba(255,244,225,${al})`; ctx.beginPath(); ctx.arc(d.x * W, y, d.r, 0, 6.283); ctx.fill(); }
    }
    const fl = 0.035 * Math.sin(time * 37) * Math.sin(time * 11.3); // tremor da lâmpada
    ctx.fillStyle = fl > 0 ? `rgba(255,245,225,${fl * 0.6 * a})` : `rgba(0,0,0,${-fl * a})`; ctx.fillRect(0, 0, W, H);
    nextScratch -= dt;
    if (nextScratch <= 0) { scratch = 0.18; nextScratch = 5 + R() * 8; }
    if (scratch > 0) { scratch -= dt; ctx.fillStyle = `rgba(255,255,255,${0.14 * a})`; ctx.fillRect(R() * W, 0, 1.2, H); }
  }

  function frame(dt, time) {
    const s = getState(), f = s.focus, covered = f !== 'time';
    const k = reduceMotion ? 1 : 1 - Math.exp(-dt / 0.9);
    const tg = { skyA: covered ? 0 : 1, vig: f === 'film' ? 0.62 : covered ? 0.5 : 0.14, dust: f === 'film' ? 1 : 0 };
    for (const key in tg) cur[key] += (tg[key] - cur[key]) * k;
    const th = s.theme;
    if (th) [['ground', th.ground], ['o0', th.orbs[0]], ['o1', th.orbs[1]], ['o2', th.orbs[2]]].forEach(([key, v]) => { for (let i = 0; i < 3; i++) cur[key][i] += (v[i] - cur[key][i]) * k; });
    tt += dt * (f === 'music' ? 1.7 : 1);

    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.fillStyle = rgba(cur.ground, 1); ctx.fillRect(0, 0, W, H);

    if (cur.skyA > 0.01) drawSky(skyModel(s.now, s.weather), s, time, dt);
    if (cur.skyA < 0.99) { ctx.fillStyle = rgba(cur.ground, 1 - cur.skyA); ctx.fillRect(0, 0, W, H); }

    const bgA = drawLayers(s, k);
    const big = Math.max(W, H);
    if (cur.skyA < 0.99 && bgA < 0.99) { // sem capa carregada: luzes de cor à deriva
      [cur.o0, cur.o1, cur.o2].forEach((c, i) => {
        const o = [[0.3, 0.22, 0.05, 0.037, 0, 1.3, 0.62], [0.34, 0.26, 0.041, 0.058, 2.1, 0.4, 0.55], [0.26, 0.3, 0.063, 0.045, 4.2, 2.6, 0.48]][i];
        orb(W * (0.5 + o[0] * Math.cos(tt * o[2] * 6.28 + o[4])), H * (0.5 + o[1] * Math.sin(tt * o[3] * 6.28 + o[5])), big * o[6], c, 0.6 * (1 - cur.skyA) * (1 - bgA));
      });
    }

    drawProjector(time, dt);

    if (cur.vig > 0.01) {
      const g = ctx.createRadialGradient(W / 2, H / 2, big * 0.2, W / 2, H / 2, big * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${cur.vig})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
  }

  function loop(ts) {
    raf = requestAnimationFrame(loop);
    if (ts - last < 32) return; // ~30 quadros bastam para algo tão lento
    const dt = Math.min(0.1, (ts - last) / 1000 || 0.033);
    last = ts; frame(dt, ts / 1000);
  }
  function drawOnce() { if (W) frame(0.016, performance.now() / 1000); }

  return {
    drawOnce, resize,
    start() {
      resize(); addEventListener('resize', resize);
      if (reduceMotion) { drawOnce(); setInterval(drawOnce, 30_000); return; }
      raf = requestAnimationFrame(loop);
      document.addEventListener('visibilitychange', () => { cancelAnimationFrame(raf); if (!document.hidden) { last = 0; raf = requestAnimationFrame(loop); } });
    },
  };
}
