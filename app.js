(function () {
  const packs = window.CabinTonesPacks;
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const state = {
    running: false,
    mode: 'gps',
    packId: localStorage.getItem('ct.pack') || 'starship',
    target: 0,     // latest measured speed, km/h
    speed: 0,      // smoothed speed, km/h
    load: 0, brake: 0,
    throttle: false, braking: false,
    gpsFix: false,
  };

  let ctx = null, master = null, lowCut = null, presence = null, drive = null, analyser = null, engine = null, watchId = null, wakeLock = null, lastFrame = 0;
  let lastPos = null;
  // GPS fixes become speed, acceleration and quick lift-off detection (gps.js).
  const tracker = window.CabinTonesSpeedTracker();

  // ---------- speedometer ----------
  const SVG = 'http://www.w3.org/2000/svg';
  const GAUGE_MAX = 200;          // km/h at the end of the dial
  const SWEEP = 135;              // degrees either side of 12 o'clock
  const POWER_SWEEP = 36;         // the small power/brake arc at the top
  const C = 200;
  const pt = (r, deg) => {
    const a = deg * Math.PI / 180;
    return [C + r * Math.sin(a), C - r * Math.cos(a)];
  };
  const arcPath = (r, from, to) => {
    const [x1, y1] = pt(r, from), [x2, y2] = pt(r, to);
    const large = Math.abs(to - from) > 180 ? 1 : 0, sweep = to > from ? 1 : 0;
    return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };
  const speedToDeg = v => -SWEEP + (clamp(v, 0, GAUGE_MAX) / GAUGE_MAX) * SWEEP * 2;

  $('track').setAttribute('d', arcPath(180, -SWEEP, SWEEP));
  $('arc').setAttribute('d', arcPath(180, -SWEEP, SWEEP));
  $('powerTrack').setAttribute('d', arcPath(104, -POWER_SWEEP, POWER_SWEEP));
  $('loadArc').setAttribute('d', arcPath(104, 0, POWER_SWEEP));
  $('brakeArc').setAttribute('d', arcPath(104, 0, -POWER_SWEEP));

  const ticks = [];
  for (let v = 0; v <= GAUGE_MAX; v += 10) {
    const major = v % 20 === 0, deg = speedToDeg(v);
    const [x1, y1] = pt(major ? 150 : 156, deg), [x2, y2] = pt(164, deg);
    const line = document.createElementNS(SVG, 'line');
    line.setAttribute('x1', x1); line.setAttribute('y1', y1);
    line.setAttribute('x2', x2); line.setAttribute('y2', y2);
    if (major) line.classList.add('major');
    $('ticks').appendChild(line);
    let label = null;
    if (major) {
      const [lx, ly] = pt(132, deg);
      label = document.createElementNS(SVG, 'text');
      label.setAttribute('x', lx.toFixed(1)); label.setAttribute('y', (ly + 5).toFixed(1));
      label.setAttribute('text-anchor', 'middle');
      label.textContent = v;
      $('ticks').appendChild(label);
    }
    ticks.push({ v, line, label });
  }

  const dash = (el, f) => {
    el.setAttribute('stroke-dasharray', `${(f * 1000).toFixed(1)} 1000`);
    el.style.opacity = f < 0.004 ? 0 : 1;
  };
  let shownSpeed = -1;
  function drawGauge() {
    const v = Math.round(state.speed);
    $('arc').setAttribute('stroke-dasharray', `${(clamp(state.speed / GAUGE_MAX, 0, 1) * 1000).toFixed(1)} 1000`);
    dash($('loadArc'), clamp(state.load, 0, 1));
    dash($('brakeArc'), clamp(state.brake, 0, 1));
    if (v !== shownSpeed) {
      shownSpeed = v;
      $('speed').textContent = v;
      ticks.forEach(t => {
        const lit = t.v <= v && v > 0;
        t.line.classList.toggle('lit', lit);
        if (t.label) t.label.classList.toggle('lit', lit);
      });
    }
  }

  // Packs with a gearbox report the current gear (1, 2, 3...) either as
  // update()'s return value { gear } or as an engine.gear property.
  let shownGear = null, shiftTimer = 0;
  function drawGear(gear) {
    const g = Number.isFinite(gear) && gear > 0 ? Math.round(gear) : null;
    if (g === shownGear) return;
    const box = $('gearBox');
    box.setAttribute('visibility', g ? 'visible' : 'hidden');
    if (g) {
      $('gearText').textContent = `Gear ${g}`;
      const w = Math.max(100, $('gearText').getComputedTextLength() + 40);
      $('gearPill').setAttribute('x', 200 - w / 2);
      $('gearPill').setAttribute('width', w);
      if (shownGear) {
        window.dispatchEvent(new CustomEvent('cabintones:gear', { detail: { gear: g, from: shownGear } }));
        box.classList.add('shift');
        clearTimeout(shiftTimer);
        shiftTimer = setTimeout(() => box.classList.remove('shift'), 60);
      }
    }
    shownGear = g;
  }

  // ---------- sound list ----------
  // Line icons, one stroke weight. Packs added later fall back to the speaker icon.
  const ICONS = {
    starship: '<path d="M12 2.8c2.9 2.2 4.3 5.4 4.3 9.2v4.2H7.7V12c0-3.8 1.4-7 4.3-9.2z"/><circle cx="12" cy="10" r="1.9"/><path d="M7.7 13.2 5 15.8V20l2.7-1.6M16.3 13.2 19 15.8V20l-2.7-1.6M10.4 19.2c.2 1.1.8 1.8 1.6 2.3.8-.5 1.4-1.2 1.6-2.3"/>',
    jet: '<path d="M10.5 4.5a1.5 1.5 0 0 1 3 0v4.8l7.5 4.6v2l-7.5-2.3v4.6l2.2 1.6v1.7L12 20.4l-3.7 1.1v-1.7l2.2-1.6v-4.6L3 15.9v-2l7.5-4.6z"/>',
    chip: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/><rect x="10" y="10" width="4" height="4" rx=".6"/><path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>',
    steam: '<path d="M6 10.5a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 6 16z"/><path d="M8.5 10.5h7v3h-7zM8.5 18.5 7 21.5M15.5 18.5l1.5 3"/><circle cx="9" cy="16" r=".4"/><circle cx="15" cy="16" r=".4"/><path d="M10 4.5a1.8 1.8 0 0 1 3.4-.8 1.6 1.6 0 0 1 2.6 1.3"/>',
    v8: '<rect x="7.5" y="3" width="9" height="8" rx="1.5"/><path d="M7.5 5.8h9M7.5 8h9M12 11l-1.6 6"/><circle cx="10.4" cy="18.6" r="2.4"/>',
    prop: '<circle cx="12" cy="12" r="1.7"/><path d="M12 10.3c-1.3-2.7-1.4-5.7 0-7.3 1.5 1.5 1.4 4.6 0 7.3z"/><path d="M12 10.3c-1.3-2.7-1.4-5.7 0-7.3 1.5 1.5 1.4 4.6 0 7.3z" transform="rotate(120 12 12)"/><path d="M12 10.3c-1.3-2.7-1.4-5.7 0-7.3 1.5 1.5 1.4 4.6 0 7.3z" transform="rotate(240 12 12)"/>',
    analog: '<path d="M2.5 12c1.6-5.3 3.2-5.3 4.8 0s3.2 5.3 4.8 0 3.2-5.3 4.8 0 3.2 5.3 4.6 0"/>',
    organ: '<path d="M3 20.5h18M5 20.5v-8M9 20.5V8M12 20.5V4.5M15 20.5V8M19 20.5v-8"/><path d="M8 11.5h2M11 8h2M14 11.5h2"/>',
    wind: '<path d="M3 8.5h10a2.5 2.5 0 1 0-2.5-2.5M3 12.5h15a3 3 0 1 1-3 3M3 16.5h7"/>',
    custom: '<path d="M9 18V5.5l11-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    tractor: '<circle cx="16.5" cy="16" r="4.5"/><circle cx="16.5" cy="16" r="1.2"/><circle cx="5.5" cy="18" r="2.5"/><path d="M8 18h4M3 15.5V12h9.5l1-6.5h4l1 5.5M7 12V8.5"/>',
    turbotractor: '<circle cx="16.5" cy="16" r="4.5"/><circle cx="16.5" cy="16" r="1.2"/><circle cx="5.5" cy="18" r="2.5"/><path d="M8 18h4M3 15.5V12h9.5l1-6.5h4l1 5.5M7 12V7M5.5 4.5h3"/>',
    v12: '<path d="M5 21V4M5 4.5c3.5-2 6.5 2 10.5 0V12c-4 2-7-2-10.5 0"/><path d="M8.5 4v8M12 5v8M5 8.2c3.5-2 6.5 2 10.5 0"/>',
    turbo: '<path d="M12 12a1.6 1.6 0 1 1 1.6 1.6A3.4 3.4 0 0 1 10.2 10a5.2 5.2 0 0 1 5.2-5.2 7 7 0 0 1 0 14H4"/>',
    vintage: '<path d="M3 14.5h2.5l2-4.5h6l3 4.5H21v3H3z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/><path d="M9.5 10V7.5h3V10"/>',
    kazoo: '<path d="M3 10.5h12.5l5 -2v7l-5-2H3z"/><path d="M8 10.5V8.5h3v2"/>',
    clown: '<circle cx="12" cy="12" r="3.2"/><path d="M4 12a8 8 0 0 1 16 0"/><circle cx="12" cy="4" r="1.2"/><path d="M6.5 18.5c3.5 2.5 7.5 2.5 11 0"/>',
    duck: '<path d="M8 11.5a3.5 3.5 0 1 1 6.6 1.6c2.6-.4 4.9-1.5 6-3.1.6 5.4-2.8 9.5-8.6 9.5-4.4 0-7.5-2.4-7.5-5.2 0-1.4 1.3-2.4 3.5-2.8z"/><path d="M8 10.2 5 10.8l2.8 1.1"/><circle cx="10.6" cy="10.4" r=".4"/>',
    bassdrop: '<rect x="4.5" y="2.5" width="15" height="19" rx="2.5"/><circle cx="12" cy="14.5" r="4.2"/><circle cx="12" cy="14.5" r="1.4"/><circle cx="12" cy="6.5" r="1.4"/>',
    rotary: '<path d="M12 3.5c4.2 2.4 7.4 7.9 7.4 12.7-4.2 2.4-10.6 2.4-14.8 0 0-4.8 3.2-10.3 7.4-12.7z"/><circle cx="12" cy="12.5" r="2.4"/>',
    boxer: '<path d="M2.5 9.5h4v5h-4zM17.5 9.5h4v5h-4zM6.5 12h11"/><rect x="9" y="8.5" width="6" height="7" rx="1"/>',
    superbike: '<circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/><path d="M5.5 16.5 9.5 10h5l4 6.5M9.5 10l3.5 6.5h-4M14 7.5h3l1.5 2.5"/>',
    rally: '<path d="M3 15.5l2-5h10l4 3h2v3.5H3z"/><circle cx="7" cy="17.5" r="2"/><circle cx="17" cy="17.5" r="2"/><path d="M7 10.5l1.5-3h5l2.5 3M2 20.5h3M9.5 20.5h2M15 21h4"/>',
    monster: '<path d="M4 12.5l2-4h9l3 4h2v3H4z"/><circle cx="7" cy="18" r="3.3"/><circle cx="17" cy="18" r="3.3"/><path d="M10 8.5V6h3v2.5"/>',
    lightcycle: '<path d="M3 17.5h18M5 17.5c0-3 2-5.5 5-6.5l5-1.5 4 2.5v5.5"/><circle cx="6" cy="17.5" r="2.5"/><circle cx="18" cy="17.5" r="2.5"/><path d="M2 21h6M13 21h9"/>',
    fighter: '<path d="M12 2.5l1.7 6 7.8 5.2v1.8l-7.8-2-.4 5 2.7 2v1.5L12 20.8 8 22v-1.5l2.7-2-.4-5-7.8 2v-1.8l7.8-5.2z"/><path d="M10.5 22.5l1.5 1 1.5-1"/>',
    _default: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11"/>',
  };
  const CHECK = '<svg class="check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7"/></svg>';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const packsEl = $('packs');
  // Packs with a `group` (like "Real recordings") get their own heading; the rest are "Synthesized".
  let lastGroup = null;
  const anyGroup = packs.some(p => p.group);
  packs.forEach(p => {
    const group = p.group || 'Synthesized';
    if (anyGroup && group !== lastGroup) {
      const h = document.createElement('h3');
      h.className = 'pack-group';
      h.textContent = group;
      packsEl.appendChild(h);
      lastGroup = group;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pack'; b.dataset.id = p.id;
    b.setAttribute('role', 'radio');
    b.innerHTML = `<span class="glyph"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[p.id] || p.icon || ICONS._default}</svg></span>` +
      `<span class="text"><b>${esc(p.name)}</b><small>${esc(p.desc)}</small></span>${CHECK}`;
    b.onclick = () => selectPack(p.id);
    packsEl.appendChild(b);
    if (p.id === 'custom') {
      const row = document.createElement('div');
      row.className = 'custom-row'; row.id = 'customBox'; row.hidden = true;
      row.innerHTML = `<label class="file-btn">Choose audio file<input type="file" id="customFile" accept="audio/*"></label>` +
        `<span class="file-name" id="customName">The loop speeds up and gets louder as you go faster.</span>`;
      packsEl.appendChild(row);
    }
  });
  packsEl.addEventListener('keydown', e => {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const i = packs.findIndex(p => p.id === state.packId);
    const next = packs[(i + keys[e.key] + packs.length) % packs.length];
    selectPack(next.id);
    packsEl.querySelector(`[data-id="${next.id}"]`).focus();
  });

  function selectPack(id) {
    if (!packs.some(p => p.id === id)) id = packs[0].id;
    state.packId = id;
    localStorage.setItem('ct.pack', id);
    document.querySelectorAll('.pack').forEach(b => {
      const on = b.dataset.id === id;
      b.setAttribute('aria-checked', on);
      b.tabIndex = on ? 0 : -1;
    });
    const box = $('customBox');
    if (box) box.hidden = id !== 'custom';
    if (state.running) startEngine();
  }
  selectPack(state.packId);
  const selected = packsEl.querySelector('[aria-checked="true"]');
  if (selected) selected.scrollIntoView({ block: 'nearest' });

  // ---------- mode, volume, pedals ----------
  document.querySelectorAll('.seg').forEach(b => b.onclick = () => {
    state.mode = b.dataset.mode;
    document.querySelectorAll('.seg').forEach(x => {
      const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-checked', on);
    });
    $('testBox').hidden = state.mode !== 'test';
    if (state.running) { state.mode === 'gps' ? startGps() : stopGps(); }
    state.target = state.mode === 'test' ? state.speed : state.target;
    updateStatus();
  });

  // Pops switch: lift-off pops and bangs on or off for every pack, remembered between visits. Off by default:
  // sudden bangs can startle a driver.
  window.CabinTonesSettings = window.CabinTonesSettings || {};
  const popsBtn = $('popsBtn');
  const paintPops = () => popsBtn.setAttribute('aria-checked', String(window.CabinTonesSettings.pops));
  window.CabinTonesSettings.pops = localStorage.getItem('ct.pops') === 'on'; // off until turned on
  paintPops();
  popsBtn.onclick = () => {
    window.CabinTonesSettings.pops = !window.CabinTonesSettings.pops;
    localStorage.setItem('ct.pops', window.CabinTonesSettings.pops ? 'on' : 'off');
    paintPops();
  };

  // Flutter switch: turbo "stu-tu-tu" on lift-off for every pack (flutter.js). Off until turned on, remembered between visits.
  const flutterBtn = $('flutterBtn');
  const paintFlutter = () => flutterBtn.setAttribute('aria-checked', String(window.CabinTonesSettings.flutter));
  window.CabinTonesSettings.flutter = localStorage.getItem('ct.flutter') === 'on';
  paintFlutter();
  flutterBtn.onclick = () => {
    window.CabinTonesSettings.flutter = !window.CabinTonesSettings.flutter;
    localStorage.setItem('ct.flutter', window.CabinTonesSettings.flutter ? 'on' : 'off');
    paintFlutter();
  };

  const vol = $('volume');
  // The slider uses a squared taper, which tracks how loud it sounds better than a straight line.
  // The top part of the slider is a loudness boost for when the car's own volume isn't enough:
  // past BOOST_FROM it drives the mix harder into the limiter, trims the deep bass that eats
  // headroom without carrying in a moving car, and lifts the presence range the ear hears best.
  const MAX_GAIN = 2;
  const BOOST_FROM = 0.7, BOOST_DRIVE_DB = 6, BOOST_PRESENCE_DB = 4, BOOST_HIGHPASS_HZ = 70;
  const DEFAULT_VOL = 0.75;
  const volGain = () => +vol.value * +vol.value * MAX_GAIN;
  const boost = () => Math.max(0, (+vol.value - BOOST_FROM) / (1 - BOOST_FROM));
  const savedVol = parseFloat(localStorage.getItem('ct.vol'));
  const oldVol = parseFloat(localStorage.getItem('ct.volume')); // old straight-line slider topping out at 0.85
  if (!isNaN(savedVol)) vol.value = savedVol;
  else if (!isNaN(oldVol)) vol.value = Math.max(DEFAULT_VOL, Math.sqrt(oldVol * 0.85 / MAX_GAIN));
  else vol.value = DEFAULT_VOL;
  const paintVol = () => {
    vol.style.setProperty('--fill', Math.round(vol.value * 100) + '%');
    vol.setAttribute('aria-valuetext', Math.round(vol.value * 100) + '%' + (boost() > 0 ? ', boosted' : ''));
  };
  paintVol();
  function applyVol(now) {
    if (!master) return;
    const b = boost(), t = ctx.currentTime, set = (param, v) => now ? param.setValueAtTime(v, t) : param.setTargetAtTime(v, t, 0.05);
    set(master.gain, volGain());
    set(drive.gain, Math.pow(10, b * BOOST_DRIVE_DB / 20));
    set(presence.gain, b * BOOST_PRESENCE_DB);
    set(lowCut.frequency, 20 + b * (BOOST_HIGHPASS_HZ - 20));
  }
  vol.oninput = () => {
    paintVol();
    localStorage.setItem('ct.vol', vol.value);
    applyVol(false);
  };

  function holdButton(el, key) {
    const on = e => { e.preventDefault(); state[key] = true; el.classList.add('pressed'); };
    const off = () => { state[key] = false; el.classList.remove('pressed'); };
    el.addEventListener('pointerdown', on);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => el.addEventListener(ev, off));
    el.addEventListener('contextmenu', e => e.preventDefault());
  }
  holdButton($('throttle'), 'throttle');
  holdButton($('brake'), 'braking');

  const customFile = $('customFile');
  if (customFile) customFile.onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    ensureAudio();
    await window.CabinTonesInit(ctx);
    try {
      window.CabinTonesCustomBuffer = await ctx.decodeAudioData(await file.arrayBuffer());
      $('customName').textContent = file.name;
      if (state.running) startEngine();
    } catch (err) { alertStatus('Could not read that audio file.'); }
  };

  $('startBtn').onclick = () => state.running ? stop() : start();

  // ---------- full screen ----------
  const fsBtn = $('fullscreenBtn');
  const root = document.documentElement;
  const fsEnabled = document.fullscreenEnabled || document.webkitFullscreenEnabled;
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  if (fsEnabled) {
    fsBtn.hidden = false;
    fsBtn.onclick = () => {
      if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
    };
    const sync = () => {
      const on = !!fsElement();
      root.classList.toggle('is-fullscreen', on);
      fsBtn.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
  }

  // ---------- audio ----------
  const LIMIT_DB = -2, LIMIT_REL = 0.08, CLIP_KNEE = 0.85;
  function ensureAudio() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = ctx.createDynamicsCompressor();
      master = ctx.createGain();
      // Volume boost stages (see applyVol): bass trim and presence lift before the bus
      // compressor, extra drive after it.
      lowCut = ctx.createBiquadFilter(); lowCut.type = 'highpass'; lowCut.Q.value = 0.6;
      presence = ctx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 2800; presence.Q.value = 0.8;
      drive = ctx.createGain();
      // After the gentle bus compressor: a fast limiter, then a soft clipper that
      // rounds off anything the limiter is too slow to catch, so loud pops never
      // reach the speakers as crackle.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = LIMIT_DB; limiter.knee.value = 0; limiter.ratio.value = 20;
      limiter.attack.value = 0.001; limiter.release.value = LIMIT_REL;
      const clip = ctx.createWaveShaper(), curve = new Float32Array(4096);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1, a = Math.abs(x);
        curve[i] = Math.sign(x) * (a < CLIP_KNEE ? a : CLIP_KNEE + (0.95 - CLIP_KNEE) * Math.tanh((a - CLIP_KNEE) / (0.95 - CLIP_KNEE))); // never above 0.95
      }
      clip.curve = curve; clip.oversample = '4x';
      master.connect(lowCut); lowCut.connect(presence); presence.connect(comp); comp.connect(limiter);
      limiter.connect(drive); drive.connect(clip); clip.connect(ctx.destination);
      applyVol(true);
      // A side tap on the final mix, so Party mode can dance to the sound.
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      clip.connect(analyser);
    }
    if (ctx.state === 'suspended') ctx.resume();
  }
  // Each pack gets its own trim (in dB) so they all play at about the same loudness,
  // and switching packs doesn't blast or seem to go quiet. Set from each pack's
  // measured loudness at full throttle in a scripted test drive, aiming for about
  // -11.5 LUFS at full volume. A pack object can override it with its own `trim`.
  const TRIM_DB = {
    'analog': 0.1,
    'bassdrop': -1.1,
    'boxer': -8.3,
    'chip': 1.3,
    'clown': -3.2,
    'crescendo': -1.5,
    'duck': 4.1,
    'fart-classic': -0.9,
    'fart-holdit': -1.5,
    'fart-squeaker': -3.4,
    'fart-tuba': 2.0,
    'fart-wet': -0.6,
    'fighter': -7.6,
    'jet': -3.9,
    'kazoo': -1.1,
    'lightcycle': -4.4,
    'monster': -5.8,
    'organ': -2.3,
    'prop': -3.1,
    'rally': -3.9,
    'rec-boxer': 2.9,
    'rec-diesel': 3.0,
    'rec-dyno': -0.7,
    'rec-f1': -0.8,
    'rec-flatv8': 2.2,
    'rec-hillclimb': 0.0,
    'rec-muscle': 4.3,
    'rec-v10': 3.5,
    'rotary': -2.5,
    'starship': 0.7,
    'steam': 4.0,
    'superbike': -4.8,
    'tractor': -5.7,
    'turbo': -4.7,
    'turbotractor': -5.6,
    'v12': -9.4,
    'v8': -8.4,
    'vintage': -4.8,
    'wind': 8.0,
  };
  let trim = null;
  function startEngine() {
    if (engine) engine.stop();
    if (trim) { const old = trim; setTimeout(() => { try { old.disconnect(); } catch (e) {} }, 300); }
    const p = packs.find(p => p.id === state.packId) || packs[0];
    trim = ctx.createGain();
    trim.gain.value = Math.pow(10, (p.trim != null ? p.trim : TRIM_DB[p.id] || 0) / 20);
    trim.connect(master);
    engine = p.create(ctx, trim);
  }

  function setStartButton(on) {
    $('startLabel').textContent = on ? 'Stop' : 'Start';
    $('startBtn').classList.toggle('on', on);
  }

  // Bumped on every Start and Stop, so a slow start that was overtaken by a
  // later tap (a double tap, or Stop while loading) gives up instead of playing.
  let session = 0;
  async function start() {
    if (state.running) return;
    const my = ++session;
    ensureAudio();
    await window.CabinTonesInit(ctx);
    if (my !== session || state.running) return;
    startEngine();
    state.running = true;
    setStartButton(true);
    updateStatus();
    if (state.mode === 'gps') startGps(); // may replace the status with an error, so it goes after
    lastFrame = performance.now();
    requestAnimationFrame(frame);
    keepAwake();
    // Render the heavier engine packs in the background so switching to them is instant.
    if (window.CabinTonesEngines && window.CabinTonesEngines.prewarm) setTimeout(() => window.CabinTonesEngines.prewarm(ctx), 1500);
  }
  // The browser drops the screen wake lock whenever the page is hidden; ask again when it comes back.
  async function keepAwake() {
    if (!state.running || document.visibilityState !== 'visible') return;
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) {}
  }
  document.addEventListener('visibilitychange', keepAwake);
  // Packs report problems (like recordings that would not load) through this event.
  window.addEventListener('cabintones:problem', e => { if (state.running) alertStatus(e.detail || 'Something went wrong with this sound.'); });
  function stop() {
    session++;
    state.running = false;
    if (engine) { engine.stop(); engine = null; }
    stopGps();
    try { wakeLock && wakeLock.release(); } catch (e) {}
    wakeLock = null;
    setStartButton(false);
    state.load = 0; state.brake = 0;
    drawGauge();
    drawGear(null);
    updateStatus();
  }

  // ---------- GPS ----------
  function haversine(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b.latitude - a.latitude) * r, dLon = (b.longitude - a.longitude) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function startGps() {
    if (watchId !== null) return;
    if (!navigator.geolocation) { alertStatus('This browser has no location access. Try Test mode.'); return; }
    watchId = navigator.geolocation.watchPosition(pos => {
      if (lastPos && pos.timestamp === lastPos.timestamp) return; // the same fix delivered twice
      let mps = pos.coords.speed;
      if (mps == null || isNaN(mps)) {
        mps = lastPos ? haversine(lastPos.coords, pos.coords) / Math.max(0.2, (pos.timestamp - lastPos.timestamp) / 1000) : 0;
      }
      lastPos = pos;
      let kmh = Math.max(0, mps * 3.6);
      if (kmh < 2) kmh = 0; // ignore GPS jitter when parked
      state.target = kmh;
      // A lift-off drops the throttle at once, so pops and flutter fire on this fix
      // instead of after the smoothing has caught up.
      if (tracker.addFix(performance.now() / 1000, kmh)) state.load = Math.min(state.load, 0.1);
      state.gpsFix = true;
      updateStatus();
    }, err => {
      state.gpsFix = false;
      if (err.code === 1) alertStatus('Location was blocked. Allow it in the browser, or use Test mode.');
      else alertStatus('Waiting for GPS…', 'waiting');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  }
  function stopGps() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null; state.gpsFix = false; lastPos = null; tracker.reset();
  }

  // ---------- main loop ----------
  function frame(t) {
    if (!state.running) return;
    const dt = clamp((t - lastFrame) / 1000, 0, 0.1);
    lastFrame = t;

    if (state.mode === 'test') {
      // Simple car physics for trying sounds while parked.
      let a = -3; // coasting, km/h per second
      if (state.throttle) a = 14 * (1 - state.speed / 220);
      if (state.braking) a = -30;
      state.speed = clamp(state.speed + a * dt, 0, 220);
      state.load = state.throttle ? 1 : 0;
      state.brake = state.braking ? 1 : 0;
    } else {
      // GPS updates about once a second. gps.js carries the speed along the
      // acceleration between fixes and spots lift-offs on the first fix after them.
      const now = t / 1000;
      const accel = tracker.accel(now); // km/h per second
      const predicted = tracker.hasFix() ? tracker.predict(now) : state.target;
      state.speed += (predicted - state.speed) * (1 - Math.exp(-dt / (tracker.lifting ? 0.15 : 0.3)));
      const k = 1 - Math.exp(-dt / 0.25);
      const load = clamp(accel / 8, 0, 1);
      state.load += (Math.max(load, state.speed > 5 ? 0.15 : 0) - state.load) * k;
      state.brake += (clamp(-accel / 10, 0, 1) - state.brake) * k;
    }

    let info = null;
    if (engine) info = engine.update({ speed: state.speed, load: state.load, brake: state.brake, now: ctx.currentTime });
    drawGauge();
    drawGear(info && info.gear != null ? info.gear : engine && engine.gear);
    requestAnimationFrame(frame);
  }

  // ---------- status ----------
  function setStatus(text, kind) {
    $('statusText').textContent = text;
    $('status').dataset.state = kind;
  }
  function alertStatus(msg, kind = 'error') { setStatus(msg, kind); }
  function updateStatus() {
    if (!state.running) return setStatus('Stopped', 'idle');
    if (state.mode === 'test') return setStatus('Test mode: hold the pedals below', 'test');
    setStatus(state.gpsFix ? 'GPS locked' : 'Waiting for GPS…', state.gpsFix ? 'locked' : 'waiting');
  }

  drawGauge();
  updateStatus();

  // Expose for automated tests.
  window.CabinTones = { state, start, stop, selectPack, get analyser() { return analyser; }, get ctx() { return ctx; }, get master() { return master; } };
})();
