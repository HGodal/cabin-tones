// CabinTones silly packs: a kazoo "brrrm" racer, a clown car and a rubber duck.
// All synthesized live with the Web Audio API, like the rest.

(function () {
  const packs = window.CabinTonesPacks;
  if (!packs) return;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const set = (p, v, now, t = 0.05) => p.setTargetAtTime(v, now, t);
  const g = (ctx, v = 0) => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const f = (ctx, type, freq, q = 1) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = freq; n.Q.value = q; return n; };
  const o = (ctx, type, freq) => { const n = ctx.createOscillator(); n.type = type; n.frequency.value = freq; n.start(); return n; };
  const stopAll = list => list.forEach(n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} });
  function noiseBuf(ctx, secs = 1) {
    const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * secs), ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  // One-shot helper: builds a little graph that starts at time t and cleans up after.
  // Everything stops dur seconds after t (not after now), so a sound scheduled a
  // little ahead still plays in full.
  function oneShot(ctx, dest, dur, build, t = ctx.currentTime) {
    const out = g(ctx, 1); out.connect(dest);
    const nodes = build(out);
    const end = Math.max(t, ctx.currentTime) + dur + 0.1;
    nodes.forEach(n => n.stop && n.stop(end));
    setTimeout(() => stopAll([...nodes, out]), (end - ctx.currentTime + 0.4) * 1000);
  }
  // Pretend gearbox: 0..1 position within the current "gear", for shift-y sounds.
  function gearFrac(speed, tops) {
    let i = 0; while (i < tops.length - 1 && speed > tops[i]) i++;
    const lo = i ? tops[i - 1] : 0;
    return { gear: i, frac: clamp((speed - lo) / (tops[i] - lo), 0, 1.2) };
  }

  const silly = [];

  // 1. Kazoo racer: someone in the passenger seat going "brrrRRRMMM" into a
  // kazoo. A buzzing voice through vowel formants: "ooo" when idling, "aaa"
  // under throttle, and a "neeeow" every time it changes gear.
  silly.push({
    id: 'kazoo', name: 'Kazoo racer', desc: 'Brrrm brrrm, by mouth',
    create(ctx, out) {
      const bus = g(ctx, 1.9); bus.connect(out);
      const voice = o(ctx, 'sawtooth', 120);
      const vib = o(ctx, 'sine', 5.5), vibAmt = g(ctx, 3); vib.connect(vibAmt); vibAmt.connect(voice.frequency);
      const flutter = o(ctx, 'square', 28), flutAmt = g(ctx, 0); // the lip trill "rrrr"
      const amp = g(ctx, 0.6); flutter.connect(flutAmt); flutAmt.connect(amp.gain);
      const buzz = ctx.createWaveShaper(); const c = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; c[i] = Math.sign(x) * Math.pow(Math.abs(x), 0.6); }
      buzz.curve = c;
      voice.connect(amp); amp.connect(buzz);
      const F = [f(ctx, 'bandpass', 400, 6), f(ctx, 'bandpass', 900, 8), f(ctx, 'bandpass', 2500, 10)];
      const FG = [g(ctx, 1), g(ctx, 0.6), g(ctx, 0.25)];
      const level = g(ctx, 0);
      F.forEach((x, i) => { buzz.connect(x); x.connect(FG[i]); FG[i].connect(level); });
      level.connect(bus);
      let lastGear = 0, neeowUntil = 0;
      return {
        update(s) {
          const { gear, frac } = gearFrac(s.speed, [20, 45, 75, 110, 160, 230]);
          if (gear !== lastGear && s.speed > 3) neeowUntil = s.now + 0.35;
          lastGear = gear;
          let pitch = s.speed < 2 ? 95 + s.load * 120 : 110 + frac * 230 + s.load * 25;
          const neeow = s.now < neeowUntil;
          if (neeow) pitch *= 1.35;
          set(voice.frequency, pitch, s.now, neeow ? 0.03 : 0.08);
          // vowel: oo (300, 800) -> aa (750, 1200), ee on the shift "neeow"
          const a = neeow ? 0 : clamp(0.2 + s.load * 0.8, 0, 1);
          set(F[0].frequency, neeow ? 300 : 320 + a * 430, s.now);
          set(F[1].frequency, neeow ? 2200 : 800 + a * 400, s.now);
          set(flutter.frequency, 18 + s.speed / 6, s.now);
          set(flutAmt.gain, s.speed < 2 ? 0.55 : 0.25 + (1 - s.load) * 0.25, s.now);
          set(level.gain, s.speed < 2 && s.load < 0.05 ? 0.25 : 0.45 + s.load * 0.35, s.now, 0.1);
          set(vibAmt.gain, 2 + pitch * 0.02, s.now);
          return { gear: gear + 1 };
        },
        stop() { stopAll([voice, vib, flutter, bus]); }
      };
    }
  });

  // 2. Clown car: a slide whistle that climbs as you speed up and slides down
  // when you brake, a squeeze-toy "squeak squeak" when you set off, a "boing" when
  // you stop, and a tiny putt-putt engine underneath.
  silly.push({
    id: 'clown', name: 'Clown car', desc: 'Slide whistle, squeaks and boings',
    create(ctx, out) {
      const bus = g(ctx, 1.5); bus.connect(out);
      const whistle = o(ctx, 'sine', 500), wG = g(ctx, 0);
      const wob = o(ctx, 'sine', 6), wobA = g(ctx, 8); wob.connect(wobA); wobA.connect(whistle.frequency);
      const breath = ctx.createBufferSource(); breath.buffer = noiseBuf(ctx, 2); breath.loop = true; breath.start();
      const bF = f(ctx, 'bandpass', 500, 12), bG = g(ctx, 0);
      breath.connect(bF); bF.connect(bG); bG.connect(bus);
      whistle.connect(wG); wG.connect(bus);
      const nb = noiseBuf(ctx, 0.2);
      // A squeezed toy, not a car horn: a horn-like honk in the cabin can be
      // mistaken for another car.
      function honk(t, pitch) {
        oneShot(ctx, bus, 0.3, dest => {
          const r = o(ctx, 'triangle', pitch * 3), vib = o(ctx, 'sine', 32), va = g(ctx, pitch * 0.25), e = g(ctx, 0);
          vib.connect(va); va.connect(r.frequency);
          r.frequency.setValueAtTime(pitch * 2.6, t); r.frequency.linearRampToValueAtTime(pitch * 3.4, t + 0.07);
          r.frequency.linearRampToValueAtTime(pitch * 3, t + 0.2);
          e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(0.16, t + 0.02); e.gain.setValueAtTime(0.16, t + 0.12); e.gain.linearRampToValueAtTime(0, t + 0.2);
          r.connect(e); e.connect(dest);
          return [r, vib];
        }, t);
      }
      function boing(t) {
        oneShot(ctx, bus, 1.0, dest => {
          const s = o(ctx, 'triangle', 180), lfo = o(ctx, 'sine', 14), la = g(ctx, 90), e = g(ctx, 0);
          lfo.connect(la); la.connect(s.frequency);
          lfo.frequency.setValueAtTime(14, t); lfo.frequency.exponentialRampToValueAtTime(5, t + 0.9);
          la.gain.setValueAtTime(90, t); la.gain.exponentialRampToValueAtTime(5, t + 0.9);
          e.gain.setValueAtTime(0.4, t); e.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
          s.connect(e); e.connect(dest);
          return [s, lfo];
        }, t);
      }
      function putt(t, amp) {
        const src = ctx.createBufferSource(); src.buffer = nb; src.playbackRate.value = 0.6;
        const ff = f(ctx, 'lowpass', 300, 4), e = g(ctx, 0);
        e.gain.setValueAtTime(amp, t); e.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
        src.connect(ff); ff.connect(e); e.connect(bus); src.start(t, Math.random() * 0.1, 0.1);
        src.onended = () => e.disconnect();
      }
      let lastLoad = 0, lastSpeed = 0, nextPutt = 0, honkAt = -99, moving = false;
      return {
        update(s) {
          const target = 350 + s.speed * 11;
          set(whistle.frequency, target, s.now, s.brake > 0.1 ? 0.25 : 0.12);
          set(bF.frequency, target, s.now, 0.12);
          const active = s.load > 0.3 || s.brake > 0.2 ? 1 : 0;
          set(wG.gain, active * 0.16, s.now, 0.08);
          set(bG.gain, active * 0.35, s.now, 0.08);
          if (s.load > 0.5 && lastLoad <= 0.5 && s.now - honkAt > 4) { honkAt = s.now; honk(s.now + 0.02, 420); honk(s.now + 0.3, 420); }
          if (moving && s.speed < 0.5 && lastSpeed >= 0.5) boing(s.now + 0.02);
          if (s.speed > 3) moving = true; if (s.speed < 0.5) moving = false;
          lastLoad = s.load; lastSpeed = s.speed;
          const rate = 5 + s.speed / 4 + s.load * 6;
          while (nextPutt < s.now + 0.1) { nextPutt = Math.max(nextPutt, s.now) + 1 / rate * (0.8 + Math.random() * 0.4); putt(nextPutt, 0.9 + s.load * 0.6); }
        },
        stop() { stopAll([whistle, wob, breath, bus]); }
      };
    }
  });

  // 3. Rubber duck: a duck that quacks faster the faster you go, quacks
  // excitedly when you floor it, and squeaks like a squeezed bath toy when you
  // brake.
  silly.push({
    id: 'duck', name: 'Rubber duck', desc: 'Quacks with speed, squeaks on brakes',
    create(ctx, out) {
      const bus = g(ctx, 3); bus.connect(out);
      const nb = noiseBuf(ctx, 0.5);
      function quack(t, pitch, amp) {
        oneShot(ctx, bus, 0.25, dest => {
          const v = o(ctx, 'sawtooth', pitch), n = ctx.createBufferSource(); n.buffer = nb;
          const nose = f(ctx, 'bandpass', 1100, 5), body = f(ctx, 'bandpass', 2400, 4), e = g(ctx, 0), nG = g(ctx, 0.15);
          v.frequency.setValueAtTime(pitch * 1.15, t); v.frequency.exponentialRampToValueAtTime(pitch * 0.75, t + 0.18);
          nose.frequency.setValueAtTime(1300, t); nose.frequency.exponentialRampToValueAtTime(800, t + 0.18);
          e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(amp, t + 0.015); e.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
          v.connect(nose); v.connect(body); n.connect(nG); nG.connect(nose);
          nose.connect(e); body.connect(e); e.connect(dest);
          n.start(t);
          return [v, n];
        }, t);
      }
      function squeak(t) {
        oneShot(ctx, bus, 0.5, dest => {
          const s = o(ctx, 'sine', 1800), s2 = o(ctx, 'triangle', 3600), e = g(ctx, 0);
          const lfo = o(ctx, 'sine', 30), la = g(ctx, 120); lfo.connect(la); la.connect(s.frequency);
          s.frequency.setValueAtTime(1500, t); s.frequency.linearRampToValueAtTime(2400, t + 0.12); s.frequency.linearRampToValueAtTime(1900, t + 0.35);
          s2.frequency.setValueAtTime(3000, t); s2.frequency.linearRampToValueAtTime(4800, t + 0.12);
          e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(0.12, t + 0.03); e.gain.setValueAtTime(0.12, t + 0.3); e.gain.linearRampToValueAtTime(0, t + 0.4);
          const s2g = g(ctx, 0.15); s.connect(e); s2.connect(s2g); s2g.connect(e); e.connect(dest);
          return [s, s2, lfo];
        }, t);
      }
      let next = 0, lastBrake = 0, squeakAt = -99;
      return {
        update(s) {
          const idle = s.speed < 1 && s.load < 0.05;
          const rate = idle ? 0.4 : 1.2 + s.speed / 25 + s.load * 4; // quacks per second
          if (s.now > next) {
            const excited = s.load > 0.6;
            const pitch = (idle ? 260 : 280 + s.speed * 1.5) * (0.92 + Math.random() * 0.16) * (excited ? 1.15 : 1);
            quack(s.now + 0.02, pitch, 0.35 + s.load * 0.2);
            if (excited && Math.random() < 0.4) quack(s.now + 0.17, pitch * 1.08, 0.3); // double quack
            next = s.now + (0.6 + Math.random() * 0.8) / rate;
          }
          if (s.brake > 0.3 && lastBrake <= 0.3 && s.now - squeakAt > 1.5) { squeakAt = s.now; squeak(s.now + 0.02); }
          lastBrake = s.brake;
        },
        stop() { stopAll([bus]); }
      };
    }
  });

  const at = packs.findIndex(p => p.id === 'custom');
  packs.splice(at < 0 ? packs.length : at, 0, ...silly);
})();
