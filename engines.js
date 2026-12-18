// CabinTones engine packs: tractor, V12 race car, turbo four and vintage car.
//
// These sound organic because they are built from individual combustion pulses,
// not steady oscillators. For each engine we render a few seconds of firing
// pulses into a looping buffer. Every pulse has its own small timing and
// strength wobble, and every cylinder is slightly different, just like a real
// engine. The buffer is then played faster or slower to follow the RPM, and run
// through fixed exhaust and body resonances that do not move with pitch.
//
// Three buffers per engine stay in perfect sync: "on" (under load), "off"
// (light throttle or idle) and "crackle" (overrun pops). We crossfade them by
// throttle. A small gearbox model turns speed into RPM, with shifts.

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const set = (p, v, now, t = 0.05) => p.setTargetAtTime(v, now, t);

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const gauss = r => (r() + r() + r() - 1.5) / 0.5; // cheap bell curve, about -3..3

  // ---------- pulse rendering ----------

  function makeEvents(spec, cycleLen, r) {
    const ev = [];
    const perCycle = spec.firing.length;
    const interval = cycleLen / perCycle;
    for (let c = 0; c < spec.cycles; c++) {
      spec.firing.forEach((deg, k) => {
        let amp = spec.cylAmp[k % spec.cylAmp.length] * (1 + spec.jitterA * gauss(r));
        if (spec.misfire && r() < spec.misfire) amp *= 0.12;
        ev.push({
          t: (c * 720 + deg) / 720 * cycleLen + spec.jitterT * interval * gauss(r),
          amp: Math.max(0, amp),
          detune: 1 + 0.04 * gauss(r),
          phase: r() * 0.6,
          pop: r(),        // used by the crackle layer
          popAt: r(),
        });
      });
    }
    return ev;
  }

  function addPulse(d, N, sr, start, amp, p, r, detune, phase) {
    const lobe = p.lobe;
    const maxDec = Math.max(lobe.dec, ...(p.rings || []).map(x => x.dec), (p.noise || {}).dec || 0);
    const len = Math.min(Math.round(sr * maxDec * 6), N);
    const i0 = Math.floor(start);
    // lobe: fast rise, exponential fall (the blow-down when the exhaust valve opens)
    const aAtt = Math.exp(-1 / (sr * lobe.att)), aDec = Math.exp(-1 / (sr * lobe.dec));
    let att = 1, dec = 1;
    const rings = (p.rings || []).map(x => ({ w: 2 * Math.PI * x.f * detune / sr, k: Math.exp(-1 / (sr * x.dec)), a: x.amp, e: 1 }));
    const nz = p.noise, nDec = nz ? Math.exp(-1 / (sr * nz.dec)) : 0;
    let nEnv = 1, nState = 0;
    const kn = p.knock, kDec = kn ? Math.exp(-1 / (sr * kn.dec)) : 0;
    let kEnv = 1, kPrev = 0;
    for (let j = 0; j < len; j++) {
      let v = lobe.amp * (1 - att) * dec;
      att *= aAtt; dec *= aDec;
      for (let q = 0; q < rings.length; q++) {
        const g = rings[q];
        v += g.a * g.e * Math.sin(g.w * j + phase * 6.283);
        g.e *= g.k;
      }
      if (nz) { nState += nz.lp * ((r() * 2 - 1) - nState); v += nz.amp * nEnv * nState * 3; nEnv *= nDec; }
      if (kn) { const w = r() * 2 - 1; v += kn.amp * kEnv * (w - kPrev); kPrev = w; kEnv *= kDec; }
      d[(i0 + j) % N] += amp * v;
    }
  }

  function addPop(d, N, sr, start, amp, dec, r) {
    const len = Math.round(sr * dec * 7);
    const k = Math.exp(-1 / (sr * dec));
    let e = 1, lp = 0;
    const i0 = Math.floor(start);
    for (let j = 0; j < len; j++) {
      lp += 0.5 * ((r() * 2 - 1) - lp);
      d[(i0 + j) % N] += amp * e * (lp * 2 + (j < sr * 0.0006 ? 1 : 0));
      e *= k;
    }
  }

  // Rendering takes a few hundred ms for the bigger engines, so it runs in slices
  // and gives the page back between them instead of freezing it.
  const breather = () => new Promise(r => setTimeout(r, 0));
  async function renderBuffers(ctx, spec) {
    const sr = ctx.sampleRate;
    const cycleLen = Math.round(sr * 120 / spec.baseRpm);
    const N = cycleLen * spec.cycles;
    const events = makeEvents(spec, cycleLen, mulberry32(spec.seed));
    const out = {};
    let norm = 0;
    for (const mode of ['on', 'off', 'crackle']) {
      const p = spec[mode];
      if (!p) continue;
      const d = new Float32Array(N);
      const r = mulberry32(spec.seed * 7 + mode.length);
      let sliceStart = performance.now();
      for (const e of events) {
        if (performance.now() - sliceStart > 12) { await breather(); sliceStart = performance.now(); }
        const start = ((e.t % N) + N) % N;
        if (mode === 'crackle') {
          if (e.pop < p.prob) addPop(d, N, sr, start + e.popAt * cycleLen / spec.firing.length * 2, p.amp * (0.4 + e.popAt), p.dec, r);
          continue;
        }
        addPulse(d, N, sr, start, e.amp, p, r, e.detune, e.phase);
        if (spec.ticks) spec.ticks.forEach(t => addPop(d, N, sr, start + t.at * cycleLen / 720, t.amp * (0.6 + 0.8 * r()), t.dec, r));
      }
      let mean = 0; for (let i = 0; i < N; i++) mean += d[i]; mean /= N;
      let peak = 0; for (let i = 0; i < N; i++) { d[i] -= mean; peak = Math.max(peak, Math.abs(d[i])); }
      if (mode === 'on') norm = 0.9 / (peak || 1);
      const scale = mode === 'crackle' ? 0.9 / (peak || 1) : norm;
      for (let i = 0; i < N; i++) d[i] *= scale;
      const b = ctx.createBuffer(1, N, sr);
      b.getChannelData(0).set(d);
      out[mode] = b;
    }
    return out;
  }

  // Returns a promise of the buffers; each engine is rendered once per audio context.
  function getBuffers(ctx, spec) {
    ctx.__ctEngines = ctx.__ctEngines || {};
    return ctx.__ctEngines[spec.id] || (ctx.__ctEngines[spec.id] = renderBuffers(ctx, spec));
  }

  // ---------- small helpers ----------

  function node(ctx, type, opts) {
    const n = type === 'gain' ? ctx.createGain() : ctx.createBiquadFilter();
    if (type !== 'gain') { n.type = type; }
    for (const k in opts) n[k].value = opts[k];
    return n;
  }
  function noiseSrc(ctx, seconds = 2, seed = 5) {
    const r = mulberry32(seed);
    const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
    const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.start();
    return s;
  }
  function sine(ctx, f, type = 'sine') { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.start(); return o; }
  function stopAll(list) { list.forEach(n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }); }
  function saturator(ctx, k) {
    const s = ctx.createWaveShaper(), c = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) { const x = i / 1024 - 1; c[i] = Math.tanh(x * k) / Math.tanh(k); }
    s.curve = c; s.oversample = '2x';
    return s;
  }

  // Short metallic rattles (loose panels, tappets). Returns trigger(time, amp).
  function rattler(ctx, dest, freq, q, seed) {
    const r = mulberry32(seed);
    const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.05), ctx.sampleRate);
    const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (r() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.006));
    return function (t, amp) {
      const s = ctx.createBufferSource(); s.buffer = b;
      s.playbackRate.value = 0.8 + r() * 0.5;
      const f = node(ctx, 'bandpass', { frequency: freq * (0.85 + r() * 0.3), Q: q });
      const g = node(ctx, 'gain', { gain: amp });
      s.connect(f); f.connect(g); g.connect(dest);
      s.start(t);
      s.onended = () => g.disconnect();
    };
  }

  // ---------- lift-off pops and bangs ----------

  // Pre-renders a handful of different bangs: a sharp crack, a burst of hot
  // noise and a low "thump" that drops in pitch, roughened by saturation.
  function renderBangs(ctx, o, seed) {
    const sr = ctx.sampleRate, r = mulberry32(seed), out = [];
    for (let v = 0; v < 8; v++) {
      const len = Math.round(sr * 0.25), b = ctx.createBuffer(1, len, sr), d = b.getChannelData(0);
      const nDec = (o.crack || 0.012) * (0.6 + r() * 0.9), tDec = (o.thumpDec || 0.05) * (0.7 + r() * 0.6);
      const f0 = (o.thump || 110) * (0.8 + r() * 0.4);
      let ph = 0, lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        lp += (o.bright || 0.6) * ((r() * 2 - 1) - lp);
        const crack = (i < sr * 0.0007 ? 1 : 0) + lp * 1.6 * Math.exp(-t / nDec);
        ph += 2 * Math.PI * f0 * (0.45 + 0.55 * Math.exp(-t / 0.02)) / sr;
        const thump = Math.sin(ph) * Math.exp(-t / tDec) * (o.thumpAmt || 0.8);
        d[i] = Math.tanh((crack + thump) * 2.2);
      }
      out.push(b);
    }
    return out;
  }

  function popper(ctx, dest, o) {
    const key = '__ctBangs' + o.seed;
    const bangs = ctx[key] || (ctx[key] = renderBangs(ctx, o, o.seed));
    const bus = node(ctx, 'gain', { gain: o.level }); bus.connect(dest);
    const tone = node(ctx, 'peaking', { frequency: o.body || 400, Q: 1, gain: 5 }); tone.connect(bus);
    return {
      // amt ~0.5..1.4: longer, harder pulls give more and louder bangs.
      fire(t, amt) {
        const n = Math.round(o.count[0] + (o.count[1] - o.count[0]) * clamp(amt - 0.4, 0, 1) + Math.random() * 2);
        let when = t;
        for (let i = 0; i < n; i++) {
          const src = ctx.createBufferSource(); src.buffer = bangs[Math.floor(Math.random() * bangs.length)];
          src.playbackRate.value = 0.85 + Math.random() * 0.35;
          const late = i / Math.max(1, n - 1);
          const loud = amt * (Math.random() < 0.25 ? 1.3 : 0.55 + Math.random() * 0.45) * (1 - late * 0.55);
          const g = node(ctx, 'gain', { gain: loud });
          src.connect(g); g.connect(tone); src.start(when);
          src.onended = () => g.disconnect();
          // irregular rhythm: quick "brap-brap" clusters with gaps between
          when += Math.random() < 0.35 ? 0.025 + Math.random() * 0.03 : o.gap[0] + Math.random() * (o.gap[1] - o.gap[0]);
        }
      },
      stop() { try { bus.disconnect(); } catch (e) {} }
    };
  }

  // ---------- the generic engine ----------

  function buildEngine(ctx, out, spec) {
    const bus = node(ctx, 'gain', { gain: spec.level }); bus.connect(out);
    const env = node(ctx, 'gain', { gain: 0 });
    const pre = node(ctx, 'gain', { gain: 1 });
    const drive = node(ctx, 'gain', { gain: spec.drive });
    const shaper = saturator(ctx, 2);
    const post = node(ctx, 'gain', { gain: 1 / spec.drive });
    const hp = node(ctx, 'highpass', { frequency: spec.hp, Q: 0.7 });
    const tone = node(ctx, 'lowpass', { frequency: 2000, Q: 0.8 });
    const formants = spec.formants.map(f => node(ctx, 'peaking', { frequency: f[0], Q: f[1], gain: f[2] }));
    [pre, drive, shaper, post, hp, tone, ...formants, env, bus].reduce((a, b) => (a.connect(b), b));

    // The loops start once they are rendered (instantly if this engine was picked before).
    const srcs = {}, mix = {};
    let stopped = false, rpmNow = spec.idle;
    getBuffers(ctx, spec).then(bufs => {
      if (stopped) return;
      const when = ctx.currentTime + 0.03;
      for (const k in bufs) {
        const s = ctx.createBufferSource(); s.buffer = bufs[k]; s.loop = true;
        s.playbackRate.value = rpmNow / spec.baseRpm;
        mix[k] = node(ctx, 'gain', { gain: 0 });
        s.connect(mix[k]); mix[k].connect(pre);
        s.start(when);
        srcs[k] = s;
      }
      env.gain.setTargetAtTime(1, when, 0.3); // gentle start, like turning the key
    });

    const extras = spec.extras ? spec.extras(ctx, bus) : null;
    const pops = spec.pops ? popper(ctx, out, spec.pops) : null;
    let pullStart = null, prevLoad = 0;
    const st = { rpm: spec.idle, gear: 0, lastShift: -9, cutUntil: 0, blipUntil: 0, lastNow: null, wander: 0, wTarget: 0, thr: 0 };
    const wheelRpm = (speed, g) => speed / spec.gears[g] * 1000;

    return {
      update(s) {
        const now = s.now;
        const dt = st.lastNow == null ? 0.016 : clamp(now - st.lastNow, 0, 0.1);
        st.lastNow = now;
        let thr = clamp(s.load, 0, 1);

        // Gearbox: pick a gear, shift up when revs are high, down when low.
        let g = st.gear, shifted = 0;
        if (s.speed < 1.5) g = 0;
        else if (now - st.lastShift > spec.shiftGap) {
          const up = spec.upLow + thr * (spec.upHigh - spec.upLow);
          if (g < spec.gears.length - 1 && wheelRpm(s.speed, g) > up && wheelRpm(s.speed, g + 1) > spec.down * 1.12) { g++; shifted = 1; }
          else if (g > 0 && wheelRpm(s.speed, g) < spec.down && wheelRpm(s.speed, g - 1) < spec.upHigh) { g--; shifted = -1; }
        }
        if (shifted) {
          st.lastShift = now;
          if (shifted > 0) st.cutUntil = now + spec.cut;
          if (shifted < 0 && spec.blip && s.load < 0.3) st.blipUntil = now + spec.blip;
        }
        st.gear = g;

        let target = wheelRpm(s.speed, g);
        if (g === 0) target = Math.max(target, spec.idle + thr * spec.launch);
        target = Math.max(target, spec.idle);
        const cutting = now < st.cutUntil, blipping = now < st.blipUntil;
        if (cutting) thr = 0;
        if (blipping) { thr = 0.9; target *= 1.08; }
        target = Math.min(target, spec.maxRpm * (1 + 0.02 * Math.sin(now * 37))); // limiter flutter
        const tau = cutting || blipping ? spec.tauShift : target > st.rpm ? spec.tauUp : spec.tauDown;
        st.rpm += (target - st.rpm) * (1 - Math.exp(-dt / tau));

        // Idle hunting and general unsteadiness: a slow random walk.
        if (Math.random() < dt * 4) st.wTarget = Math.random() * 2 - 1;
        st.wander += (st.wTarget - st.wander) * (1 - Math.exp(-dt / 0.35));
        const idleness = clamp(1 - (st.rpm - spec.idle) / (spec.idle * 1.5), 0, 1);
        const rpm = st.rpm * (1 + st.wander * spec.wobble * (0.35 + 0.65 * idleness));

        // Throttle smoothing (a real throttle body is not instant).
        st.thr += (thr - st.thr) * (1 - Math.exp(-dt / (cutting ? 0.015 : 0.06)));
        const th = st.thr;
        const rn = clamp((rpm - spec.idle) / (spec.maxRpm - spec.idle), 0, 1);

        const pb = rpm / spec.baseRpm;
        rpmNow = rpm;
        for (const k in srcs) set(srcs[k].playbackRate, pb, now, 0.02);
        if (mix.on) set(mix.on.gain, Math.sqrt(th) * 1.0, now, 0.03);
        if (mix.off) set(mix.off.gain, Math.sqrt(1 - th) * spec.offLevel, now, 0.03);
        const overrun = th < 0.1 && s.speed > 8 ? clamp((rn - 0.15) * 2.2, 0, 1) : 0;
        if (mix.crackle) set(mix.crackle.gain, ((window.CabinTonesSettings || {}).pops === false ? 0 : 1) * overrun * spec.crackleLevel * (cutting ? 1.6 : 1), now, 0.05);

        set(tone.frequency, Math.min(18000, spec.toneBase + rpm * spec.toneRpm + th * spec.toneLoad), now);
        set(drive.gain, spec.drive * (0.7 + 0.8 * th), now);
        if (srcs.on) set(env.gain, (0.55 + 0.45 * rn) * (0.75 + 0.25 * th) * (cutting ? 0.7 : 1), now, 0.04);

        // Lift-off: after a pull, letting go of the throttle sets off a string of
        // exhaust pops and bangs (and the blow-off valve on turbo packs).
        let lifted = 0;
        if (s.load > 0.5) { if (pullStart == null) pullStart = now; }
        else if (s.load < 0.2 && prevLoad >= 0.2 && pullStart != null) {
          const pull = now - pullStart;
          if (pull > 0.25) lifted = clamp(0.45 + pull / 3 + rn * 0.5, 0.5, 1.4);
          pullStart = null;
        }
        if (s.load < 0.2 && s.load >= 0) { if (prevLoad < 0.2) pullStart = null; }
        prevLoad = s.load;
        const popsOn = (window.CabinTonesSettings || {}).pops !== false; // user's Pops switch
        if (lifted && pops && popsOn) pops.fire(now + 0.04, lifted);
        // Quickshifter / flat-shift: a quick crackle on every upshift under load.
        if (spec.shiftPops && pops && popsOn && shifted > 0 && s.load > 0.5) pops.fire(now + 0.01, spec.shiftPops);
        if (extras) extras.update(s, { rpm, rn, th, gear: g, shifted, cutting, overrun, now, dt, lifted });
        this.gear = g + 1;
        return { gear: g + 1, rpm: Math.round(rpm) };
      },
      gear: 1,
      stop() {
        stopped = true;
        stopAll([...Object.values(srcs), bus]);
        if (pops) pops.stop();
        if (extras) extras.stop();
      }
    };
  }

  // ---------- the four engines ----------

  const engines = [];

  // Farm tractor: three-cylinder diesel. Slow, lumpy chug, injector clatter,
  // a governor that hunts at idle, gear whine and a rattling bonnet.
  engines.push({
    id: 'tractor', name: 'Farm tractor', desc: 'Diesel chug and clatter',
    spec: {
      seed: 11, baseRpm: 1400, cycles: 40,
      firing: [0, 240, 480], cylAmp: [1, 0.84, 0.93], jitterT: 0.018, jitterA: 0.12,
      on: { lobe: { amp: 1, att: 0.0015, dec: 0.016 },
            rings: [{ f: 92, dec: 0.03, amp: 0.7 }, { f: 360, dec: 0.008, amp: 0.35 }],
            noise: { amp: 0.4, dec: 0.012, lp: 0.25 }, knock: { amp: 0.6, dec: 0.0008 } },
      off: { lobe: { amp: 0.55, att: 0.002, dec: 0.013 },
             rings: [{ f: 92, dec: 0.026, amp: 0.45 }, { f: 360, dec: 0.006, amp: 0.2 }],
             noise: { amp: 0.25, dec: 0.01, lp: 0.25 }, knock: { amp: 0.55, dec: 0.0008 } },
      idle: 760, maxRpm: 2350, launch: 500, gears: [3, 3.65, 4.43, 5.39, 6.55, 7.96, 9.67, 11.76, 14.29, 17.37, 21.11, 25.66, 31.19, 37.91, 46.07, 56], // 16 speeds, like a real farm tractor
      upLow: 1500, upHigh: 2150, down: 1050, shiftGap: 0.9, cut: 0.35, blip: 0,
      tauUp: 0.35, tauDown: 0.4, tauShift: 0.25, wobble: 0.03,
      offLevel: 1.25, level: 0.75, drive: 1.6, hp: 35,
      toneBase: 500, toneRpm: 0.7, toneLoad: 1800,
      formants: [[130, 1.1, 5], [620, 1.8, 3], [2400, 2, -4]],
      pops: { seed: 3, level: 0.5, count: [2, 5], gap: [0.12, 0.3], thump: 70, thumpDec: 0.07, crack: 0.015, bright: 0.4, body: 250 },
      extras: (ctx, bus) => farmKit(ctx, bus, 1)
    }
  });

  // Turbo tractor: a big modern six-cylinder turbodiesel. Deeper and smoother
  // than the little three, with a loud turbo whistle that builds as you pull,
  // and a pulling-tractor style big "PSSHH" blow-off plus exhaust pops and
  // bangs when you lift after accelerating.
  engines.push({
    id: 'turbotractor', name: 'Turbo tractor', desc: 'Turbo whistle, blow-off and pops',
    spec: {
      seed: 19, baseRpm: 1500, cycles: 30,
      firing: [0, 120, 240, 360, 480, 600], cylAmp: [1, 0.9, 0.96, 0.87, 0.98, 0.92], jitterT: 0.012, jitterA: 0.1,
      on: { lobe: { amp: 1, att: 0.0012, dec: 0.011 },
            rings: [{ f: 78, dec: 0.035, amp: 0.8 }, { f: 300, dec: 0.008, amp: 0.4 }],
            noise: { amp: 0.5, dec: 0.01, lp: 0.2 }, knock: { amp: 0.45, dec: 0.0007 } },
      off: { lobe: { amp: 0.5, att: 0.0015, dec: 0.009 },
             rings: [{ f: 78, dec: 0.028, amp: 0.45 }, { f: 300, dec: 0.006, amp: 0.2 }],
             noise: { amp: 0.25, dec: 0.008, lp: 0.2 }, knock: { amp: 0.5, dec: 0.0007 } },
      crackle: { prob: 0.12, amp: 1, dec: 0.006 },
      idle: 800, maxRpm: 2300, launch: 550, // 40 speeds: silly, but big tractors really do have dozens of gears.
      gears: [2, 2.18, 2.37, 2.58, 2.81, 3.07, 3.34, 3.64, 3.96, 4.32, 4.7, 5.12, 5.58, 6.07, 6.61, 7.2, 7.85, 8.55, 9.31, 10.14, 11.04, 12.03, 13.1, 14.27, 15.54, 16.93, 18.44, 20.09, 21.88, 23.83, 25.96, 28.27, 30.79, 33.54, 36.53, 39.79, 43.34, 47.2, 51.41, 56],
      upLow: 1500, upHigh: 2100, down: 1100, shiftGap: 0.35, cut: 0.2, blip: 0,
      tauUp: 0.3, tauDown: 0.45, tauShift: 0.22, wobble: 0.02,
      offLevel: 1.15, crackleLevel: 0.75, level: 0.75, drive: 1.7, hp: 30,
      toneBase: 450, toneRpm: 0.6, toneLoad: 1600,
      formants: [[110, 1, 5], [480, 1.6, 3], [2600, 2, -4]],
      pops: { seed: 4, level: 0.9, count: [5, 12], gap: [0.07, 0.22], thump: 75, thumpDec: 0.08, crack: 0.02, bright: 0.45, body: 300 },
      extras: (ctx, bus) => combine(
        farmKit(ctx, bus, 0.7),
        turboKit(ctx, bus, { onset: 1000, span: 900, lagUp: 1.1, lagDown: 0.9, f0: 2400, f1: 7200, whistle: 0.035, hiss: 0.07, bov: true, bovFreq: 1700, bovLevel: 0.65 })
      )
    }
  });

  // V12 race car: twelve cylinders firing every 60 degrees, screaming to 18,000 rpm,
  // with an eight-speed seamless gearbox, rev-matching blips and overrun crackle.
  engines.push({
    id: 'v12', name: 'V12 race car', desc: 'Formula-style scream to 18k',
    spec: {
      seed: 23, baseRpm: 11000, cycles: 180,
      firing: [0, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660],
      cylAmp: [1, 0.9, 0.97, 0.88, 1.03, 0.92, 0.99, 0.9, 0.96, 0.87, 1.02, 0.91],
      jitterT: 0.01, jitterA: 0.08,
      on: { lobe: { amp: 1, att: 0.00012, dec: 0.0011 },
            rings: [{ f: 2500, dec: 0.0014, amp: 0.55 }, { f: 5200, dec: 0.0007, amp: 0.25 }],
            noise: { amp: 0.3, dec: 0.001, lp: 0.6 } },
      off: { lobe: { amp: 0.35, att: 0.0002, dec: 0.0009 },
             rings: [{ f: 2500, dec: 0.0011, amp: 0.25 }],
             noise: { amp: 0.45, dec: 0.0012, lp: 0.5 } },
      crackle: { prob: 0.006, amp: 1, dec: 0.0025 },
      idle: 4600, maxRpm: 18000, launch: 6500,
      gears: [1.3, 1.81, 2.51, 3.49, 4.85, 6.75, 9.38, 13.0],
      upLow: 11500, upHigh: 17200, down: 7400, shiftGap: 0.18, cut: 0.035, blip: 0.09,
      tauUp: 0.08, tauDown: 0.18, tauShift: 0.03, wobble: 0.005,
      offLevel: 0.95, crackleLevel: 0.55, level: 0.6, drive: 1.4, hp: 140,
      toneBase: 2500, toneRpm: 0.55, toneLoad: 4500,
      formants: [[1300, 1.2, 3], [3400, 1.6, 3], [7000, 1, -3]],
      pops: { seed: 5, level: 0.6, count: [8, 18], gap: [0.03, 0.1], thump: 160, thumpDec: 0.025, crack: 0.008, bright: 0.8, body: 900 },
      extras(ctx, bus) {
        const whine = sine(ctx, 1000); const wG = node(ctx, 'gain', { gain: 0 }); whine.connect(wG); wG.connect(bus);
        const air = noiseSrc(ctx, 2, 9); const aF = node(ctx, 'bandpass', { frequency: 700, Q: 0.6 }); const aG = node(ctx, 'gain', { gain: 0 });
        air.connect(aF); aF.connect(aG); aG.connect(bus);
        return {
          update(s, e) {
            set(whine.frequency, 300 + s.speed * 30, e.now, 0.05);
            set(wG.gain, clamp(s.speed / 60, 0, 1) * (e.th > 0.3 ? 0.006 : 0.012), e.now);
            set(aG.gain, e.th * e.rn * 0.06, e.now, 0.08); // airbox intake roar
            set(aF.frequency, 500 + e.rpm * 0.12, e.now);
          },
          stop() { stopAll([whine, air, wG, aG]); }
        };
      }
    }
  });

  // Japanese turbo four: buzzy inline-four with a sport exhaust, a turbo that
  // spools up with a whistle, and a fluttering blow-off valve when you lift.
  engines.push({
    id: 'turbo', name: 'Turbo four', desc: 'JDM spool and blow-off',
    spec: {
      seed: 37, baseRpm: 3500, cycles: 80,
      firing: [0, 180, 360, 540], cylAmp: [1, 0.92, 0.97, 0.9], jitterT: 0.012, jitterA: 0.09,
      on: { lobe: { amp: 1, att: 0.0004, dec: 0.0042 },
            rings: [{ f: 430, dec: 0.006, amp: 0.55 }, { f: 1500, dec: 0.002, amp: 0.4 }],
            noise: { amp: 0.4, dec: 0.004, lp: 0.45 } },
      off: { lobe: { amp: 0.42, att: 0.0005, dec: 0.0035 },
             rings: [{ f: 430, dec: 0.005, amp: 0.3 }, { f: 1500, dec: 0.0015, amp: 0.12 }],
             noise: { amp: 0.35, dec: 0.003, lp: 0.4 } },
      crackle: { prob: 0.05, amp: 1, dec: 0.004 },
      idle: 880, maxRpm: 7800, launch: 2200, gears: [7.5, 12.5, 18, 24, 30, 36],
      upLow: 2900, upHigh: 7300, down: 1500, shiftGap: 0.5, cut: 0.22, blip: 0.13,
      tauUp: 0.12, tauDown: 0.22, tauShift: 0.07, wobble: 0.008,
      offLevel: 1.2, crackleLevel: 0.45, level: 0.8, drive: 1.8, hp: 60,
      toneBase: 900, toneRpm: 0.6, toneLoad: 3500,
      formants: [[340, 1.3, 4], [1700, 2, 3], [4200, 1.2, -2]],
      pops: { seed: 6, level: 0.85, count: [6, 14], gap: [0.05, 0.17], thump: 110, thumpDec: 0.05, crack: 0.014, bright: 0.65, body: 500 },
      extras: (ctx, bus) => turboKit(ctx, bus, { onset: 1800, span: 2600, lagUp: 0.6, lagDown: 0.18, f0: 1800, f1: 8000, whistle: 0.025, hiss: 0.05, bov: true, bovLevel: 0.55 })
    }
  });

  // Vintage car: a worn four-cylinder from the early 1900s. Low revs, loose
  // timing, the odd misfire, ticking tappets, a two-speed gearbox, a rattling
  // body, and an "awooga" horn when you floor it.
  engines.push({
    id: 'vintage', name: 'Vintage car', desc: 'Rattly 1910s four with horn',
    spec: {
      seed: 51, baseRpm: 900, cycles: 36,
      firing: [0, 180, 360, 540], cylAmp: [1, 0.78, 0.95, 0.7], jitterT: 0.045, jitterA: 0.22, misfire: 0.035,
      on: { lobe: { amp: 1, att: 0.002, dec: 0.02 },
            rings: [{ f: 150, dec: 0.025, amp: 0.55 }, { f: 720, dec: 0.009, amp: 0.4 }],
            noise: { amp: 0.3, dec: 0.012, lp: 0.3 } },
      off: { lobe: { amp: 0.55, att: 0.0025, dec: 0.017 },
             rings: [{ f: 150, dec: 0.02, amp: 0.35 }, { f: 720, dec: 0.007, amp: 0.25 }],
             noise: { amp: 0.22, dec: 0.01, lp: 0.3 } },
      ticks: [{ at: 90, amp: 0.09, dec: 0.0012 }, { at: 140, amp: 0.06, dec: 0.001 }],
      idle: 420, maxRpm: 1900, launch: 450, gears: [13, 36],
      upLow: 1100, upHigh: 1650, down: 650, shiftGap: 1.5, cut: 0.6, blip: 0,
      tauUp: 0.5, tauDown: 0.6, tauShift: 0.3, wobble: 0.05,
      offLevel: 1.3, level: 0.95, drive: 1.5, hp: 50,
      toneBase: 600, toneRpm: 0.9, toneLoad: 1200,
      formants: [[260, 2, 4], [1100, 3.5, 6], [3000, 1, -6]],
      pops: { seed: 7, level: 0.9, count: [1, 3], gap: [0.25, 0.6], thump: 90, thumpDec: 0.09, crack: 0.025, bright: 0.5, body: 350 },
      extras: vintageKit
    }
  });


  // ---------- round two: rotary, boxer, superbike, rally, monster truck ----------

  // Rotary: two rotors, a smooth buzzing "brap" that loves to rev to 9,000,
  // a lumpy idle from the porting, and famously loud flames and pops.
  engines.push({
    id: 'rotary', name: 'Rotary', desc: 'Buzzing brap and big flames',
    spec: {
      seed: 61, baseRpm: 5000, cycles: 120,
      firing: [0, 180, 360, 540], cylAmp: [1, 0.86], jitterT: 0.02, jitterA: 0.18,
      on: { lobe: { amp: 1, att: 0.0002, dec: 0.0022 },
            rings: [{ f: 900, dec: 0.003, amp: 0.6 }, { f: 2600, dec: 0.0012, amp: 0.4 }],
            noise: { amp: 0.55, dec: 0.0025, lp: 0.6 } },
      off: { lobe: { amp: 0.45, att: 0.0003, dec: 0.0018 },
             rings: [{ f: 900, dec: 0.0025, amp: 0.35 }], noise: { amp: 0.5, dec: 0.002, lp: 0.5 } },
      crackle: { prob: 0.09, amp: 1, dec: 0.004 },
      idle: 1000, maxRpm: 9200, launch: 3000, gears: [8, 13, 19, 25, 31],
      upLow: 3800, upHigh: 8800, down: 2200, shiftGap: 0.45, cut: 0.18, blip: 0.12,
      tauUp: 0.09, tauDown: 0.2, tauShift: 0.06, wobble: 0.035,
      offLevel: 1.2, crackleLevel: 0.7, level: 0.7, drive: 2.2, hp: 70,
      toneBase: 1200, toneRpm: 0.7, toneLoad: 4000,
      formants: [[500, 1.4, 4], [2000, 1.8, 4], [5000, 1, -3]],
      pops: { seed: 8, level: 1, count: [8, 18], gap: [0.04, 0.14], thump: 120, thumpDec: 0.04, crack: 0.012, bright: 0.75, body: 700 }
    }
  });

  // Flat-six boxer: the howling rear-engined sports car. Six evenly spaced
  // pulses, a hollow metallic wail to 9,000, a lightning dual-clutch gearbox.
  engines.push({
    id: 'boxer', name: 'Flat-six', desc: 'Howling boxer to 9,000',
    spec: {
      seed: 67, baseRpm: 5500, cycles: 110,
      firing: [0, 120, 240, 360, 480, 600], cylAmp: [1, 0.94, 0.98, 0.92, 1.02, 0.95], jitterT: 0.01, jitterA: 0.07,
      on: { lobe: { amp: 1, att: 0.00025, dec: 0.0018 },
            rings: [{ f: 1150, dec: 0.004, amp: 0.7 }, { f: 3300, dec: 0.0015, amp: 0.35 }],
            noise: { amp: 0.3, dec: 0.0015, lp: 0.5 } },
      off: { lobe: { amp: 0.4, att: 0.0003, dec: 0.0015 },
             rings: [{ f: 1150, dec: 0.003, amp: 0.35 }], noise: { amp: 0.35, dec: 0.0015, lp: 0.45 } },
      crackle: { prob: 0.02, amp: 1, dec: 0.003 },
      idle: 950, maxRpm: 9000, launch: 3200, gears: [6.5, 10, 14, 18.5, 23, 28, 34],
      upLow: 4200, upHigh: 8700, down: 2400, shiftGap: 0.2, cut: 0.05, blip: 0.1,
      tauUp: 0.08, tauDown: 0.18, tauShift: 0.04, wobble: 0.006,
      offLevel: 1.1, crackleLevel: 0.5, level: 0.65, drive: 1.6, hp: 90,
      toneBase: 1500, toneRpm: 0.7, toneLoad: 4500,
      formants: [[700, 1.2, 3], [2300, 1.4, 5], [6000, 1, -3]],
      pops: { seed: 9, level: 0.7, count: [4, 9], gap: [0.05, 0.16], thump: 130, thumpDec: 0.035, crack: 0.01, bright: 0.7, body: 800 },
      shiftPops: 0.45
    }
  });

  // Superbike: an inline-four screaming to 14,000 rpm, with a quickshifter
  // that crackles on every upshift and an auto-blipper on the way down.
  engines.push({
    id: 'superbike', name: 'Superbike', desc: 'Quickshifter pops to 14k',
    spec: {
      seed: 71, baseRpm: 8500, cycles: 160,
      firing: [0, 180, 360, 540], cylAmp: [1, 0.93, 0.98, 0.9], jitterT: 0.01, jitterA: 0.08,
      on: { lobe: { amp: 1, att: 0.00012, dec: 0.0012 },
            rings: [{ f: 1800, dec: 0.002, amp: 0.55 }, { f: 4200, dec: 0.0009, amp: 0.3 }],
            noise: { amp: 0.4, dec: 0.0012, lp: 0.6 } },
      off: { lobe: { amp: 0.4, att: 0.0002, dec: 0.001 },
             rings: [{ f: 1800, dec: 0.0015, amp: 0.25 }], noise: { amp: 0.4, dec: 0.001, lp: 0.5 } },
      crackle: { prob: 0.04, amp: 1, dec: 0.003 },
      idle: 1300, maxRpm: 14200, launch: 5000, gears: [5, 7.4, 9.4, 11.2, 12.8, 14.3],
      upLow: 7000, upHigh: 13800, down: 4500, shiftGap: 0.25, cut: 0.045, blip: 0.08,
      tauUp: 0.06, tauDown: 0.16, tauShift: 0.03, wobble: 0.008,
      offLevel: 1.1, crackleLevel: 0.55, level: 0.6, drive: 1.8, hp: 120,
      toneBase: 2200, toneRpm: 0.6, toneLoad: 5000,
      formants: [[1100, 1.2, 3], [3000, 1.6, 4], [8000, 1, -3]],
      pops: { seed: 10, level: 0.75, count: [5, 12], gap: [0.035, 0.12], thump: 150, thumpDec: 0.03, crack: 0.009, bright: 0.8, body: 1000 },
      shiftPops: 0.5,
      extras: (ctx, bus) => windKit(ctx, bus, 0.05)
    }
  });

  // Rally car: turbo four with anti-lag. Let go of the throttle and it keeps
  // banging and spitting to keep the turbo spinning. Straight-cut gear whine
  // and gravel crunching under the tyres.
  engines.push({
    id: 'rally', name: 'Rally car', desc: 'Anti-lag bangs and gravel',
    spec: {
      seed: 73, baseRpm: 4000, cycles: 90,
      firing: [0, 180, 360, 540], cylAmp: [1, 0.9, 0.96, 0.88], jitterT: 0.014, jitterA: 0.1,
      on: { lobe: { amp: 1, att: 0.0003, dec: 0.0035 },
            rings: [{ f: 520, dec: 0.005, amp: 0.55 }, { f: 1900, dec: 0.0018, amp: 0.45 }],
            noise: { amp: 0.5, dec: 0.0035, lp: 0.5 } },
      off: { lobe: { amp: 0.45, att: 0.0004, dec: 0.003 },
             rings: [{ f: 520, dec: 0.004, amp: 0.3 }], noise: { amp: 0.5, dec: 0.003, lp: 0.5 } },
      crackle: { prob: 0.22, amp: 1, dec: 0.005 }, // anti-lag: banging on every lift
      idle: 1100, maxRpm: 8000, launch: 3800, gears: [7, 10.5, 14.5, 19, 24, 29.5],
      upLow: 4500, upHigh: 7600, down: 3000, shiftGap: 0.3, cut: 0.07, blip: 0.1,
      tauUp: 0.09, tauDown: 0.2, tauShift: 0.04, wobble: 0.01,
      offLevel: 1.1, crackleLevel: 1.1, level: 0.7, drive: 2, hp: 70,
      toneBase: 1000, toneRpm: 0.6, toneLoad: 3500,
      formants: [[400, 1.3, 4], [1800, 1.8, 3], [4500, 1, -2]],
      pops: { seed: 11, level: 0.85, count: [12, 26], gap: [0.03, 0.11], thump: 100, thumpDec: 0.05, crack: 0.014, bright: 0.7, body: 550 },
      shiftPops: 0.55,
      extras: (ctx, bus) => combine(
        turboKit(ctx, bus, { onset: 1500, span: 2000, lagUp: 0.25, lagDown: 1.5, f0: 2200, f1: 8500, whistle: 0.03, hiss: 0.06, bov: false }),
        gravelKit(ctx, bus),
        gearWhineKit(ctx, bus, 34, 0.02)
      )
    }
  });

  // Monster truck: a huge supercharged V8. Lumpy cross-plane burble, the
  // screaming supercharger belt whine on top, big tyre roar and big bangs.
  engines.push({
    id: 'monster', name: 'Monster truck', desc: 'Supercharged V8 whine',
    spec: {
      seed: 79, baseRpm: 2600, cycles: 50,
      firing: [0, 90, 180, 270, 360, 450, 540, 630], cylAmp: [1, 0.72, 0.95, 0.8, 1.05, 0.7, 0.9, 0.82], jitterT: 0.018, jitterA: 0.12,
      on: { lobe: { amp: 1, att: 0.0008, dec: 0.006 },
            rings: [{ f: 160, dec: 0.012, amp: 0.8 }, { f: 520, dec: 0.004, amp: 0.4 }],
            noise: { amp: 0.45, dec: 0.006, lp: 0.3 } },
      off: { lobe: { amp: 0.5, att: 0.001, dec: 0.005 },
             rings: [{ f: 160, dec: 0.01, amp: 0.45 }], noise: { amp: 0.3, dec: 0.005, lp: 0.3 } },
      crackle: { prob: 0.05, amp: 1, dec: 0.006 },
      idle: 850, maxRpm: 6800, launch: 2600, gears: [10, 18, 27, 38],
      upLow: 3200, upHigh: 6200, down: 1800, shiftGap: 0.7, cut: 0.25, blip: 0.15,
      tauUp: 0.18, tauDown: 0.3, tauShift: 0.1, wobble: 0.02,
      offLevel: 1.2, crackleLevel: 0.6, level: 0.75, drive: 2, hp: 30,
      toneBase: 500, toneRpm: 0.5, toneLoad: 2500,
      formants: [[110, 1, 5], [380, 1.5, 3], [3000, 1, -4]],
      pops: { seed: 12, level: 0.85, count: [4, 10], gap: [0.08, 0.25], thump: 65, thumpDec: 0.09, crack: 0.02, bright: 0.45, body: 250 },
      extras: (ctx, bus) => combine(superchargerKit(ctx, bus), tyreKit(ctx, bus, 0.06))
    }
  });

  // ---------- round two: no gearbox, just drama ----------

  // Light cycle: a sci-fi electric racer. A thick detuned hum that climbs
  // with speed through a resonant filter, a pulsing shimmer, and echo.
  engines.push({
    id: 'lightcycle', name: 'Light cycle', desc: 'Sci-fi electric racer',
    create(ctx, out) {
      const bus = node(ctx, 'gain', { gain: 0.4 }); bus.connect(out);
      const echo = ctx.createDelay(1); echo.delayTime.value = 0.28;
      const fb = node(ctx, 'gain', { gain: 0.35 }), wet = node(ctx, 'gain', { gain: 0.3 });
      echo.connect(fb); fb.connect(echo); echo.connect(wet); wet.connect(bus);
      const flt = node(ctx, 'lowpass', { frequency: 800, Q: 9 });
      const trem = node(ctx, 'gain', { gain: 1 }), amp = node(ctx, 'gain', { gain: 0 });
      flt.connect(trem); trem.connect(amp); amp.connect(bus); amp.connect(echo);
      const oscs = [-9, 0, 9].map(d => { const o = sine(ctx, 70, 'sawtooth'); o.detune.value = d; o.connect(flt); return o; });
      const subO = sine(ctx, 35, 'sine'), subG = node(ctx, 'gain', { gain: 0.4 }); subO.connect(subG); subG.connect(amp);
      const hi = sine(ctx, 560, 'sine'), hiG = node(ctx, 'gain', { gain: 0 }); hi.connect(hiG); hiG.connect(bus); hiG.connect(echo);
      const lfo = sine(ctx, 6, 'sine'), lfoG = node(ctx, 'gain', { gain: 0.25 }); lfo.connect(lfoG); lfoG.connect(trem.gain);
      let lastSpeed = 0;
      return {
        update(s) {
          const k = s.speed / 100, f = 55 + s.speed * 2.2 + s.load * 20;
          oscs.forEach(o => set(o.frequency, f, s.now, 0.12));
          set(subO.frequency, f / 2, s.now, 0.12);
          set(hi.frequency, f * 8, s.now, 0.12);
          set(hiG.gain, 0.008 + k * 0.02 + s.load * 0.015, s.now);
          set(flt.frequency, 400 + k * 2500 + s.load * 3500, s.now, 0.08);
          set(lfo.frequency, 4 + s.speed / 6, s.now);
          const decel = clamp((lastSpeed - s.speed) * 20, 0, 1); lastSpeed = s.speed;
          set(amp.gain, 0.25 + k * 0.25 + s.load * 0.25 + decel * 0.1, s.now, 0.1);
        },
        stop() { stopAll([...oscs, subO, hi, lfo, bus, echo]); }
      };
    }
  });

  // Fighter jet: turbine whine and roar, an afterburner that lights with a
  // "whump" when you floor it, and a sonic boom as you pass 100 km/h. Above
  // 100 you have outrun your own sound, so the engine goes muffled.
  engines.push({
    id: 'fighter', name: 'Fighter jet', desc: 'Afterburner, sonic boom at 100',
    create(ctx, out) {
      const bus = node(ctx, 'gain', { gain: 1 }); bus.connect(out);
      const muffle = node(ctx, 'lowpass', { frequency: 18000, Q: 0.7 }); muffle.connect(bus);
      const w1 = sine(ctx, 900), w2 = sine(ctx, 1800, 'triangle');
      const wG = node(ctx, 'gain', { gain: 0 }), w2G = node(ctx, 'gain', { gain: 0.3 });
      w1.connect(wG); w2.connect(w2G); w2G.connect(wG); wG.connect(muffle);
      const n = noiseSrc(ctx, 3, 21);
      const roarF = node(ctx, 'lowpass', { frequency: 400, Q: 0.7 }), roarG = node(ctx, 'gain', { gain: 0 });
      n.connect(roarF); roarF.connect(roarG); roarG.connect(muffle);
      const abF = node(ctx, 'lowpass', { frequency: 160, Q: 1.2 }), abG = node(ctx, 'gain', { gain: 0 });
      const abShape = saturator(ctx, 3);
      n.connect(abF); abF.connect(abShape); abShape.connect(abG); abG.connect(muffle);
      const air = node(ctx, 'bandpass', { frequency: 900, Q: 0.5 }), airG = node(ctx, 'gain', { gain: 0 });
      n.connect(air); air.connect(airG); airG.connect(bus);
      const booms = popper(ctx, bus, { seed: 13, level: 1.5, count: [2, 2], gap: [0.13, 0.13], thump: 45, thumpDec: 0.3, crack: 0.06, bright: 0.35, body: 120 });
      const rumble = popper(ctx, muffle, { seed: 14, level: 0.35, count: [1, 2], gap: [0.05, 0.1], thump: 50, thumpDec: 0.06, crack: 0.02, bright: 0.3, body: 150 });
      let spool = 0, ab = 0, abHeld = 0, wasAb = false, armed = true, lastNow = null, nextRumble = 0;
      return {
        update(s) {
          const dt = lastNow == null ? 0.016 : clamp(s.now - lastNow, 0, 0.1); lastNow = s.now;
          const target = clamp(0.25 + s.speed / 180 + s.load * 0.55, 0, 1.2);
          spool += (target - spool) * (1 - Math.exp(-dt / (target > spool ? 0.9 : 1.4)));
          abHeld = s.load > 0.7 ? abHeld + dt : 0;
          const abOn = abHeld > 0.4;
          if (abOn && !wasAb) rumble.fire(s.now + 0.01, 1.4); // ignition whump
          wasAb = abOn;
          ab += ((abOn ? 1 : 0) - ab) * (1 - Math.exp(-dt / 0.25));
          if (ab > 0.3 && s.now > nextRumble) { rumble.fire(s.now + 0.01, 0.6 + ab * 0.4); nextRumble = s.now + 0.05 + Math.random() * 0.15; }
          set(w1.frequency, 600 + spool * 3200, s.now); set(w2.frequency, (600 + spool * 3200) * 2.02, s.now);
          set(wG.gain, 0.02 + spool * 0.05, s.now);
          set(roarF.frequency, 250 + spool * 1600 + ab * 1500, s.now);
          set(roarG.gain, 0.12 + spool * 0.4 + ab * 0.3, s.now);
          set(abG.gain, ab * 0.9, s.now, 0.08);
          // Sonic boom when crossing 100 km/h, re-armed below 90.
          if (s.speed < 90) armed = true;
          if (armed && s.speed >= 100) { armed = false; booms.fire(s.now + 0.02, 1.4); }
          const supersonic = s.speed >= 100;
          set(muffle.frequency, supersonic ? 450 : 18000, s.now, supersonic ? 0.05 : 0.6);
          set(airG.gain, supersonic ? 0.1 + clamp((s.speed - 100) / 100, 0, 1) * 0.15 : 0, s.now, 0.3);
          set(air.frequency, 600 + s.speed * 4, s.now);
        },
        stop() { stopAll([w1, w2, n, bus]); booms.stop(); rumble.stop(); }
      };
    }
  });

  // ---------- extra layers ----------

  function combine(...kits) {
    return { update(s, e) { kits.forEach(k => k.update(s, e)); }, stop() { kits.forEach(k => k.stop()); } };
  }

  // Supercharger: belt-driven, so its whine follows engine rpm exactly.
  function superchargerKit(ctx, bus) {
    const w = sine(ctx, 3000, 'sawtooth'), f = node(ctx, 'bandpass', { frequency: 3000, Q: 6 });
    const g = node(ctx, 'gain', { gain: 0 }); w.connect(f); f.connect(g); g.connect(bus);
    const w2 = sine(ctx, 4500), g2 = node(ctx, 'gain', { gain: 0 }); w2.connect(g2); g2.connect(bus);
    return {
      update(s, e) {
        const fq = e.rpm * 0.9;
        set(w.frequency, fq, e.now, 0.03); set(f.frequency, fq, e.now, 0.03); set(w2.frequency, fq * 1.5, e.now, 0.03);
        set(g.gain, (0.03 + e.th * 0.09) * (0.3 + e.rn), e.now);
        set(g2.gain, (0.006 + e.th * 0.02) * (0.3 + e.rn), e.now);
      },
      stop() { stopAll([w, w2, g, g2]); }
    };
  }

  // Gravel under the tyres: crunchy noise grains, denser with speed.
  function gravelKit(ctx, bus) {
    const r = mulberry32(31), dest = node(ctx, 'gain', { gain: 1 }); dest.connect(bus);
    const rumble = noiseSrc(ctx, 2, 33), rf = node(ctx, 'lowpass', { frequency: 250, Q: 0.7 }), rg = node(ctx, 'gain', { gain: 0 });
    rumble.connect(rf); rf.connect(rg); rg.connect(bus);
    const grain = rattler(ctx, dest, 2600, 1.2, 35), grain2 = rattler(ctx, dest, 900, 1, 36);
    let next = 0;
    return {
      update(s, e) {
        const k = clamp(s.speed / 80, 0, 1.3);
        set(rg.gain, k * 0.12, e.now, 0.2);
        if (s.speed > 3 && e.now > next) {
          (r() < 0.6 ? grain : grain2)(e.now + 0.01, (0.05 + r() * 0.12) * k);
          next = e.now + (0.3 + r()) / (8 + s.speed * 1.2);
        }
      },
      stop() { stopAll([rumble, rg, dest]); }
    };
  }

  // Straight-cut gearbox whine, pitch follows road speed.
  function gearWhineKit(ctx, bus, hzPerKmh, amt) {
    const w = sine(ctx, 400), g = node(ctx, 'gain', { gain: 0 }); w.connect(g); g.connect(bus);
    return {
      update(s, e) { set(w.frequency, 80 + s.speed * hzPerKmh, e.now, 0.05); set(g.gain, clamp(s.speed / 50, 0, 1) * amt * (e.th > 0.3 ? 0.6 : 1), e.now); },
      stop() { stopAll([w, g]); }
    };
  }

  // Big tyre roar.
  function tyreKit(ctx, bus, amt) {
    const n = noiseSrc(ctx, 2, 41), f = node(ctx, 'bandpass', { frequency: 200, Q: 0.8 }), g = node(ctx, 'gain', { gain: 0 });
    n.connect(f); f.connect(g); g.connect(bus);
    return {
      update(s, e) { set(f.frequency, 120 + s.speed * 4, e.now); set(g.gain, clamp(s.speed / 80, 0, 1.2) * amt, e.now, 0.2); },
      stop() { stopAll([n, g]); }
    };
  }

  // Wind noise for open vehicles.
  function windKit(ctx, bus, amt) {
    const n = noiseSrc(ctx, 2, 43), f = node(ctx, 'bandpass', { frequency: 500, Q: 0.4 }), g = node(ctx, 'gain', { gain: 0 });
    n.connect(f); f.connect(g); g.connect(bus);
    return {
      update(s, e) { set(f.frequency, 300 + s.speed * 6, e.now); set(g.gain, Math.pow(clamp(s.speed / 120, 0, 1.4), 2) * amt, e.now, 0.3); },
      stop() { stopAll([n, g]); }
    };
  }

  // Tractor transmission whine and a rattling bonnet.
  function farmKit(ctx, bus, amt) {
    const whine = sine(ctx, 200, 'triangle'); const wG = node(ctx, 'gain', { gain: 0 });
    const wF = node(ctx, 'bandpass', { frequency: 800, Q: 4 }); whine.connect(wF); wF.connect(wG); wG.connect(bus);
    const rattle = rattler(ctx, bus, 1900, 3, 3);
    let next = 0;
    return {
      update(s, e) {
        set(whine.frequency, 60 + s.speed * 22, e.now, 0.1); set(wF.frequency, 60 + s.speed * 22, e.now, 0.1);
        set(wG.gain, clamp(s.speed / 40, 0, 1) * (0.015 + e.th * 0.02), e.now);
        const rate = 1.5 + e.rpm / 300 * (0.3 + e.th); // rattles per second
        if (e.now > next) { rattle(e.now + 0.01, amt * (0.06 + Math.random() * 0.08 * (0.4 + e.th))); next = e.now + (0.3 + Math.random() * 1.4) / rate * 2; }
      },
      stop() { stopAll([whine, wG]); }
    };
  }

  // Turbocharger: boost builds with revs and throttle (with lag), a whistle that
  // rises with boost, intake hiss, and an optional fluttering blow-off valve.
  function turboKit(ctx, bus, o) {
    const w1 = sine(ctx, 2000), w2 = sine(ctx, 2000 * 1.5);
    const wG = node(ctx, 'gain', { gain: 0 }), w2G = node(ctx, 'gain', { gain: 0.35 });
    w1.connect(wG); w2.connect(w2G); w2G.connect(wG); wG.connect(bus);
    const hiss = noiseSrc(ctx, 2, 13); const hF = node(ctx, 'bandpass', { frequency: 3500, Q: 1.2 }); const hG = node(ctx, 'gain', { gain: 0 });
    hiss.connect(hF); hF.connect(hG); hG.connect(bus);
    const bovBuf = (() => { const r = mulberry32(77); const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1; return b; })();
    let boost = 0, lastTh = 0, lastBov = 0;
    function blowOff(t, amt) {
      const s = ctx.createBufferSource(); s.buffer = bovBuf;
      const bf = o.bovFreq || 2400;
      const f = node(ctx, 'bandpass', { frequency: bf, Q: 0.9 });
      const g = node(ctx, 'gain', { gain: 0 }), flut = node(ctx, 'gain', { gain: 1 });
      s.connect(f); f.connect(flut); flut.connect(g); g.connect(bus);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime((o.bovLevel || 0.28) * amt, t + 0.008);
      g.gain.setTargetAtTime(0, t + 0.05, 0.12);
      f.frequency.setValueAtTime(bf * 1.15, t); f.frequency.exponentialRampToValueAtTime(bf * 0.58, t + 0.45);
      // compressor surge flutter: "pssh-tu-tu-tu"
      for (let i = 0; i < 8; i++) { const ti = t + 0.06 + i * (0.04 + i * 0.004); flut.gain.setValueAtTime(1, ti); flut.gain.setValueAtTime(0.25, ti + 0.02); }
      s.start(t); s.stop(t + 0.8);
      s.onended = () => g.disconnect();
    }
    return {
      update(s, e) {
        // Boost needs exhaust flow: revs and throttle, with lag.
        const target = clamp((e.rpm - o.onset) / o.span, 0, 1) * e.th;
        boost += (target - boost) * (1 - Math.exp(-e.dt / (target > boost ? o.lagUp : o.lagDown)));
        const bovNow = e.lifted || (e.cutting && e.shifted > 0 && boost > 0.35); // on lift, and on boosted upshifts
        if (o.bov && bovNow && e.now - lastBov > 0.4) { blowOff(e.now + 0.01, Math.max(boost, e.lifted ? 0.75 : 0.4)); lastBov = e.now; boost *= 0.3; }
        lastTh = e.th;
        const wf = o.f0 + boost * (o.f1 - o.f0) + e.rpm * 0.15;
        set(w1.frequency, wf, e.now, 0.08); set(w2.frequency, wf * 1.5, e.now, 0.08);
        set(wG.gain, 0.002 + boost * o.whistle, e.now);
        set(hG.gain, boost * o.hiss, e.now);
      },
      stop() { stopAll([w1, w2, hiss, wG, hG]); }
    };
  }

  // Vintage car extras: body rattles and an "awooga" horn.
  function vintageKit(ctx, bus) {
    const rattle = rattler(ctx, bus, 1300, 2.5, 4);
    const rattle2 = rattler(ctx, bus, 3200, 4, 8);
    // Klaxon: a buzzing diaphragm whose pitch climbs, then drops.
    const horn = sine(ctx, 150, 'sawtooth'); const hF = node(ctx, 'bandpass', { frequency: 900, Q: 2.2 });
    const hShape = saturator(ctx, 4); const hG = node(ctx, 'gain', { gain: 0 });
    horn.connect(hShape); hShape.connect(hF); hF.connect(hG); hG.connect(bus);
    let next = 0, lastLoad = 0, hornAt = -99;
    return {
      update(s, e) {
        const rate = 2 + e.rpm / 200 + s.speed / 10;
        if (e.now > next) {
          (Math.random() < 0.6 ? rattle : rattle2)(e.now + 0.01, 0.05 + Math.random() * 0.1 * (0.5 + s.speed / 60));
          next = e.now + Math.random() * 2 / rate;
        }
        if (s.load > 0.8 && lastLoad <= 0.8 && e.now - hornAt > 8) {
          hornAt = e.now; const t = e.now + 0.02;
          horn.frequency.cancelScheduledValues(t); hG.gain.cancelScheduledValues(t);
          horn.frequency.setValueAtTime(140, t);
          horn.frequency.exponentialRampToValueAtTime(330, t + 0.5);
          horn.frequency.setValueAtTime(330, t + 0.75);
          horn.frequency.exponentialRampToValueAtTime(250, t + 0.95);
          hF.frequency.setValueAtTime(600, t); hF.frequency.exponentialRampToValueAtTime(1300, t + 0.5);
          hG.gain.setValueAtTime(0, t); hG.gain.linearRampToValueAtTime(0.13, t + 0.06);
          hG.gain.setValueAtTime(0.13, t + 0.85); hG.gain.linearRampToValueAtTime(0, t + 1.0);
        }
        lastLoad = s.load;
      },
      stop() { stopAll([horn, hG]); }
    };
  }

  // Insert before "Your own loop" so that one stays last.
  const at = packs.findIndex(p => p.id === 'custom');
  const items = engines.map(e => ({ id: e.id, name: e.name, desc: e.desc, create: e.create || ((ctx, out) => buildEngine(ctx, out, Object.assign({ id: e.id }, e.spec))) }));
  packs.splice(at < 0 ? packs.length : at, 0, ...items);

  // Renders every engine in the background, one after another, so picking one
  // later starts at once. Called by the page a moment after Start.
  async function prewarm(ctx) {
    for (const e of engines) if (!e.create) { await getBuffers(ctx, Object.assign({ id: e.id }, e.spec)); await breather(); }
  }
  window.CabinTonesEngines = { renderBuffers, buildEngine, engines, prewarm };
})();
