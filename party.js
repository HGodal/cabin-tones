// CabinTones Party mode.
//
// The Party switch turns the dashboard into a light show that follows the
// drive. Everything reads the live state from window.CabinTones:
//
//   speed  -> background colour cycling, disco beam spin, warp-speed stars,
//             confetti wind, wobble, icon bounce rate, milestone fireworks,
//             and a "hyperdrive" glitch above 120 km/h
//   load   -> flames out of the bottom of the gauge
//   brake  -> red edge glow and sparks along the bottom
//   gear   -> shockwave rings, a slammed "GEAR 3" and a spark spray
//   lift-off and loud transients in the sound (pops, bangs, drops)
//          -> flash, screen shake and spark bursts
//   audio  -> equalizer bars and a bass pulse on the gauge
//
// Only canvas drawing, transforms and opacity change per frame. Flashes are
// limited to about three a second.

(function () {
  const $ = id => document.getElementById(id);
  const driveEl = document.querySelector('.drive');
  const btn = $('partyBtn');
  if (!btn) return;
  const html = document.documentElement;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;
  const PALETTE = [330, 42, 145, 188, 252]; // pink, gold, mint, cyan, violet
  const MILESTONES = [20, 40, 60, 80, 100, 120, 140, 160, 180, 200];
  let DPR = Math.min(window.devicePixelRatio || 1, 1.25);
  let MAX_BACK = 260, MAX_FRONT = 420, BEAMS = 7;
  let slowTime = 0, lite = false;

  let on = false, raf = 0, last = 0, T = 0;
  // The show only runs while parked: in Test mode, or below 5 km/h in a real drive.
  // While moving it pauses itself so the driver's screen stays calm; the party
  // sounds in partysounds.js keep playing (sound only, nothing on screen).
  let paused = false;
  const PARK_KMH = 5;
  const calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  let back, bctx, front, fctx, layer, flashEl, brakeEl, hypeEl, slamEl;
  let W = 0, H = 0, gx = 0, gy = 0, gr = 100, layoutAge = 99;
  const confetti = [], parts = [], stars = [];
  let hue = 0, beamAngle = 0, shake = 0, flash = 0, lastFlash = 0, bassKick = 0;
  let prevSpeed = 0, pullTime = 0, cooldown = 0, frontDirty = false, rateAge = 0, lastRate = 0;
  let level = 0, bass = 0, avgLevel = 0;
  let freq = null, wave = null;
  let brandText = '';

  // ---------- setup ----------
  function build() {
    back = document.createElement('canvas'); back.className = 'party-back';
    front = document.createElement('canvas'); front.className = 'party-front';
    bctx = back.getContext('2d', { alpha: false });
    fctx = front.getContext('2d');
    layer = document.createElement('div'); layer.className = 'party-layer';
    brakeEl = div('party-brake'); hypeEl = div('party-hype'); flashEl = div('party-flash'); slamEl = div('party-slam');
    layer.append(brakeEl, hypeEl, flashEl, slamEl);
    document.body.prepend(back);
    document.body.append(front, layer);
    for (let i = 0; i < 170; i++) stars.push(newStar(true));
    window.addEventListener('resize', resize);
    window.addEventListener('cabintones:gear', e => on && !paused && gearShift(e.detail));
  }
  function div(c) { const d = document.createElement('div'); d.className = c; return d; }

  function resize() {
    if (!back) return;
    W = window.innerWidth; H = window.innerHeight;
    for (const c of [back, front]) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); }
    bctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    fctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    layoutAge = 99;
  }

  // Where the gauge's centre is on screen (viewBox 8 6 384 340, centre 200,200).
  function measureGauge() {
    const g = $('gauge');
    if (!g) return;
    const r = g.getBoundingClientRect();
    const s = Math.min(r.width / 384, r.height / 340);
    gx = r.left + (r.width - 384 * s) / 2 + 192 * s;
    gy = r.top + (r.height - 340 * s) / 2 + 194 * s;
    gr = 180 * s;
  }

  function splitBrand(yes) {
    const b = $('brand');
    if (!b) return;
    if (yes) {
      brandText = brandText || b.textContent;
      b.textContent = '';
      b.setAttribute('aria-label', brandText);
      [...brandText].forEach((ch, i) => {
        const s = document.createElement('span');
        s.textContent = ch; s.setAttribute('aria-hidden', 'true');
        s.style.animationDelay = `${-i * 0.08}s, ${-i * 0.12}s`;
        b.appendChild(s);
      });
    } else if (brandText) {
      b.textContent = brandText;
      b.removeAttribute('aria-label');
    }
  }

  function stagger() {
    document.querySelectorAll('.pack .glyph').forEach((g, i) => { g.style.animationDelay = `${-i * 0.07}s`; });
  }

  function setParty(v) {
    on = v;
    localStorage.setItem('ct.party', on ? 'on' : 'off');
    btn.setAttribute('aria-checked', String(on));
    if (on && !back) build();
    html.classList.toggle('party', on);
    splitBrand(on);
    if (on) {
      stagger(); resize();
      prevSpeed = speedNow();
      last = performance.now();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
      slam('PARTY!');
      for (let i = 0; i < 5; i++) firework(rnd(0.15, 0.85) * W, rnd(0.15, 0.45) * H, i * 0.12);
    } else {
      cancelAnimationFrame(raf);
      calmPage();
      paused = false;
      btn.classList.remove('paused');
    }
  }
  function calmPage() {
    html.classList.remove('hyper');
    confetti.length = 0; parts.length = 0;
    [driveEl, $('gauge'), $('speed'), $('packs')].forEach(el => { if (el) { el.style.transform = ''; el.style.fill = ''; } });
    setRate(1);
  }
  const parked = () => { const s = st(); return !s.running || s.mode === 'test' || (s.speed || 0) < PARK_KMH; };
  function pauseShow() {
    paused = true;
    html.classList.remove('party');
    calmPage();
    btn.classList.add('paused');
    btn.title = 'While you drive, Party mode is sound only. The light show comes back when you stop';
  }
  function resumeShow() {
    paused = false;
    html.classList.add('party');
    btn.classList.remove('paused');
    btn.title = 'Party mode: the whole dashboard dances to your speed and sound while parked, and party sounds keep going while you drive';
    prevSpeed = speedNow();
  }
  btn.onclick = () => setParty(!on);

  const st = () => (window.CabinTones && window.CabinTones.state) || { speed: 0, load: 0, brake: 0 };
  const speedNow = () => st().speed || 0;

  // ---------- audio ----------
  function listen(dt) {
    const a = window.CabinTones && window.CabinTones.analyser;
    const running = st().running;
    if (!a || !running) { level *= 0.9; bass *= 0.9; return; }
    if (!freq || freq.length !== a.frequencyBinCount) { freq = new Uint8Array(a.frequencyBinCount); wave = new Uint8Array(a.fftSize); }
    a.getByteFrequencyData(freq);
    a.getByteTimeDomainData(wave);
    let sum = 0;
    for (let i = 0; i < wave.length; i++) { const v = (wave[i] - 128) / 128; sum += v * v; }
    const rms = Math.sqrt(sum / wave.length);
    level += (rms - level) * 0.5;
    const b = (freq[1] + freq[2] + freq[3]) / 765;
    bass += (b - bass) * 0.4;
    // A sudden jump in loudness: a pop, a bang, a drop.
    if (rms > avgLevel * 1.9 + 0.05 && cooldown <= 0) { boom(clamp(rms * 3, 0.4, 1.4), 'sound'); cooldown = 0.18; }
    avgLevel += (rms - avgLevel) * Math.min(1, dt * 3);
  }

  // ---------- events ----------
  const stats = { boom: 0, liftoff: 0, gear: 0, milestone: 0 };
  function boom(power, why) {
    stats[why === 'liftoff' ? 'liftoff' : 'boom']++;
    shake = Math.max(shake, 10 * power);
    doFlash(0.18 + 0.2 * power);
    bassKick = Math.max(bassKick, power);
    const n = Math.round(24 * power);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, TAU), v = rnd(220, 720) * power;
      spark(gx + Math.cos(a) * gr * 0.35, gy + Math.sin(a) * gr * 0.35, Math.cos(a) * v, Math.sin(a) * v, pick(), rnd(0.4, 0.9));
    }
    if (why === 'liftoff') {
      ring(gx, gy, 0.9, 40);
      // Exhaust flames shoot sideways out of both screen edges.
      for (let i = 0; i < 30 * power; i++) {
        const y = H * rnd(0.55, 0.95), side = i % 2;
        flame(side ? W : 0, y, (side ? -1 : 1) * rnd(600, 1300), rnd(-80, 80), rnd(18, 40));
      }
    }
  }

  function gearShift(d) {
    stats.gear++;
    const up = d.gear > d.from;
    shake = Math.max(shake, 14);
    doFlash(0.3);
    for (let k = 0; k < 3; k++) ring(gx, gy, 0.55 + k * 0.18, 26 - k * 7, k * 0.08);
    for (let i = 0; i < 60; i++) {
      const a = rnd(0, TAU), v = rnd(300, 1000);
      spark(gx, gy, Math.cos(a) * v, Math.sin(a) * v, pick(), rnd(0.5, 1.1));
    }
    burstConfetti(40);
    slam(up ? `GEAR ${d.gear}!` : `DOWN ${d.gear}`, true);
  }

  function milestone(m) {
    stats.milestone++;
    slam(`${m} KM/H!`);
    shake = Math.max(shake, 12);
    doFlash(0.35);
    const n = 3 + Math.round(m / 40);
    for (let i = 0; i < n; i++) firework(rnd(0.1, 0.9) * W, rnd(0.12, 0.5) * H, i * 0.15);
    burstConfetti(60 + m);
  }

  function slam(text, small) {
    slamEl.textContent = text;
    slamEl.classList.toggle('small', !!small);
    slamEl.classList.remove('go');
    void slamEl.offsetWidth; // restart the animation
    slamEl.classList.add('go');
  }

  function doFlash(a) {
    // Keep strobing under ~3 flashes a second.
    if (T - lastFlash < 0.34) return;
    lastFlash = T;
    flash = Math.max(flash, Math.min(0.45, a));
  }

  // ---------- particles ----------
  const pick = () => PALETTE[(Math.random() * PALETTE.length) | 0] + rnd(-12, 12);
  function push(list, max, p) { if (list.length < max) list.push(p); else list[(Math.random() * max) | 0] = p; frontDirty = true; }

  function spark(x, y, vx, vy, h, life) { push(parts, MAX_FRONT, { k: 0, x, y, vx, vy, h, life, max: life, s: rnd(2, 4) }); }
  function flame(x, y, vx, vy, s) { push(parts, MAX_FRONT, { k: 1, x, y, vx, vy, h: rnd(8, 48), life: rnd(0.35, 0.7), max: 0.7, s }); }
  function ring(x, y, life, w, delay = 0) { push(parts, MAX_FRONT, { k: 2, x, y, vx: 0, vy: 0, h: pick(), life: life + delay, max: life, s: w, delay }); }
  function firework(x, y, delay) { push(parts, MAX_FRONT, { k: 3, x, y: H + 10, tx: x, ty: y, vx: rnd(-40, 40), vy: -rnd(900, 1300), h: pick(), life: 2, max: 2, s: 3, delay }); }

  function newConfetti(top) {
    return {
      x: rnd(-0.1, 1.1) * W, y: top ? rnd(-0.2, 1) * H : -20, vx: rnd(-30, 30), vy: rnd(40, 140),
      a: rnd(0, TAU), va: rnd(-6, 6), w: rnd(7, 14), h: rnd(4, 8), hue: pick(), flip: rnd(0, TAU),
    };
  }
  function burstConfetti(n) {
    for (let i = 0; i < n; i++) {
      const c = newConfetti(false);
      c.x = gx + rnd(-30, 30); c.y = gy + rnd(-30, 30);
      const a = rnd(0, TAU), v = rnd(200, 700);
      c.vx = Math.cos(a) * v; c.vy = Math.sin(a) * v - 200;
      if (confetti.length < MAX_BACK) confetti.push(c); else confetti[(Math.random() * MAX_BACK) | 0] = c;
    }
  }

  function newStar(any) {
    return { x: rnd(-1, 1), y: rnd(-1, 1), z: any ? rnd(0.05, 1) : 1, h: pick(), px: null, py: null };
  }

  // ---------- drawing ----------
  function drawBack(dt, speed, sp, load, brake) {
    const g = bctx;
    // Pulsing colour wash.
    const light = 7 + bass * 12 + bassKick * 8;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = `hsl(${hue % 360},70%,${light}%)`;
    g.fillRect(0, 0, W, H);
    const rg = g.createRadialGradient(gx, gy, 0, gx, gy, Math.max(W, H) * 0.75);
    rg.addColorStop(0, `hsla(${(hue + 60) % 360},100%,55%,${0.35 + bass * 0.3})`);
    rg.addColorStop(0.5, `hsla(${(hue + 160) % 360},100%,40%,0.18)`);
    rg.addColorStop(1, 'hsla(0,0%,0%,0.6)');
    g.fillStyle = rg; g.fillRect(0, 0, W, H);

    g.globalCompositeOperation = 'lighter';

    // Disco beams sweeping from the top corners and centre.
    const beams = BEAMS, len = Math.hypot(W, H);
    [[W * 0.5, -40, 1], [-40, -40, -1], [W + 40, -40, -1]].forEach(([ox, oy, dir], j) => {
      for (let i = 0; i < beams; i++) {
        const a = Math.PI / 2 + Math.sin(beamAngle * dir + i * 0.9 + j) * 1.1, spread = 0.05 + sp * 0.03;
        g.fillStyle = `hsla(${(hue + i * 50 + j * 90) % 360},100%,60%,${0.05 + bass * 0.08})`;
        g.beginPath();
        g.moveTo(ox, oy);
        g.lineTo(ox + Math.cos(a - spread) * len, oy + Math.sin(a - spread) * len);
        g.lineTo(ox + Math.cos(a + spread) * len, oy + Math.sin(a + spread) * len);
        g.fill();
      }
    });

    // Warp-speed stars rushing out of the gauge.
    const zs = dt * (0.12 + sp * 2.6);
    const fov = Math.max(W, H) * 0.12;
    g.lineCap = 'round';
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      s.z -= zs;
      if (s.z <= 0.02) { stars[i] = newStar(false); continue; }
      const x = gx + (s.x / s.z) * fov, y = gy + (s.y / s.z) * fov;
      if (x < -50 || x > W + 50 || y < -50 || y > H + 50) { stars[i] = newStar(false); continue; }
      if (s.px != null) {
        const near = 1 - s.z;
        g.strokeStyle = `hsla(${s.h},100%,${60 + near * 30}%,${0.25 + near * 0.75})`;
        g.lineWidth = 0.6 + near * (2 + sp * 3);
        g.beginPath(); g.moveTo(s.px, s.py); g.lineTo(x, y); g.stroke();
      }
      s.px = x; s.py = y;
    }

    // Equalizer along the bottom: the real sound when it is running, a speed groove otherwise.
    const bars = 40, bw = W / bars;
    for (let i = 0; i < bars; i++) {
      let v;
      if (freq && st().running) v = freq[Math.min(freq.length - 1, 1 + ((i * 1.6) | 0))] / 255;
      else v = 0.25 + 0.25 * Math.sin(T * (2 + sp * 8) + i * 0.6) * Math.sin(T * 1.3 + i * 0.21) + sp * 0.3;
      const h = Math.max(4, v * H * 0.3);
      g.fillStyle = `hsla(${(hue + i * 9) % 360},100%,55%,0.42)`;
      g.fillRect(i * bw + 2, H - h, bw - 4, h);
    }

    // Confetti. The faster you go, the harder the wind blows it sideways.
    g.globalCompositeOperation = 'source-over';
    const want = 30 + speed * 1.1;
    if (confetti.length < Math.min(MAX_BACK, want) && Math.random() < 0.6) confetti.push(newConfetti(false));
    const wind = -speed * 6;
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i];
      c.vx += (wind - c.vx) * dt * 1.5;
      c.vy += (120 - c.vy) * dt * 1.2;
      c.x += c.vx * dt; c.y += c.vy * dt;
      c.a += c.va * dt; c.flip += dt * 8;
      if (c.y > H + 30 || c.x < -60 || c.x > W + 60) {
        if (confetti.length > want) { confetti.splice(i, 1); continue; }
        Object.assign(c, newConfetti(false));
        if (speed > 30) { c.x = W + 20; c.y = rnd(0, H); } // blown in from the side
        continue;
      }
      const cos = Math.cos(c.a), sin = Math.sin(c.a), sc = Math.cos(c.flip);
      g.setTransform(cos * DPR, sin * DPR, -sin * sc * DPR, cos * sc * DPR, c.x * DPR, c.y * DPR);
      g.fillStyle = `hsl(${c.hue},95%,${55 + sc * 15}%)`;
      g.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
    }
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  function drawFront(dt, sp, load, brake) {
    const g = fctx;
    // Continuous emitters.
    if (load > 0.25 && st().running) {
      const n = Math.round(load * (2 + sp * 4));
      // Two exhausts at the ends of the speed arc, blasting outwards so the readout stays visible.
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1, ex = gx + side * gr * 0.72, ey = gy + gr * 0.72;
        flame(ex, ey, side * rnd(120, 320) * (0.6 + load), rnd(60, 260) * (0.6 + load), rnd(8, 18) * (0.6 + load));
      }
    }
    if (brake > 0.2) {
      const n = Math.round(brake * 6);
      for (let i = 0; i < n; i++) spark(rnd(0, W), H - 4, rnd(-500, 500), -rnd(100, 500) * brake, rnd(0, 40), rnd(0.25, 0.6));
    }
    if (!frontDirty && !parts.length) return;
    g.clearRect(0, 0, W, H);
    frontDirty = parts.length > 0;
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.delay > 0) { p.delay -= dt; continue; }
      if (p.life <= 0) {
        if (p.k === 3) explode(p);
        parts.splice(i, 1); continue;
      }
      const f = p.life / p.max;
      if (p.k === 0) { // spark
        p.vy += 900 * dt; p.vx *= 1 - dt * 1.5;
        const x0 = p.x, y0 = p.y;
        p.x += p.vx * dt; p.y += p.vy * dt;
        g.strokeStyle = `hsla(${p.h},100%,${60 + f * 25}%,${f})`;
        g.lineWidth = p.s;
        g.beginPath(); g.moveTo(x0 - p.vx * 0.02, y0 - p.vy * 0.02); g.lineTo(p.x, p.y); g.stroke();
      } else if (p.k === 1) { // flame
        p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 1 - dt * 2;
        const r = p.s * (0.4 + f);
        g.fillStyle = `hsla(${p.h - (1 - f) * 20},100%,${50 + f * 20}%,${f * 0.7})`;
        g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); g.fill();
      } else if (p.k === 2) { // shockwave ring
        const r = gr * (0.3 + (1 - f) * 2.4);
        g.strokeStyle = `hsla(${p.h},100%,65%,${f})`;
        g.lineWidth = p.s * f + 1;
        g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); g.stroke();
      } else if (p.k === 3) { // firework rocket
        const x0 = p.x, y0 = p.y;
        p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 600 * dt;
        g.strokeStyle = `hsla(${p.h},100%,75%,0.9)`;
        g.lineWidth = 3;
        g.beginPath(); g.moveTo(x0, y0 + 14); g.lineTo(p.x, p.y); g.stroke();
        if (p.y <= p.ty || p.vy > -60) { explode(p); parts.splice(i, 1); }
      }
    }
    g.globalCompositeOperation = 'source-over';
  }

  function explode(p) {
    const n = 46;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, v = rnd(250, 480);
      spark(p.x, p.y, Math.cos(a) * v, Math.sin(a) * v, p.h + rnd(-20, 20), rnd(0.8, 1.4));
    }
    ring(p.x, p.y, 0.5, 6);
  }

  function goLite() {
    lite = true;
    DPR = Math.min(DPR, 0.75);
    MAX_BACK = 120; MAX_FRONT = 200; BEAMS = 3;
    stars.length = 80;
    confetti.length = Math.min(confetti.length, MAX_BACK);
    resize();
  }

  // Bounce animations speed up with the car.
  function setRate(r) {
    if (!document.getAnimations || Math.abs(r - lastRate) < 0.08) return;
    lastRate = r;
    document.getAnimations().forEach(a => {
      const n = a.animationName || '';
      if (n === 'party-bounce' || n === 'party-wave') a.playbackRate = r;
    });
  }

  // ---------- main loop ----------
  function tick(t) {
    raf = requestAnimationFrame(tick);
    const raw = (t - last) / 1000;
    const dt = clamp(raw, 0.001, 0.05);
    last = t;
    if (!parked()) { if (!paused) pauseShow(); return; }
    if (paused) resumeShow();
    T += dt;
    // If the car's browser can't keep up (under ~40 fps for two seconds), drop to a lighter show.
    if (!lite && raw > 0.025 && raw < 0.5) { if ((slowTime += dt) > 2) goLite(); } else slowTime = Math.max(0, slowTime - dt * 0.5);
    const s = st();
    const speed = s.speed || 0, load = s.load || 0, brake = s.brake || 0;
    const sp = clamp(speed / 160, 0, 1.4);

    if (++layoutAge > 30) { layoutAge = 0; measureGauge(); }
    listen(dt);
    cooldown -= dt;

    // Lift-off: a good pull on the accelerator, then letting go.
    if (load > 0.55) pullTime += dt;
    else if (load < 0.3) {
      if (pullTime > 0.25 && s.running) boom(clamp(0.6 + pullTime * 0.25, 0.6, 1.4), 'liftoff');
      pullTime = 0;
    }
    // Speed milestones on the way up.
    for (const m of MILESTONES) if (prevSpeed < m && speed >= m) milestone(m);
    prevSpeed = speed;

    hue += dt * (18 + speed * 2.2) * (1 + bass);
    beamAngle += dt * (0.35 + sp * 3.2);
    shake *= Math.exp(-dt * 7);
    flash *= Math.exp(-dt * 9);
    bassKick *= Math.exp(-dt * 6);

    drawBack(dt, speed, sp, load, brake);
    drawFront(dt, sp, load, brake);

    // Page wobble and shake.
    const rumble = sp * 2.2 + shake;
    const dx = rnd(-1, 1) * rumble, dy = rnd(-1, 1) * rumble;
    const tilt = Math.sin(T * (1.5 + sp * 5)) * (1 + sp * 3);
    if (calm.matches) { shake = 0; flash = 0; } // "Reduce motion": no shaking, wobbling or flashing
    else driveEl.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) rotate(${tilt.toFixed(2)}deg)`;
    const pulse = 1 + bass * 0.07 + bassKick * 0.08;
    if (!calm.matches) $('gauge').style.transform = html.classList.contains('hyper') ? '' : `scale(${pulse.toFixed(3)})`;
    if (!calm.matches) $('speed').style.transform = `scale(${(1 + level * 0.6 + bassKick * 0.15).toFixed(3)}) rotate(${(Math.sin(T * 7) * sp * 4).toFixed(2)}deg)`;
    $('speed').style.fill = `hsl(${(hue + 180) % 360},100%,75%)`;
    const grad = $('partyGrad');
    if (grad) grad.setAttribute('gradientTransform', `rotate(${((hue * 2) % 360).toFixed(1)} 200 200)`);
    if (!calm.matches) $('packs').style.transform = `translateX(${(Math.sin(T * (2 + sp * 6)) * sp * 6).toFixed(1)}px)`;

    flashEl.style.opacity = flash.toFixed(3);
    brakeEl.style.opacity = clamp(brake * 1.2 + (brake > 0.3 ? Math.sin(T * 14) * 0.15 : 0), 0, 1).toFixed(3);
    hypeEl.style.opacity = clamp((speed - 100) / 60, 0, 1).toFixed(3);
    html.classList.toggle('hyper', speed > 120);

    if ((rateAge += dt) > 0.3) { rateAge = 0; setRate(0.8 + sp * 2.2); }
  }

  if (localStorage.getItem('ct.party') === 'on') setParty(true);
  window.CabinTonesParty = { set: setParty, stats, get lite() { return lite; }, get on() { return on; } };
})();
