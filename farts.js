// CabinTones fart packs: Classic, Wet, Squeaker, Tuba and Hold it in.
//
// Every fart is rendered sample by sample from a small model of what actually
// happens: a flap that buzzes open and shut as air pushes through it, sending
// out a train of puffs. Each puff is a little different (timing and strength
// wobble), the flap sometimes sticks shut for a cycle or two (the sputter),
// and the train rings through a couple of soft body resonances. Wet farts add
// turbulence, crackle and bubbles that pop with a rising "blip".
//
// The four regular packs play a looping fart that follows a small pretend
// gearbox, like the Kazoo racer: the pitch climbs through each gear and drops
// at every shift, and it sputters "prrt... prrt" when idling. With the Pops
// switch on, lifting off fires a matching burst of short farts; with the
// Flutter switch on, it fires a fart version of the turbo "stu-tu-tu" (same
// timing as flutter.js: 7 to 18 blips at about 11 a second, falling in pitch,
// the last few fading out).
//
// Hold it in: holding the accelerator builds pressure (tummy rumbles, a
// strained squeak that climbs, rising pressure). Letting go releases one
// massive fart; the longer you held it, the longer and bigger it is.
//
// This file loads after pops.js and flutter.js, so it handles the Pops and
// Flutter switches itself with its own matching sounds.

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const set = (p, v, now, t = 0.05) => p.setTargetAtTime(v, now, t);
  const settings = () => window.CabinTonesSettings || {};
  const popsOn = () => settings().pops !== false;
  const flutterOn = () => settings().flutter === true;
  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 0.5;

  // ---------- the fart model ----------

  // RBJ bandpass (0 dB peak), as a tiny stateful filter.
  function bandpass(sr, f, q) {
    const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al;
    const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => { const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  }
  // Smooth random wander, about -1..1, changing at roughly `hz`.
  function wander(sr, hz) {
    const k = 1 - Math.exp(-2 * Math.PI * hz / sr);
    let a = 0, b = 0;
    return () => { a += k * (gauss() * 1.6 - a); b += k * (a - b); return b; };
  }

  // Renders one fart. Options (all optional except dur):
  //   dur        seconds
  //   f0(t)      pitch in Hz at time t (seconds), or a number
  //   env(t)     level 0..1 at time t, or omitted for flat with soft ends
  //   jitter     cycle-to-cycle pitch wobble (0.02 tight .. 0.2 sloppy)
  //   shimmer    cycle-to-cycle strength wobble
  //   wander     slow pitch drift depth
  //   oq         how long the flap stays open each cycle (0.3 buzzy .. 0.9 smooth/squeaky)
  //   sputter    chance the flap sticks shut (0..1), or a function of t
  //   noise      breathy air through the flap
  //   wet        0..1: turbulence, crackle and bubbles
  //   bubbles    bubbles per second at wet = 1
  //   body       [[freq, q, gain], ...] resonances
  //   direct     how much of the raw buzz goes straight through
  //   drive      saturation
  //   level      peak level of the result
  function render(sr, o) {
    const N = Math.max(16, Math.round(o.dur * sr));
    const out = new Float32Array(N);
    const f0 = typeof o.f0 === 'function' ? o.f0 : () => o.f0 || 90;
    const env = o.env || (t => Math.min(1, t / 0.012, (o.dur - t) / 0.03));
    const sput = typeof o.sputter === 'function' ? o.sputter : () => o.sputter || 0;
    const jitter = o.jitter != null ? o.jitter : 0.06, shimmer = o.shimmer != null ? o.shimmer : 0.2;
    const oq = o.oq || 0.45, rise = oq * 0.62;
    const noiseAmt = o.noise != null ? o.noise : 0.15, wet = o.wet || 0, direct = o.direct != null ? o.direct : 0.25;
    const body = (o.body || [[170, 2.5, 1], [480, 4, 0.6], [1150, 5, 0.25]]).map(([f, q, g]) => ({ bp: bandpass(sr, f, q), g }));
    const drift = wander(sr, 5), slosh = wander(sr, 9), air = bandpass(sr, 900 + wet * 600, 0.7);
    const bubRate = (o.bubbles != null ? o.bubbles : 14) * wet, crackRate = 40 * wet * wet;
    let phase = Math.random(), cycAmp = 1, cycF = 1, open = true, gPrev = 0, lp = 0;
    const bubs = [];
    let crack = 0, crackDec = 0;
    for (let i = 0; i < N; i++) {
      const t = i / sr;
      const f = f0(t) * (1 + (o.wander != null ? o.wander : 0.04) * drift()) * cycF;
      phase += f / sr;
      if (phase >= 1) {
        phase -= 1;
        cycF = 1 + jitter * gauss() * 0.5;
        cycAmp = Math.max(0, 1 + shimmer * gauss() * 0.5);
        const s = sput(t);
        if (open) { if (Math.random() < s * 0.35) open = false; }
        else if (Math.random() < 0.45) open = true;
      }
      // Flow through the flap: a smooth puff while it is open.
      let g = 0;
      if (phase < rise) g = 0.5 * (1 - Math.cos(Math.PI * phase / rise));
      else if (phase < oq) g = Math.cos(Math.PI / 2 * (phase - rise) / (oq - rise));
      g *= open ? cycAmp : 0;
      // What you hear is mostly the change in flow (the "slap" of each puff).
      const dg = (g - gPrev) * sr / Math.max(30, f) * 0.12;
      gPrev = g;
      const n = Math.random() * 2 - 1;
      let src = dg * (1 - direct) + (g - 0.3 * oq) * direct + n * noiseAmt * (0.25 + g);
      if (wet) src += air(n) * wet * (0.6 + 0.8 * Math.abs(slosh())) * (0.4 + g);
      let y = 0;
      for (let k = 0; k < body.length; k++) y += body[k].bp(src) * body[k].g;
      lp += 0.08 * (src - lp);
      y += lp * direct * 1.5;
      if (wet) {
        // Crackle: tiny sharp splats.
        if (Math.random() < crackRate / sr * (0.3 + g)) { crack = rnd(0.2, 0.9) * wet; crackDec = Math.exp(-1 / (sr * rnd(0.0015, 0.005))); }
        if (crack > 0.001) { y += crack * (Math.random() * 2 - 1); crack *= crackDec; }
        // Bubbles: a short ring whose pitch rises as it pops.
        if (Math.random() < bubRate / sr && bubs.length < 6) {
          const fb = rnd(220, 900);
          bubs.push({ ph: 0, f: fb, rise: Math.exp(Math.log(rnd(1.6, 2.6)) / (sr * 0.03)), a: rnd(0.25, 0.7) * wet, dec: Math.exp(-1 / (sr * rnd(0.012, 0.03))) });
        }
        for (let k = bubs.length - 1; k >= 0; k--) {
          const b = bubs[k];
          b.ph += b.f / sr; b.f *= b.rise; b.a *= b.dec;
          y += Math.sin(2 * Math.PI * b.ph) * b.a;
          if (b.a < 0.002) bubs.splice(k, 1);
        }
      }
      out[i] = y * env(t);
    }
    // Saturate gently, then normalise.
    const drive = o.drive || 1.6;
    let peak = 1e-6;
    for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
    for (let i = 0; i < N; i++) out[i] = Math.tanh(out[i] / peak * drive);
    peak = 1e-6;
    for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
    const lv = (o.level || 0.9) / peak;
    for (let i = 0; i < N; i++) out[i] *= lv;
    return out;
  }

  function toBuffer(ctx, data) {
    const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.getChannelData(0).set(data);
    return b;
  }
  // Plays a rendered fart at time t into dest, cleaning up after itself.
  function play(ctx, dest, t, data, gain = 1, rate = 1) {
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = toBuffer(ctx, data); s.playbackRate.value = rate; g.gain.value = gain;
    s.connect(g); g.connect(dest);
    s.start(Math.max(t, ctx.currentTime));
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) {} };
    return s;
  }
  // A seamless loop: render a little extra and blend the tail into the head.
  function loop(ctx, o, secs) {
    const sr = ctx.sampleRate, x = Math.round(sr * 0.08);
    const d = render(sr, Object.assign({}, o, { dur: secs + x / sr, env: () => 1 }));
    const n = d.length - x, outB = ctx.createBuffer(1, n, sr), c = outB.getChannelData(0);
    for (let i = 0; i < n; i++) c[i] = d[i];
    for (let i = 0; i < x; i++) { const k = i / x; c[i] = d[i] * Math.sin(k * Math.PI / 2) + d[n + i] * Math.cos(k * Math.PI / 2); }
    return outB;
  }
  // A slow on/off control signal (0..1) for the idle sputter, as a looping buffer.
  function gateBuffer(ctx) {
    if (ctx.__ctFartGate) return ctx.__ctFartGate;
    const sr = ctx.sampleRate, secs = 7, N = sr * secs, b = ctx.createBuffer(1, N, sr), d = b.getChannelData(0);
    let i = 0;
    while (i < N) {
      const on = Math.round(sr * rnd(0.12, 0.55)), off = Math.round(sr * rnd(0.08, 0.4)), edge = Math.round(sr * 0.012);
      for (let k = 0; k < on && i < N; k++, i++) d[i] = Math.min(1, k / edge, (on - k) / edge);
      for (let k = 0; k < off && i < N; k++, i++) d[i] = 0;
    }
    return (ctx.__ctFartGate = b);
  }
  function gearFrac(speed, tops) {
    let i = 0; while (i < tops.length - 1 && speed > tops[i]) i++;
    const lo = i ? tops[i - 1] : 0;
    return { gear: i, frac: clamp((speed - lo) / (tops[i] - lo), 0, 1.2) };
  }

  // ---------- the fart types ----------
  // `tone` describes the fart; `pitch` is [idle, bottom of a gear, top of a gear] in Hz.
  const TYPES = {
    classic: {
      tone: { jitter: 0.07, shimmer: 0.25, oq: 0.42, noise: 0.12, body: [[170, 2.5, 1], [460, 4, 0.55], [1100, 5, 0.2]] },
      pitch: [72, 80, 165],
      pop: { f: [70, 130], len: [0.08, 0.3], sputter: 0.25 },
    },
    wet: {
      tone: { jitter: 0.16, shimmer: 0.45, oq: 0.5, noise: 0.2, wet: 0.85, bubbles: 16, wander: 0.08, direct: 0.35,
        body: [[140, 1.6, 1], [380, 2.2, 0.6], [900, 2, 0.3]] },
      pitch: [58, 62, 125],
      pop: { f: [50, 100], len: [0.1, 0.35], sputter: 0.45 },
    },
    squeaker: {
      tone: { jitter: 0.025, shimmer: 0.08, oq: 0.85, noise: 0.05, wander: 0.07, direct: 0.15, drive: 1.2,
        body: [[620, 3, 1], [1500, 6, 0.4], [2600, 8, 0.12]] },
      pitch: [240, 260, 520],
      pop: { f: [300, 650], len: [0.06, 0.22], sputter: 0.05 },
    },
    tuba: {
      tone: { jitter: 0.03, shimmer: 0.12, oq: 0.35, noise: 0.06, wander: 0.025, direct: 0.1, drive: 2.2,
        body: [[110, 3, 1], [330, 5, 0.8], [760, 6, 0.35]] },
      pitch: [44, 46, 92],
      pop: { f: [42, 75], len: [0.18, 0.45], sputter: 0.08 },
    },
  };

  // One short fart of a type, with a pitch bend: for pops and flutter blips.
  function blip(ctx, type, len, f, bend, amp, extra) {
    const T = TYPES[type];
    return render(ctx.sampleRate, Object.assign({}, T.tone, {
      dur: len, f0: t => f * (1 + bend * t / len),
      env: t => Math.min(1, t / 0.006, Math.pow(Math.max(0, 1 - t / len), 0.6) * 1.6),
      level: amp,
    }, extra));
  }

  // Lift-off pops: a little burst of short farts ("prrt, pt, pt, prrrt").
  function pops(ctx, dest, type, t, a) {
    const T = TYPES[type], P = T.pop, n = Math.round(clamp(2 + a * 3 + Math.random() * 2, 2, 7));
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const len = rnd(P.len[0], P.len[1]) * (last ? 1.6 : 1);
      const f = rnd(P.f[0], P.f[1]);
      play(ctx, dest, t, blip(ctx, type, len, f, rnd(-0.3, 0.15), rnd(0.5, 0.85) * Math.min(1, a), { sputter: P.sputter }));
      t += len + rnd(0.04, 0.16);
    }
  }

  // Fart flutter: the stu-tu-tu timing from flutter.js, played as tiny farts.
  function flutter(ctx, dest, type, t, chirps, amp) {
    const T = TYPES[type], rate = rnd(10.5, 12);
    // The opening "pfff": a soft leak of air.
    play(ctx, dest, t, render(ctx.sampleRate, Object.assign({}, T.tone, {
      dur: 0.3, f0: T.pitch[1] * 0.8, oq: 0.9, noise: 1.2, sputter: 0,
      env: x => Math.min(1, x / 0.02) * Math.exp(-x / 0.12), level: 0.35 * amp,
    })));
    const f0 = rnd(T.pitch[2] * 0.85, T.pitch[2] * 1.05), f1 = f0 * rnd(0.55, 0.65);
    let ct = t + rnd(0.2, 0.3);
    for (let i = 0; i < chirps; i++) {
      const k = chirps > 1 ? i / (chirps - 1) : 0, left = chirps - 1 - i;
      let lvl = Math.pow(10, rnd(-2.5, 1) / 20) * (i === 0 ? 0.8 : 1);
      if (left < 3) lvl *= Math.pow(10, -(3 - left) * 4.5 / 20);
      const len = rnd(0.045, 0.065);
      play(ctx, dest, ct, blip(ctx, type, len, f0 * Math.pow(f1 / f0, k), -0.15, 0.8 * amp * lvl, { sputter: 0 }));
      ct += rnd(0.88, 1.12) / rate;
    }
  }

  // Shared lift-off logic (same rules as pops.js and flutter.js).
  function liftOff(onPops, onFlutter) {
    let pullStart = null, prevLoad = 0, lastPop = -9, lastFlut = -9;
    return s => {
      if (s.load > 0.5) { if (pullStart == null) pullStart = s.now; }
      else if (s.load < 0.2 && prevLoad >= 0.2 && pullStart != null) {
        const pull = s.now - pullStart;
        pullStart = null;
        if (pull > 0.25 && popsOn() && s.now - lastPop > 0.4) { lastPop = s.now; onPops(clamp(0.55 + pull / 3, 0.55, 1.4)); }
        if (pull > 0.35 && flutterOn() && s.now - lastFlut > 0.8) {
          lastFlut = s.now;
          onFlutter(Math.round(clamp(6 + pull * 2.5 + rnd(0, 2), 7, 18)), clamp(0.6 + pull / 4, 0.6, 1.1));
        }
      }
      if (s.load < 0.2 && prevLoad < 0.2) pullStart = null;
      prevLoad = s.load;
    };
  }

  const CLOUD = '<path d="M7 17.5a3.5 3.5 0 0 1-.6-7 4.5 4.5 0 0 1 8.7-1.3 3.8 3.8 0 0 1 3.9 6.3 2.5 2.5 0 0 1-1.9 2z"/><path d="M2.5 14.5h2M2 18.5h3.5M4 21.5h5"/>';
  const fart = [];
  const GEARS = [20, 45, 75, 110, 160, 230];

  [
    ['classic', 'fart-classic', 'Classic fart', 'Brrraaap, through the gears', 0.55],
    ['wet', 'fart-wet', 'Wet fart', 'Sloppy, bubbly and regrettable', 0.6],
    ['squeaker', 'fart-squeaker', 'Squeaker', 'High and tight, like a balloon', 0.35],
    ['tuba', 'fart-tuba', 'Tuba fart', 'Deep, brassy and long', 0.55],
  ].forEach(([type, id, name, desc, busLevel]) => fart.push({
    id, name, desc, group: 'Fart packs', icon: CLOUD,
    create(ctx, out) {
      const T = TYPES[type], base = T.pitch[1];
      const bus = ctx.createGain(); bus.gain.value = busLevel; bus.connect(out);
      const fx = ctx.createGain(); fx.gain.value = 0.9; fx.connect(out); // pops and flutter
      const src = ctx.createBufferSource(); src.buffer = loop(ctx, Object.assign({ f0: base }, T.tone), 6); src.loop = true;
      // Idle sputter: a slow on/off gate mixed in by `depth`.
      const gate = ctx.createGain(), depth = ctx.createGain(), level = ctx.createGain();
      const ctl = ctx.createBufferSource(); ctl.buffer = gateBuffer(ctx); ctl.loop = true;
      gate.gain.value = 0.3; depth.gain.value = 0.7; level.gain.value = 0;
      ctl.connect(depth); depth.connect(gate.gain);
      const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2500; tone.Q.value = 0.5;
      src.connect(gate); gate.connect(tone); tone.connect(level); level.connect(bus);
      src.start(ctx.currentTime, Math.random() * 5); ctl.start(ctx.currentTime, Math.random() * 6);
      let lastGear = 0, dipUntil = 0;
      const lift = liftOff(a => pops(ctx, fx, type, ctx.currentTime + 0.03, a),
        (n, a) => flutter(ctx, fx, type, ctx.currentTime + 0.02, n, a));
      return {
        update(s) {
          const { gear, frac } = gearFrac(s.speed, GEARS);
          if (gear !== lastGear && s.speed > 3) dipUntil = s.now + 0.12; // a little "pt" gap at each shift
          lastGear = gear;
          const idle = s.speed < 2;
          const f = idle ? T.pitch[0] * (1 + s.load * 0.5) : T.pitch[1] + frac * (T.pitch[2] - T.pitch[1]) + s.load * (T.pitch[2] - T.pitch[1]) * 0.1;
          set(src.playbackRate, f / base, s.now, 0.07);
          set(ctl.playbackRate, idle ? 1 : 1.4 + s.speed / 60, s.now, 0.2);
          // Sputters at idle and when coasting, a steady blast under throttle.
          const sp = idle ? 0.85 : clamp(0.65 - s.load * 0.65, 0, 0.65);
          set(depth.gain, sp, s.now, 0.1); set(gate.gain, 1 - sp, s.now, 0.1);
          set(tone.frequency, 900 + s.load * 2200 + Math.min(s.speed, 120) * 10, s.now, 0.1);
          let lv = idle && s.load < 0.05 ? 0.35 : 0.5 + s.load * 0.45 - s.brake * 0.2;
          if (s.now < dipUntil) lv *= 0.15;
          set(level.gain, lv, s.now, s.now < dipUntil ? 0.02 : 0.06);
          lift(s);
          return { gear: gear + 1 };
        },
        stop() { [src, ctl].forEach(n => { try { n.stop(); } catch (e) {} }); [src, ctl, gate, depth, tone, level, bus, fx].forEach(n => { try { n.disconnect(); } catch (e) {} }); }
      };
    }
  }));

  // ---------- Hold it in ----------
  // A bathroom-sized room for the big one.
  function roomIR(ctx) {
    if (ctx.__ctFartRoom) return ctx.__ctFartRoom;
    const sr = ctx.sampleRate, N = Math.round(sr * 1.1), b = ctx.createBuffer(2, N, sr);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < N; i++) { lp += 0.35 * ((Math.random() * 2 - 1) - lp); d[i] = lp * Math.exp(-i / (sr * 0.22)) * (i < sr * 0.004 ? 0 : 1); }
    }
    return (ctx.__ctFartRoom = b);
  }

  // The massive fart. `charge` is how long the accelerator was held, in seconds.
  function bigOne(ctx, dest, t, charge) {
    const sr = ctx.sampleRate;
    const dur = clamp(0.9 + charge * 0.65, 0.9, 6.5);
    const k = clamp(charge / 6, 0, 1); // 0 small .. 1 enormous
    const start = 95 + 25 * k, low = 46 - 6 * k;
    const data = render(sr, {
      dur,
      // A rising "bwaa" then a long slide down, with a wobble that slows as it runs out.
      f0: x => { const u = x / dur; return (u < 0.06 ? start * (0.8 + 0.2 * u / 0.06) : low + (start - low) * Math.pow(1 - (u - 0.06) / 0.94, 1.6)) * (1 + 0.06 * Math.sin(2 * Math.PI * (7 - 4 * u) * x)); },
      env: x => { const u = x / dur; return Math.min(1, x / 0.02) * (u < 0.7 ? 1 - 0.25 * u : 0.82 * Math.pow((1 - u) / 0.3, 0.8)); },
      sputter: x => { const u = x / dur; return u < 0.55 ? 0.03 : 0.1 + (u - 0.55) * 1.6; }, // runs out in a sputter
      jitter: 0.08, shimmer: 0.3, oq: 0.4, noise: 0.15, wander: 0.05, direct: 0.25, drive: 2.4,
      wet: 0.15 + 0.6 * k, bubbles: 10,
      body: [[120, 2.2, 1], [360, 3, 0.7], [900, 4, 0.3], [2000, 3, 0.08]],
      level: 0.95,
    });
    const dry = ctx.createGain(), wetG = ctx.createGain(), conv = ctx.createConvolver();
    dry.gain.value = 1; wetG.gain.value = 0.35; conv.buffer = roomIR(ctx);
    dry.connect(dest); conv.connect(wetG); wetG.connect(dest);
    const s = play(ctx, dry, t, data, 1);
    s.connect(conv);
    // A sub thump to start it off.
    const th = ctx.createOscillator(), tg = ctx.createGain();
    th.frequency.setValueAtTime(70, t); th.frequency.exponentialRampToValueAtTime(32, t + 0.35);
    tg.gain.setValueAtTime(0, t); tg.gain.linearRampToValueAtTime(0.5 + 0.4 * k, t + 0.01); tg.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    th.connect(tg); tg.connect(dest); th.start(t); th.stop(t + 0.55);
    setTimeout(() => [dry, wetG, conv, th, tg].forEach(n => { try { n.disconnect(); } catch (e) {} }), (t - ctx.currentTime + dur + 1.6) * 1000);
    return t + dur;
  }

  fart.push({
    id: 'fart-holdit', name: 'Hold it in', desc: 'Builds while you accelerate, lets rip when you lift',
    group: 'Fart packs',
    icon: '<path d="M7 17.5a3.5 3.5 0 0 1-.6-7 4.5 4.5 0 0 1 8.7-1.3 3.8 3.8 0 0 1 3.9 6.3 2.5 2.5 0 0 1-1.9 2z"/><path d="M12.5 9.5l-2 3.5h3l-2 3.5"/><path d="M3 21.5h18"/>',
    create(ctx, out) {
      const sr = ctx.sampleRate;
      const bus = ctx.createGain(); bus.gain.value = 1; bus.connect(out);
      // Tummy rumble: a low, slowly churning loop that is always there.
      const rumble = ctx.createBufferSource();
      rumble.buffer = loop(ctx, { f0: 38, jitter: 0.2, shimmer: 0.6, oq: 0.7, noise: 0.8, wet: 0.5, bubbles: 3, sputter: 0.5, wander: 0.15,
        body: [[90, 1.5, 1], [220, 2, 0.4]], direct: 0.4 }, 5);
      rumble.loop = true;
      const rLp = ctx.createBiquadFilter(); rLp.type = 'lowpass'; rLp.frequency.value = 260;
      const rG = ctx.createGain(); rG.gain.value = 0.15;
      rumble.connect(rLp); rLp.connect(rG); rG.connect(bus); rumble.start(ctx.currentTime, Math.random() * 4);
      // The strain: a tight squeak leaking out, sputtering, that climbs with the pressure.
      const T = TYPES.squeaker;
      const squeak = ctx.createBufferSource(); squeak.buffer = loop(ctx, Object.assign({ f0: 300 }, T.tone, { sputter: 0.25 }), 4); squeak.loop = true;
      const sGate = ctx.createGain(), sDepth = ctx.createGain(), sG = ctx.createGain();
      const ctl = ctx.createBufferSource(); ctl.buffer = gateBuffer(ctx); ctl.loop = true;
      sGate.gain.value = 0.2; sDepth.gain.value = 0.8; sG.gain.value = 0;
      ctl.connect(sDepth); sDepth.connect(sGate.gain);
      squeak.connect(sGate); sGate.connect(sG); sG.connect(bus);
      squeak.start(ctx.currentTime, Math.random() * 3); ctl.start(ctx.currentTime, Math.random() * 6);
      // Pressure: a rising band of low noise under it all.
      const pr = ctx.createBufferSource(), nb = ctx.createBuffer(1, sr * 2, sr), nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      pr.buffer = nb; pr.loop = true;
      const pBp = ctx.createBiquadFilter(); pBp.type = 'bandpass'; pBp.frequency.value = 120; pBp.Q.value = 3;
      const pG = ctx.createGain(); pG.gain.value = 0;
      pr.connect(pBp); pBp.connect(pG); pG.connect(bus); pr.start();
      const fx = ctx.createGain(); fx.gain.value = 1; fx.connect(out);

      let charge = 0, charging = false, prevNow = null, quietUntil = 0, nextGurgle = 0;
      function gurgle(t, amt) {
        play(ctx, bus, t, render(sr, { dur: rnd(0.15, 0.4), f0: rnd(30, 50), jitter: 0.3, shimmer: 0.8, oq: 0.7, noise: 0.6,
          wet: 1, bubbles: 30, sputter: 0.3, body: [[110, 2, 1], [300, 3, 0.5]], level: 0.4 + 0.4 * amt }));
      }
      return {
        update(s) {
          const dt = prevNow == null ? 0 : clamp(s.now - prevNow, 0, 0.1);
          prevNow = s.now;
          if (s.load > 0.5) { charging = true; charge += dt; }
          else if (charging && s.load < 0.2) {
            charging = false;
            const held = charge; charge = 0;
            if (held > 0.25) {
              const end = bigOne(ctx, fx, s.now + 0.05, held);
              quietUntil = end + 0.6;
              if (popsOn()) pops(ctx, fx, 'wet', end + 0.25, 0.7);
              if (flutterOn() && held > 0.35) flutter(ctx, fx, 'classic', end + (popsOn() ? 1.1 : 0.2), Math.round(clamp(6 + held * 2.5, 7, 18)), 0.8);
            }
          }
          const k = clamp(charge / 6, 0, 1), on = charging ? 1 : 0;
          // The strain climbs in pitch and level and sputters less as the pressure builds.
          set(squeak.playbackRate, 0.85 + k * 1.4, s.now, 0.1);
          set(sG.gain, on * (0.12 + 0.4 * k), s.now, charging ? 0.15 : 0.04);
          set(sDepth.gain, 0.8 - 0.5 * k, s.now, 0.2); set(sGate.gain, 0.2 + 0.5 * k, s.now, 0.2);
          set(ctl.playbackRate, 1 + k * 2.5, s.now, 0.2);
          set(pBp.frequency, 90 + k * 260, s.now, 0.2);
          set(pG.gain, on * (0.05 + 0.35 * k), s.now, charging ? 0.3 : 0.05);
          const quiet = s.now < quietUntil;
          set(rG.gain, quiet ? 0 : 0.12 + on * 0.18 + Math.min(s.speed, 100) / 1000, s.now, 0.2);
          set(rumble.playbackRate, 1 + on * k * 0.6, s.now, 0.3);
          // Gurgles: now and then when cruising, more and more while holding it in.
          if (!quiet && s.now > nextGurgle) {
            if (nextGurgle) gurgle(s.now + 0.02, on ? 0.4 + k : 0.2);
            nextGurgle = s.now + (charging ? rnd(0.5, 1.6) * (1 - 0.6 * k) : rnd(3, 8));
          }
        },
        stop() {
          [rumble, squeak, ctl, pr].forEach(n => { try { n.stop(); } catch (e) {} });
          [rumble, rLp, rG, squeak, sGate, sDepth, sG, ctl, pr, pBp, pG, bus, fx].forEach(n => { try { n.disconnect(); } catch (e) {} });
        }
      };
    }
  });

  packs.push(...fart);
  window.CabinTonesFarts = { render, TYPES, pops, flutter, bigOne }; // handy for testing in the console
})();
