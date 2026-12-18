// CabinTones turbo flutter ("stu-tu-tu") for every pack.
//
// When a turbo car lifts off the throttle with boost built up, the air in the
// intake has nowhere to go and surges back through the compressor in pulses.
// You hear a short "pssh", then a run of chirps.
//
// The numbers come from measuring real recordings (WRX, Supra and a turbo
// demo clip):
//   - about 7 to 12 chirps after a normal pull, up to about 20 after a long one
//   - a steady 9 to 12 chirps a second (80 to 110 ms apart), they do not speed up
//   - each chirp is pitched, and the pitch falls about 40% through the run
//     (for example 600 -> 370 Hz)
//   - the level holds, then the last three or so chirps fade out
//   - the whole thing lasts about 1 to 1.3 s, starting with a 0.2 to 0.35 s "pssh"
//
// Each chirp is noise through three narrow resonances (a pitch and its 2nd and
// 3rd harmonic) that glide down together, plus a little hiss, so it sounds
// like air rather than an oscillator. Timing, length and level of every chirp
// wobble slightly.
//
// It wraps each pack's update() the same way pops.js does: after a pull of at
// least 0.35 s, letting go fires a flutter (longer after longer pulls).
// Nothing plays unless the Flutter switch is on
// (window.CabinTonesSettings.flutter === true).

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const flutterOn = () => (window.CabinTonesSettings || {}).flutter === true;

  function noiseBuf(ctx) {
    if (!ctx.__ctFlutterNoise) {
      // 3 s of slightly pinkish noise (a one-pole lowpass takes the edge off white noise).
      const n = ctx.sampleRate * 3, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
      let lp = 0;
      for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; lp = 0.7 * lp + 0.3 * w; d[i] = 0.6 * w + 1.4 * lp; }
      ctx.__ctFlutterNoise = b;
    }
    return ctx.__ctFlutterNoise;
  }

  function noise(ctx, t, dur) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf(ctx);
    s.loop = true; // a long flutter can outlast the 3 s buffer from a random start point
    s.start(t, Math.random() * 1.5, dur + 0.1);
    return s;
  }
  function filter(ctx, type, f, q) {
    const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n;
  }

  // Shape of one chirp: a smooth rise over the first 35%, then a quick decay.
  function chirpCurve(len, sr) {
    const n = Math.max(8, Math.round(len * sr / 128)), c = new Float32Array(n), peak = 0.35 * len;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1) * len;
      c[i] = t < peak ? Math.sin(Math.PI / 2 * t / peak) ** 2 : Math.exp(-(t - peak) / 0.014);
    }
    c[n - 1] = 0;
    return c;
  }

  // Kazoo racer's version: the same "pssh, tu-tu-tu" timing, but done by mouth.
  // A buzzing kazoo voice through "oo" formants, gliding down like the turbo's
  // pitch does, with a breathy "pfff" instead of the air release.
  const kazooCurve = (() => {
    const c = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; c[i] = Math.sign(x) * Math.pow(Math.abs(x), 0.6); }
    return c;
  })();
  function kazooVoice(ctx, gate, t, end, times, amp, keep) {
    const first = times[0], last = times[times.length - 1];
    const f0 = rnd(300, 350), f1 = f0 * rnd(0.58, 0.66);
    const voice = keep(ctx.createOscillator()); voice.type = 'sawtooth';
    voice.frequency.setValueAtTime(f0, t);
    voice.frequency.setValueAtTime(f0, first);
    voice.frequency.exponentialRampToValueAtTime(f1, last);
    const vib = keep(ctx.createOscillator()), vibAmt = keep(ctx.createGain());
    vib.frequency.value = rnd(5, 6.5); vibAmt.gain.value = f0 * 0.012; vib.connect(vibAmt); vibAmt.connect(voice.frequency);
    const buzz = keep(ctx.createWaveShaper()); buzz.curve = kazooCurve;
    const pre = keep(ctx.createGain()); pre.gain.value = 0.6;
    voice.connect(pre); pre.connect(buzz);
    [[350, 6, 1], [850, 8, 0.6], [2500, 10, 0.25]].forEach(([fr, q, gv]) => {
      const bp = keep(filter(ctx, 'bandpass', fr, q)), gn = keep(ctx.createGain());
      gn.gain.value = gv * 1.7 * amp; buzz.connect(bp); bp.connect(gn); gn.connect(gate);
    });
    // a little lip "t" on every chirp
    const tick = keep(noise(ctx, t, end - t)), tHp = keep(filter(ctx, 'highpass', 2500, 0.7)), tG = keep(ctx.createGain());
    tG.gain.value = 0.2 * amp; tick.connect(tHp); tHp.connect(tG); tG.connect(gate);
    [voice, vib].forEach(o => { o.start(t); o.stop(end + 0.05); });
  }

  // Plays one flutter at time t into dest. `chirps` is how many chirps; `amp` the overall level.
  // `style` is 'kazoo' for the Kazoo racer's by-mouth version, otherwise the turbo.
  function flutter(ctx, dest, t, chirps, amp, style) {
    const whoosh = rnd(0.22, 0.32), rate = rnd(10.5, 12);
    const times = [t + whoosh];
    for (let i = 1; i < chirps; i++) times.push(times[i - 1] + rnd(0.88, 1.12) / rate);
    const end = times[times.length - 1] + 0.25, dur = end - t;
    const nodes = [];
    const keep = n => (nodes.push(n), n);

    // Chirp gate: a gain node that opens for each chirp.
    const gate = keep(ctx.createGain()); gate.gain.value = 0; gate.connect(dest);
    times.forEach((ct, i) => {
      const next = times[i + 1] || ct + 0.1;
      const len = Math.min(rnd(0.045, 0.06), next - ct - 0.004);
      const left = chirps - 1 - i;
      let lvl = Math.pow(10, rnd(-2.5, 1) / 20) * (i === 0 ? 0.8 : 1);
      if (left < 3) lvl *= Math.pow(10, -(3 - left) * 4.5 / 20);
      const c = chirpCurve(len, ctx.sampleRate);
      for (let k = 0; k < c.length; k++) c[k] *= lvl;
      gate.gain.setValueCurveAtTime(c, ct, len);
    });

    const last = times[times.length - 1];
    if (style === 'kazoo') {
      kazooVoice(ctx, gate, t, end, times, amp, keep);
      // breathy "pfff" instead of the air release
      const pf = keep(noise(ctx, t, dur)), pfF = keep(filter(ctx, 'bandpass', 1600, 1.2)), pfG = keep(ctx.createGain());
      pfG.gain.setValueAtTime(0, t);
      pfG.gain.linearRampToValueAtTime(0.35 * amp, t + 0.03);
      pfG.gain.setTargetAtTime(0, t + 0.08, 0.07);
      pf.connect(pfF); pfF.connect(pfG); pfG.connect(dest);
      setTimeout(() => nodes.forEach(n => { try { n.disconnect(); } catch (e) {} }), (end - ctx.currentTime + 0.5) * 1000);
      return { times, end };
    }

    // Pitched air: three narrow resonances that glide down together.
    const f0 = rnd(580, 660), f1 = f0 * rnd(0.55, 0.65);
    const src = keep(noise(ctx, t, dur));
    [[1, 40, 1], [2.01, 30, 0.5], [3.02, 25, 0.25]].forEach(([mult, q, g]) => {
      const bp = keep(filter(ctx, 'bandpass', f0 * mult, q));
      bp.frequency.setValueAtTime(f0 * mult, times[0]);
      bp.frequency.exponentialRampToValueAtTime(f1 * mult, last);
      const gn = keep(ctx.createGain()); gn.gain.value = g * 7 * amp; // a narrow bandpass passes little energy, so lift it
      src.connect(bp); bp.connect(gn); gn.connect(gate);
    });
    // Hiss riding on each chirp.
    const air = keep(noise(ctx, t, dur)), hp = keep(filter(ctx, 'highpass', 1200, 0.7)), ag = keep(ctx.createGain());
    ag.gain.value = 0.22 * amp; air.connect(hp); hp.connect(ag); ag.connect(gate);

    // The opening "pssh" and a faint hiss bed under the chirps.
    const ps = keep(noise(ctx, t, dur)), psHp = keep(filter(ctx, 'highpass', 700, 0.7)), psLp = keep(filter(ctx, 'lowpass', 9000, 0.7));
    const psG = keep(ctx.createGain());
    psG.gain.setValueAtTime(0, t);
    psG.gain.linearRampToValueAtTime(0.3 * amp, t + 0.015);
    psG.gain.setTargetAtTime(0.04 * amp, t + 0.03, 0.12);
    psG.gain.setTargetAtTime(0, last - 0.2, 0.15);
    ps.connect(psHp); psHp.connect(psLp); psLp.connect(psG); psG.connect(dest);

    setTimeout(() => nodes.forEach(n => { try { n.disconnect(); } catch (e) {} }), (end - ctx.currentTime + 0.5) * 1000);
    return { times, end };
  }
  window.CabinTonesFlutter = flutter; // handy for testing in the console

  packs.forEach(p => {
    const create = p.create;
    p.create = function (ctx, out) {
      const engine = create.call(this, ctx, out);
      const bus = ctx.createGain(); bus.gain.value = 0.7; bus.connect(out); // under the engine, not over it
      let pullStart = null, prevLoad = 0, lastFire = -9;
      const update = engine.update;
      engine.update = function (s) {
        const r = update.call(this, s);
        if (s.load > 0.5) { if (pullStart == null) pullStart = s.now; }
        else if (s.load < 0.2 && prevLoad >= 0.2 && pullStart != null) {
          const pull = s.now - pullStart;
          pullStart = null;
          if (pull > 0.35 && flutterOn() && s.now - lastFire > 0.8) {
            lastFire = s.now;
            const chirps = Math.round(clamp(6 + pull * 2.5 + rnd(0, 2), 7, 18));
            flutter(ctx, bus, s.now + 0.02, chirps, clamp(0.6 + pull / 4, 0.6, 1.1), p.id === 'kazoo' ? 'kazoo' : 'turbo');
          }
        }
        if (s.load < 0.2 && prevLoad < 0.2) pullStart = null;
        prevLoad = s.load;
        return r;
      };
      const stop = engine.stop;
      engine.stop = function () { stop.call(this); try { bus.disconnect(); } catch (e) {} };
      return engine;
    };
  });
})();
