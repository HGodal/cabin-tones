// CabinTones "Bass drop": an EDM track that your driving plays.
//
// - Rolling along: a four-on-the-floor groove. The faster you go, the more
//   of the track comes in (kick, offbeat bass, hats, chords).
// - 50 to 80 km/h: the BUILD-UP. The kick drops out, a snare roll speeds
//   up from quarters to 8ths to 16ths, a noise riser and a siren climb, and
//   the chords open up.
// - Passing 80 km/h: a beat of silence, then the DROP. (Every trigger stays at or below
//   80 km/h, so the song never rewards going faster than ordinary road limits.) A huge impact, a distorted wobble bass ducking under the kick for
//   eight bars. The faster you drive, the faster the wobble.
//
// Everything is synthesized live with the Web Audio API, in time with a
// sample-accurate step sequencer.

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const G = (ctx, v = 0) => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const F = (ctx, type, f, q = 0.7) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
  const O = (ctx, type, f) => { const n = ctx.createOscillator(); n.type = type; n.frequency.value = f; n.start(); return n; };
  const stopAll = l => l.forEach(n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} });

  function noiseBuffer(ctx, secs) {
    const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * secs), ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function reverbIR(ctx, secs) {
    const len = Math.round(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return b;
  }
  function distCurve(k) {
    const c = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) { const x = i / 1024 - 1; c[i] = Math.tanh(x * k) / Math.tanh(k); }
    return c;
  }

  // F minor: Fm, Db, Ab, Eb. Bass roots (Hz) and chord notes (Hz).
  const ROOTS = [43.65, 34.65, 51.91, 38.89];
  const CHORDS = [[349.2, 415.3, 523.3], [277.2, 349.2, 415.3], [311.1, 415.3, 523.3], [311.1, 392.0, 466.2]];

  packs.splice(Math.max(0, packs.findIndex(p => p.id === 'custom')), 0, {
    id: 'bassdrop', name: 'Bass drop', desc: 'Builds up to 80 km/h, then drops',
    create(ctx, out) {
      const bus = G(ctx, 0.7); bus.connect(out);
      const verb = ctx.createConvolver(); verb.buffer = reverbIR(ctx, 2.2);
      const verbIn = G(ctx, 1), verbOut = G(ctx, 0.35); verbIn.connect(verb); verb.connect(verbOut); verbOut.connect(bus);
      const nz = noiseBuffer(ctx, 2);
      const live = new Set(); // one-shot nodes still playing, so stop() can silence them

      function shot(dur, build) {
        const nodes = build();
        nodes.forEach(n => live.add(n));
        // Clean up when the first source finishes (sources all have a stop time).
        nodes[0].onended = () => nodes.forEach(n => { live.delete(n); try { n.disconnect(); } catch (e) {} });
      }

      // ---- drums ----
      function kick(t, amp = 1) {
        shot(0.6, () => {
          const o = ctx.createOscillator(), g = G(ctx, 0), sh = ctx.createWaveShaper(); sh.curve = distCurve(2.5);
          o.frequency.setValueAtTime(170, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.09); o.frequency.exponentialRampToValueAtTime(40, t + 0.4);
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.9 * amp, t + 0.003); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
          o.connect(sh); sh.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.5);
          const c = ctx.createBufferSource(); c.buffer = nz; const cf = F(ctx, 'highpass', 3000), cg = G(ctx, 0);
          cg.gain.setValueAtTime(0.25 * amp, t); cg.gain.exponentialRampToValueAtTime(0.001, t + 0.012);
          c.connect(cf); cf.connect(cg); cg.connect(bus); c.start(t, Math.random(), 0.03);
          return [o, g, sh, c, cg];
        });
      }
      function snare(t, amp = 1, pitch = 1, wet = 0.3) {
        shot(0.4, () => {
          const n = ctx.createBufferSource(); n.buffer = nz; n.playbackRate.value = pitch;
          const f = F(ctx, 'bandpass', 1900 * pitch, 0.8), g = G(ctx, 0);
          g.gain.setValueAtTime(0.5 * amp, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
          const o = ctx.createOscillator(); o.frequency.setValueAtTime(220 * pitch, t); o.frequency.exponentialRampToValueAtTime(160 * pitch, t + 0.06);
          const og = G(ctx, 0); og.gain.setValueAtTime(0.35 * amp, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
          const w = G(ctx, wet);
          n.connect(f); f.connect(g); g.connect(bus); g.connect(w); w.connect(verbIn);
          o.connect(og); og.connect(bus);
          n.start(t, Math.random(), 0.25); o.start(t); o.stop(t + 0.1);
          return [n, f, g, o, og, w];
        });
      }
      function clap(t, amp = 1) {
        shot(0.4, () => {
          const n = ctx.createBufferSource(); n.buffer = nz; const f = F(ctx, 'bandpass', 1300, 1.2), g = G(ctx, 0), w = G(ctx, 0.5);
          [0, 0.011, 0.022].forEach(d => { g.gain.setValueAtTime(0.45 * amp, t + d); g.gain.exponentialRampToValueAtTime(0.05, t + d + 0.009); });
          g.gain.setValueAtTime(0.4 * amp, t + 0.033); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
          n.connect(f); f.connect(g); g.connect(bus); g.connect(w); w.connect(verbIn);
          n.start(t, Math.random(), 0.3);
          return [n, f, g, w];
        });
      }
      function hat(t, amp = 1, open = false) {
        shot(0.3, () => {
          const n = ctx.createBufferSource(); n.buffer = nz; const f = F(ctx, 'highpass', 7500), g = G(ctx, 0);
          g.gain.setValueAtTime(0.16 * amp, t); g.gain.exponentialRampToValueAtTime(0.001, t + (open ? 0.22 : 0.04));
          n.connect(f); f.connect(g); g.connect(bus); n.start(t, Math.random(), 0.3);
          return [n, f, g];
        });
      }
      // The drop's first hit: sub boom, white crash and a long reverb tail.
      function impact(t) {
        shot(3, () => {
          const o = ctx.createOscillator(), g = G(ctx, 0);
          o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(28, t + 1.6);
          g.gain.setValueAtTime(1.1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 2);
          o.connect(g); g.connect(bus); o.start(t); o.stop(t + 2.1);
          const n = ctx.createBufferSource(); n.buffer = nz; const f = F(ctx, 'lowpass', 9000), ng = G(ctx, 0);
          f.frequency.setValueAtTime(9000, t); f.frequency.exponentialRampToValueAtTime(400, t + 1.8);
          ng.gain.setValueAtTime(0.5, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 1.9);
          n.connect(f); f.connect(ng); ng.connect(bus); ng.connect(verbIn); n.start(t); n.stop(t + 2);
          return [o, g, n, f, ng];
        });
      }

      // ---- bass: two detuned saws + square sub, distorted, through a filter ----
      const bassF = F(ctx, 'lowpass', 200, 6), bassSh = ctx.createWaveShaper(); bassSh.curve = distCurve(3); bassSh.oversample = '2x';
      const bassEnv = G(ctx, 0), duck = G(ctx, 1), bassPost = F(ctx, 'lowpass', 5000, 0.7);
      const b1 = O(ctx, 'sawtooth', 87.3), b2 = O(ctx, 'sawtooth', 87.3), sub = O(ctx, 'square', 43.65);
      b1.detune.value = -14; b2.detune.value = 14;
      const subG = G(ctx, 0.5);
      b1.connect(bassF); b2.connect(bassF); sub.connect(subG); subG.connect(bassF);
      bassF.connect(bassSh); bassSh.connect(bassPost); bassPost.connect(bassEnv); bassEnv.connect(duck); duck.connect(bus);

      // ---- chords: three soft saws through a filter that opens in the build ----
      const padF = F(ctx, 'lowpass', 600, 1), padG = G(ctx, 0), padDuck = G(ctx, 1);
      const pads = CHORDS[0].map(f => { const o = O(ctx, 'sawtooth', f); o.detune.value = (Math.random() - 0.5) * 16; o.connect(padF); return o; });
      padF.connect(padG); padG.connect(padDuck); padDuck.connect(bus); padDuck.connect(verbIn);

      // ---- riser: noise sweep and a rising siren ----
      const rs = ctx.createBufferSource(); rs.buffer = nz; rs.loop = true; rs.start();
      const rF = F(ctx, 'bandpass', 400, 2.5), rG = G(ctx, 0);
      rs.connect(rF); rF.connect(rG); rG.connect(bus); rG.connect(verbIn);
      const siren = O(ctx, 'sawtooth', 200), sF = F(ctx, 'lowpass', 2000), sG = G(ctx, 0);
      siren.connect(sF); sF.connect(sG); sG.connect(bus); sG.connect(verbIn);

      function sidechain(t, dur) {
        [duck.gain, padDuck.gain].forEach(p => { p.cancelScheduledValues(t); p.setValueAtTime(0.12, t); p.linearRampToValueAtTime(1, t + dur * 0.8); });
      }

      // ---- song state ----
      let mode = 'groove';      // groove | build | gap | drop
      let build = 0;            // 0..1 how far into the build-up
      let dropAt = 0, dropUntil = 0, gapFrom = 0;
      let step = 0, nextT = ctx.currentTime + 0.1, bpm = 126;
      let speed = 0, load = 0, wobbleBar = 0, armed = true;

      function playStep(t, dur) {
        const pos = step % 16, bar = Math.floor(step / 16), chord = bar % 4;
        const energy = clamp(speed / 50, 0, 1);
        const moving = speed > 2 || load > 0.05;

        if (pos === 0) {
          pads.forEach((o, i) => o.frequency.setValueAtTime(CHORDS[chord][i], t));
          [b1, b2].forEach(o => o.frequency.setValueAtTime(ROOTS[chord] * 2, t));
          sub.frequency.setValueAtTime(ROOTS[chord], t);
          wobbleBar = [2, 2, 1, 4][Math.floor(Math.random() * 4)];
        }

        const m = mode === 'gap' && t < gapFrom ? 'build' : mode;
        if (m === 'drop') {
          if (t < dropAt + dur / 2) impact(t);
          if (pos % 4 === 0) { kick(t, 1.1); sidechain(t, dur * 4); }
          if (pos === 4 || pos === 12) { clap(t, 1.1); snare(t, 0.8); }
          hat(t, pos % 2 ? 1 : 0.6, pos % 4 === 2);
          // wobble: the filter snaps open and closes once per wobble period;
          // faster driving gives faster wobbles.
          const per = speed > 50 ? 1 : speed > 30 ? Math.min(2, wobbleBar) : wobbleBar;
          if (pos % per === 0) {
            const top = 900 + energy * 2600 + Math.random() * 600;
            bassF.frequency.cancelScheduledValues(t);
            bassF.frequency.setValueAtTime(top, t);
            bassF.frequency.exponentialRampToValueAtTime(110, t + dur * per * 0.95);
          }
          bassEnv.gain.setTargetAtTime(0.55, t, 0.005);
          padG.gain.setTargetAtTime(0.06, t, 0.1);
          padF.frequency.setTargetAtTime(3000, t, 0.1);
          if (t >= dropUntil) mode = 'groove';
        } else if (m === 'build') {
          // Snare roll speeds up as the build goes on.
          const every = build < 0.33 ? 4 : build < 0.66 ? 2 : 1;
          if (pos % every === 0) snare(t, 0.35 + build * 0.65, 1 + build * 0.5, 0.15 + build * 0.3);
          if (build < 0.5 && pos % 4 === 0) kick(t, 0.8 * (1 - build * 2));
          if (pos % 2 === 1) hat(t, 0.5 + build * 0.5);
          bassEnv.gain.setTargetAtTime(0, t, 0.1);
          padG.gain.setTargetAtTime(0.06 + build * 0.05, t, 0.2);
          padF.frequency.setTargetAtTime(600 + build * 5000, t, 0.2);
        } else if (m === 'gap') {
          // One beat of near-silence before the drop: the most important part.
          bassEnv.gain.setTargetAtTime(0, t, 0.01);
          padG.gain.setTargetAtTime(0, t, 0.02);
        } else {
          // Groove: layers fade in with speed.
          if (moving && pos % 4 === 0 && energy > 0.08) { kick(t, 0.6 + energy * 0.35); sidechain(t, dur * 4); }
          if (moving && (pos === 4 || pos === 12) && energy > 0.35) clap(t, 0.7);
          if (pos % 4 === 2) hat(t, 0.5 + energy * 0.5, energy > 0.6);
          if (energy > 0.7 && pos % 2 === 1) hat(t, 0.35);
          // offbeat house bass: short notes on the "and"
          if (moving && energy > 0.2 && pos % 4 === 2) {
            bassF.frequency.cancelScheduledValues(t);
            bassF.frequency.setValueAtTime(300 + energy * 700, t);
            bassF.frequency.exponentialRampToValueAtTime(150, t + dur * 1.6);
            bassEnv.gain.cancelScheduledValues(t);
            bassEnv.gain.setValueAtTime(0, t); bassEnv.gain.linearRampToValueAtTime(0.35, t + 0.01);
            bassEnv.gain.setTargetAtTime(0, t + dur * 1.3, 0.03);
          }
          padG.gain.setTargetAtTime(moving ? 0.05 : 0.07, t, 0.3);
          padF.frequency.setTargetAtTime(500 + energy * 1500, t, 0.3);
        }
        step++;
      }

      return {
        update(s) {
          speed = s.speed; load = s.load;
          const now = s.now;
          bpm = 124 + clamp(s.speed / 10, 0, 6);
          const dur = 60 / bpm / 4;

          // Song logic: the build-up runs from 50 to 80 km/h, and the drop
          // hits the moment you pass 80. It re-arms once you slow below 70.
          if (s.speed < 70 && mode !== 'drop' && mode !== 'gap') armed = true;
          if (armed && mode !== 'drop' && mode !== 'gap') {
            if (s.speed >= 80) {
              // Go quiet on the next beat, then drop one beat later.
              const beat = dur * 4;
              gapFrom = nextT + ((4 - step % 4) % 4) * dur;
              dropAt = gapFrom + beat;
              dropUntil = dropAt + 8 * 16 * dur;
              mode = 'gap'; build = 1; armed = false;
            } else if (s.speed > 50) { mode = 'build'; build = clamp((s.speed - 50) / 30, 0, 1); }
            else { mode = 'groove'; build = 0; }
          }

          // Riser follows the build.
          const b = mode === 'build' ? build : 0;
          rF.frequency.setTargetAtTime(300 + b * b * 9000, now, 0.08);
          rG.gain.setTargetAtTime(b * 0.22, now, mode === 'build' ? 0.1 : 0.01);
          siren.frequency.setTargetAtTime(180 + b * b * 900, now, 0.1);
          sG.gain.setTargetAtTime(b > 0.4 ? (b - 0.4) * 0.12 : 0, now, mode === 'build' ? 0.1 : 0.01);
          if (mode !== 'build') build = mode === 'gap' ? build : 0;

          // Sequencer: schedule every 16th note that falls in the next 150 ms.
          if (nextT < now) nextT = now + 0.02;
          while (nextT < now + 0.15) {
            if (mode === 'gap' && nextT >= dropAt - 1e-6) { mode = 'drop'; step = Math.ceil(step / 16) * 16; } // drop lands on beat one
            if (mode === 'gap' && nextT >= gapFrom) step++; else playStep(nextT, dur);
            nextT += dur;
          }
          return {};
        },
        stop() {
          stopAll([b1, b2, sub, ...pads, rs, siren, bus]);
          live.forEach(n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} });
        }
      };
    }
  });
})();
