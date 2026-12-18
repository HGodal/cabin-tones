// CabinTones lift-off pops for every pack.
//
// The engine packs in engines.js already bang and crackle when you let off
// the accelerator. This file gives every other pack its own themed "pop" for
// the same moment, so the Pops switch does something everywhere: lasers for
// the starship, an 8-bit explosion for the retro pack, bubbles for the
// rubber duck, a DJ drop for the bass drop, and so on.
//
// It wraps each pack's update(): after a pull of at least a quarter second,
// letting go fires the theme (bigger after longer pulls). Nothing plays when
// the Pops switch is off (window.CabinTonesSettings.pops === false). The switch is off by default.

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const popsOn = () => (window.CabinTonesSettings || {}).pops !== false;

  // ---------- one-shot building blocks ----------
  // Every helper schedules nodes at time t into dest and cleans up after itself.

  function noiseBuf(ctx) {
    if (!ctx.__ctPopNoise) {
      const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      ctx.__ctPopNoise = b;
    }
    return ctx.__ctPopNoise;
  }
  function cleanup(src, nodes) { src.onended = () => nodes.forEach(n => { try { n.disconnect(); } catch (e) {} }); }

  // A pitched blip: oscillator sweeping f0 -> f1 with a quick attack and decay.
  function tone(ctx, dest, t, o) {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1 || o.f0), t + (o.sweep || o.dur));
    if (o.detune) osc.detune.value = o.detune;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.amp, t + (o.att || 0.004));
    if (o.hold) g.gain.setValueAtTime(o.amp, t + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0008, t + o.dur);
    let last = g;
    osc.connect(g);
    if (o.filter) {
      const f = ctx.createBiquadFilter(); f.type = o.filter.type || 'lowpass'; f.Q.value = o.filter.q || 1;
      f.frequency.setValueAtTime(o.filter.f0, t);
      f.frequency.exponentialRampToValueAtTime(o.filter.f1 || o.filter.f0, t + (o.filter.sweep || o.dur));
      g.connect(f); last = f;
    }
    last.connect(dest);
    osc.start(t); osc.stop(t + o.dur + 0.05);
    cleanup(osc, [osc, g, last]);
  }

  // A filtered noise burst, optionally sweeping its filter.
  function hiss(ctx, dest, t, o) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf(ctx); s.playbackRate.value = o.rate || 1;
    f.type = o.type || 'bandpass'; f.Q.value = o.q || 1;
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + (o.sweep || o.dur));
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.amp, t + (o.att || 0.002));
    if (o.hold) g.gain.setValueAtTime(o.amp, t + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0008, t + o.dur);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 0.5, o.dur + 0.05);
    cleanup(s, [s, f, g]);
  }

  // An exhaust-style bang: low thump plus a crack.
  function bang(ctx, dest, t, amp, low = 80) {
    tone(ctx, dest, t, { f0: low * 2, f1: low * 0.6, sweep: 0.06, dur: 0.18, amp: amp * 0.9 });
    hiss(ctx, dest, t, { type: 'lowpass', f0: 3500, f1: 600, dur: 0.09, amp: amp * 0.8 });
  }

  // Plays `n` events with irregular gaps.
  function burst(t, n, gap, fn) { for (let i = 0; i < n; i++) { fn(t, i); t += rnd(gap[0], gap[1]); } }
  const count = (amt, lo, hi) => Math.round(lo + (hi - lo) * clamp(amt - 0.5, 0, 1) + Math.random());

  // ---------- themes, one per pack ----------
  const THEMES = {
    // Laser blasts.
    starship(ctx, d, t, a) {
      burst(t, count(a, 3, 7), [0.07, 0.13], (ti, i) =>
        tone(ctx, d, ti, { type: 'square', f0: rnd(1600, 2400), f1: rnd(120, 220), dur: 0.16, amp: 0.35 * a,
          filter: { type: 'lowpass', f0: 5000, f1: 800, q: 4 } }));
    },
    // Compressor stall: deep bangs, then a turbine sigh.
    jet(ctx, d, t, a) {
      burst(t, count(a, 2, 5), [0.1, 0.18], ti => bang(ctx, d, ti, 0.55 * a, 60));
      hiss(ctx, d, t + 0.3, { type: 'highpass', f0: 3000, f1: 900, dur: 1.1, amp: 0.12 * a, att: 0.08 });
    },
    // 8-bit explosion with a falling "pew".
    chip(ctx, d, t, a) {
      burst(t, count(a, 2, 4), [0.14, 0.22], ti => {
        hiss(ctx, d, ti, { type: 'lowpass', f0: 4000, f1: 300, dur: 0.32, amp: 0.45 * a, rate: 0.06 });
        tone(ctx, d, ti, { type: 'square', f0: 880, f1: 110, dur: 0.2, amp: 0.12 * a });
      });
    },
    // Steam valve: a big hiss and two metallic clanks.
    steam(ctx, d, t, a) {
      hiss(ctx, d, t, { type: 'highpass', f0: 2500, dur: 0.9 + a * 0.4, amp: 0.35 * a, att: 0.02, hold: 0.25 });
      [0, 0.18].forEach(dt => [900, 1370, 2210].forEach(f =>
        tone(ctx, d, t + dt, { type: 'sine', f0: f, dur: 0.35, amp: 0.06 * a })));
    },
    // Deep V8 bangs.
    v8(ctx, d, t, a) { burst(t, count(a, 4, 10), [0.05, 0.16], ti => bang(ctx, d, ti, rnd(0.45, 0.8) * a, 75)); },
    // Big radial backfires: a few loud, irregular coughs.
    prop(ctx, d, t, a) { burst(t, count(a, 2, 4), [0.18, 0.42], ti => bang(ctx, d, ti, rnd(0.6, 0.9) * a, 60)); },
    // Acid synth zaps down a minor arpeggio.
    analog(ctx, d, t, a) {
      const notes = [220, 165, 131, 110, 82, 55];
      burst(t, count(a, 3, 6), [0.09, 0.11], (ti, i) =>
        tone(ctx, d, ti, { type: 'sawtooth', f0: notes[i % notes.length] * 2, f1: notes[i % notes.length], sweep: 0.05, dur: 0.22, amp: 0.45 * a,
          filter: { type: 'lowpass', f0: 4500, f1: 180, q: 14, sweep: 0.18 } }));
    },
    // Two staccato organ chord stabs.
    organ(ctx, d, t, a) {
      [[0, [196, 247, 294, 392]], [0.22, [174.6, 220, 262, 349]]].forEach(([dt, ch]) =>
        ch.forEach(f => [1, 2, 3].forEach(h =>
          tone(ctx, d, t + dt, { type: 'sine', f0: f * h, dur: 0.24, hold: 0.12, amp: 0.16 * a / h }))));
    },
    // Air burst: a balloon-like crack, a thump of air and a short whoosh.
    wind(ctx, d, t, a) {
      hiss(ctx, d, t, { type: 'highpass', f0: 1500, dur: 0.05, amp: 0.6 * a });
      tone(ctx, d, t, { f0: 120, f1: 40, dur: 0.25, amp: 0.5 * a });
      hiss(ctx, d, t + 0.03, { type: 'bandpass', f0: 1800, f1: 300, dur: 0.6, amp: 0.2 * a, q: 0.6 });
    },
    // Lip pops and a kazoo "brap".
    kazoo(ctx, d, t, a) {
      burst(t, count(a, 3, 6), [0.08, 0.14], ti => tone(ctx, d, ti, { f0: 380, f1: 110, dur: 0.07, amp: 0.7 * a }));
      tone(ctx, d, t + 0.55, { type: 'sawtooth', f0: 240, f1: 180, dur: 0.3, hold: 0.15, amp: 0.3 * a,
        filter: { type: 'bandpass', f0: 900, q: 6 } });
    },
    // Party popper, then a slide whistle falling.
    clown(ctx, d, t, a) {
      hiss(ctx, d, t, { type: 'highpass', f0: 2000, dur: 0.07, amp: 0.7 * a });
      tone(ctx, d, t, { f0: 160, f1: 60, dur: 0.12, amp: 0.4 * a });
      tone(ctx, d, t + 0.12, { f0: 1600, f1: 350, sweep: 0.7, dur: 0.75, hold: 0.5, amp: 0.16 * a });
    },
    // Bath bubbles: quick rising bloops.
    duck(ctx, d, t, a) {
      burst(t, count(a, 5, 11), [0.04, 0.12], ti => {
        const f = rnd(250, 600);
        tone(ctx, d, ti, { f0: f, f1: f * rnd(2.5, 4), sweep: 0.03, dur: 0.06, amp: 0.6 * a });
      });
    },
    // DJ drop: a sub boom under a falling noise sweep and two filtered zaps.
    // (Not an air horn: anything horn-like in the cabin can be mistaken for another car.)
    bassdrop(ctx, d, t, a) {
      tone(ctx, d, t, { f0: 110, f1: 38, sweep: 0.35, dur: 0.7, amp: 0.7 * a });
      hiss(ctx, d, t, { type: 'bandpass', f0: 6000, f1: 300, sweep: 0.6, dur: 0.7, amp: 0.35 * a, q: 0.8 });
      [0.12, 0.3].forEach(dt => tone(ctx, d, t + dt, { type: 'sawtooth', f0: 1200, f1: 90, dur: 0.22, amp: 0.18 * a,
        filter: { type: 'lowpass', f0: 3000, f1: 200, q: 8 } }));
    },
    // Orchestral: timpani "da-DUM" and a cymbal crash.
    crescendo(ctx, d, t, a) {
      [[0, 0.5], [0.16, 1]].forEach(([dt, k]) => {
        tone(ctx, d, t + dt, { f0: 98, f1: 87, sweep: 0.1, dur: 0.9, amp: 0.6 * a * k });
        hiss(ctx, d, t + dt, { type: 'lowpass', f0: 700, dur: 0.12, amp: 0.25 * a * k });
      });
      hiss(ctx, d, t + 0.16, { type: 'highpass', f0: 5000, dur: 1.6, amp: 0.22 * a, att: 0.005 });
    },
    // Electric arcs and zaps.
    lightcycle(ctx, d, t, a) {
      burst(t, count(a, 3, 7), [0.05, 0.12], ti => {
        hiss(ctx, d, ti, { type: 'bandpass', f0: rnd(2500, 6000), q: 2, dur: 0.12, amp: 1.1 * a, rate: 0.3 });
        tone(ctx, d, ti, { type: 'square', f0: rnd(2500, 3500), f1: 400, dur: 0.14, amp: 0.5 * a });
        tone(ctx, d, ti, { f0: 220, f1: 60, dur: 0.12, amp: 0.5 * a });
      });
    },
    // Afterburner flame-out: a big whump and crackle.
    fighter(ctx, d, t, a) {
      tone(ctx, d, t, { f0: 90, f1: 30, dur: 0.8, amp: 0.8 * a });
      hiss(ctx, d, t, { type: 'lowpass', f0: 1200, f1: 200, dur: 0.7, amp: 0.4 * a });
      burst(t + 0.15, count(a, 4, 9), [0.04, 0.12], ti => bang(ctx, d, ti, rnd(0.25, 0.45) * a, 55));
    },
    // Record scratch for your own loop.
    custom(ctx, d, t, a) {
      [[0, 700, 2600], [0.13, 2600, 600], [0.26, 600, 2200]].forEach(([dt, f0, f1]) =>
        hiss(ctx, d, t + dt, { type: 'bandpass', f0, f1, q: 3, dur: 0.12, amp: 0.4 * a, sweep: 0.11 }));
    },
  };
  // ---------- wrap the packs ----------
  packs.forEach(p => {
    const theme = THEMES[p.id];
    if (!theme) return; // engine packs in engines.js have their own pops
    const create = p.create;
    p.create = function (ctx, out) {
      const engine = create.call(this, ctx, out);
      const bus = ctx.createGain(); bus.gain.value = 0.6; bus.connect(out); // pops sit under the engine, not over it
      let pullStart = null, prevLoad = 0, lastPop = -9;
      const update = engine.update;
      engine.update = function (s) {
        const r = update.call(this, s);
        if (s.load > 0.5) { if (pullStart == null) pullStart = s.now; }
        else if (s.load < 0.2 && prevLoad >= 0.2 && pullStart != null) {
          const pull = s.now - pullStart;
          pullStart = null;
          if (pull > 0.25 && popsOn() && s.now - lastPop > 0.4) {
            lastPop = s.now;
            theme(ctx, bus, s.now + 0.03, clamp(0.55 + pull / 3, 0.55, 1.4));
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
