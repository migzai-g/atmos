/**
 * Camada de céu: partículas que respondem ao clima real e ao dia/noite.
 * chuva, garoa e tempestade → riscos; neve → flocos; nublado/neblina → névoa;
 * céu limpo → poeira de luz (dia) ou estrelas (noite).
 */
const R = (a, b) => a + Math.random() * (b - a);

export function createSky(canvas) {
  const ctx = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, dpr = 1, parts = [], raf = 0, last = 0, flash = 0;
  let mode = { category: 'clear', isDay: true };

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed();
    if (reduce) frame(0);
  }

  function seed() {
    const { category: c, isDay } = mode;
    parts = [];
    if (c === 'rain' || c === 'drizzle' || c === 'storm') {
      const n = c === 'drizzle' ? 70 : c === 'storm' ? 190 : 130;
      for (let i = 0; i < n; i++) {
        parts.push({ x: R(0, w), y: R(0, h), l: R(10, c === 'drizzle' ? 16 : 28), v: R(c === 'drizzle' ? 480 : 880, c === 'storm' ? 1700 : 1250), a: R(0.1, 0.38) });
      }
    } else if (c === 'snow') {
      for (let i = 0; i < 110; i++) parts.push({ x: R(0, w), y: R(0, h), r: R(1, 3.2), v: R(25, 70), ph: R(0, 6.28), a: R(0.35, 0.85) });
    } else if (c === 'fog' || c === 'clouds') {
      for (let i = 0; i < 7; i++) {
        parts.push({ x: R(0, w), y: R(0, h), r: R(0.25, 0.5) * Math.max(w, h), v: R(4, 12) * (Math.random() < 0.5 ? -1 : 1), a: c === 'fog' ? R(0.06, 0.11) : R(0.03, 0.07) });
      }
    } else if (!isDay) {
      for (let i = 0; i < 140; i++) parts.push({ x: R(0, w), y: R(0, h * 0.85), r: R(0.4, 1.4), ph: R(0, 6.28), s: R(0.4, 1.4) });
    } else {
      for (let i = 0; i < 55; i++) parts.push({ x: R(0, w), y: R(0, h), r: R(0.6, 2.2), v: R(4, 14), ph: R(0, 6.28), a: R(0.1, 0.4) });
    }
  }

  function frame(t) {
    const dt = Math.min((t - last) / 1000 || 0, 0.05);
    last = t;
    const time = t / 1000;
    const c = mode.category;
    ctx.clearRect(0, 0, w, h);

    if (c === 'rain' || c === 'drizzle' || c === 'storm') {
      ctx.lineWidth = 1;
      for (const p of parts) {
        p.y += p.v * dt;
        p.x -= p.v * dt * 0.18;
        if (p.y > h + 30) { p.y = -30; p.x = R(0, w + 120); }
        ctx.strokeStyle = `rgba(205,220,255,${p.a})`;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + p.l * 0.18, p.y - p.l);
        ctx.stroke();
      }
      if (c === 'storm') {
        if (flash <= 0 && Math.random() < 0.003) flash = 1;
        if (flash > 0) {
          ctx.fillStyle = `rgba(255,255,255,${flash * 0.12})`;
          ctx.fillRect(0, 0, w, h);
          flash -= dt * 2.2;
        }
      }
    } else if (c === 'snow') {
      for (const p of parts) {
        p.y += p.v * dt;
        p.x += Math.sin(time * 0.8 + p.ph) * 18 * dt;
        if (p.y > h + 8) { p.y = -8; p.x = R(0, w); }
        ctx.fillStyle = `rgba(255,255,255,${p.a})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fill();
      }
    } else if (c === 'fog' || c === 'clouds') {
      for (const p of parts) {
        p.x += p.v * dt;
        if (p.x > w + p.r) p.x = -p.r;
        if (p.x < -p.r) p.x = w + p.r;
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        g.addColorStop(0, `rgba(205,214,232,${p.a})`);
        g.addColorStop(1, 'rgba(205,214,232,0)');
        ctx.fillStyle = g;
        ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
      }
    } else if (!mode.isDay) {
      for (const p of parts) {
        const a = 0.25 + 0.6 * (0.5 + 0.5 * Math.sin(time * p.s + p.ph));
        ctx.fillStyle = `rgba(235,240,255,${a})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fill();
      }
    } else {
      for (const p of parts) {
        p.y -= p.v * dt;
        p.x += Math.sin(time * 0.3 + p.ph) * 6 * dt;
        if (p.y < -6) { p.y = h + 6; p.x = R(0, w); }
        ctx.fillStyle = `rgba(255,244,222,${p.a * (0.6 + 0.4 * Math.sin(time + p.ph))})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fill();
      }
    }
    if (!reduce) raf = requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  resize();
  if (!reduce) raf = requestAnimationFrame(frame);

  return {
    set(category, isDay) {
      if (mode.category === category && mode.isDay === isDay) return;
      mode = { category, isDay };
      seed();
      if (reduce) frame(0);
    },
    stop() { cancelAnimationFrame(raf); },
  };
}
