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

  let ctx = null, master = null, engine = null, watchId = null, wakeLock = null, lastFrame = 0;
  let lastPos = null;

  // ---------- UI ----------
  const packsEl = $('packs');
  packs.forEach(p => {
    const b = document.createElement('button');
    b.className = 'pack'; b.dataset.id = p.id;
    b.innerHTML = `<b>${p.name}</b><small>${p.desc}</small>`;
    b.onclick = () => selectPack(p.id);
    packsEl.appendChild(b);
  });
  function selectPack(id) {
    state.packId = id;
    localStorage.setItem('ct.pack', id);
    document.querySelectorAll('.pack').forEach(b => b.classList.toggle('active', b.dataset.id === id));
    $('customBox').hidden = id !== 'custom';
    if (state.running) startEngine();
  }
  selectPack(state.packId);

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

  $('volume').oninput = e => { if (master) master.gain.setTargetAtTime(+e.target.value, ctx.currentTime, 0.05); };

  function holdButton(el, key) {
    const on = e => { e.preventDefault(); state[key] = true; el.classList.add('pressed'); };
    const off = () => { state[key] = false; el.classList.remove('pressed'); };
    el.addEventListener('pointerdown', on);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => el.addEventListener(ev, off));
  }
  holdButton($('throttle'), 'throttle');
  holdButton($('brake'), 'braking');

  $('customFile').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    ensureAudio();
    await window.CabinTonesInit(ctx);
    try {
      window.CabinTonesCustomBuffer = await ctx.decodeAudioData(await file.arrayBuffer());
      if (state.running) startEngine();
    } catch (err) { alertStatus('Could not read that audio file.'); }
  };

  $('startBtn').onclick = () => state.running ? stop() : start();

  // ---------- audio ----------
  function ensureAudio() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = ctx.createDynamicsCompressor();
      master = ctx.createGain();
      master.gain.value = +$('volume').value;
      master.connect(comp); comp.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
  }
  function startEngine() {
    if (engine) engine.stop();
    const p = packs.find(p => p.id === state.packId) || packs[0];
    engine = p.create(ctx, master);
  }

  async function start() {
    ensureAudio();
    await window.CabinTonesInit(ctx);
    startEngine();
    state.running = true;
    $('startBtn').textContent = 'Stop'; $('startBtn').classList.add('on');
    if (state.mode === 'gps') startGps();
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) {}
    lastFrame = performance.now();
    requestAnimationFrame(frame);
    updateStatus();
  }
  function stop() {
    state.running = false;
    if (engine) { engine.stop(); engine = null; }
    stopGps();
    try { wakeLock && wakeLock.release(); } catch (e) {}
    $('startBtn').textContent = 'Start'; $('startBtn').classList.remove('on');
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
      let mps = pos.coords.speed;
      if (mps == null || isNaN(mps)) {
        mps = lastPos ? haversine(lastPos.coords, pos.coords) / Math.max(0.2, (pos.timestamp - lastPos.timestamp) / 1000) : 0;
      }
      lastPos = pos;
      state.target = Math.max(0, mps * 3.6);
      if (state.target < 2) state.target = 0; // ignore GPS jitter when parked
      state.gpsFix = true;
      updateStatus();
    }, err => {
      state.gpsFix = false;
      alertStatus(err.code === 1 ? 'Location was blocked. Allow it in the browser, or use Test mode.' : 'Waiting for GPS…');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  }
  function stopGps() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null; state.gpsFix = false; lastPos = null;
  }

  // ---------- main loop ----------
  function frame(t) {
    if (!state.running) return;
    const dt = clamp((t - lastFrame) / 1000, 0, 0.1);
    lastFrame = t;
    const prev = state.speed;

    if (state.mode === 'test') {
      // Simple car physics for trying sounds while parked.
      let a = -3; // coasting, km/h per second
      if (state.throttle) a = 14 * (1 - state.speed / 220);
      if (state.braking) a = -30;
      state.speed = clamp(state.speed + a * dt, 0, 220);
      state.load = state.throttle ? 1 : 0;
      state.brake = state.braking ? 1 : 0;
    } else {
      // GPS updates about once per second; glide toward the latest reading.
      state.speed += (state.target - state.speed) * (1 - Math.exp(-dt / 0.5));
      const accel = (state.speed - prev) / Math.max(dt, 0.001); // km/h per second
      const load = clamp(accel / 8, 0, 1);
      state.load += (Math.max(load, state.speed > 5 ? 0.15 : 0) - state.load) * 0.1;
      state.brake += (clamp(-accel / 10, 0, 1) - state.brake) * 0.1;
    }

    if (engine) engine.update({ speed: state.speed, load: state.load, brake: state.brake, now: ctx.currentTime });
    $('speed').textContent = Math.round(state.speed);
    $('loadBar').style.width = Math.round(state.load * 100) + '%';
    requestAnimationFrame(frame);
  }

  // ---------- status ----------
  let statusOverride = null;
  function alertStatus(msg) { statusOverride = msg; $('status').textContent = msg; }
  function updateStatus() {
    statusOverride = null;
    let s = 'Stopped';
    if (state.running) {
      if (state.mode === 'test') s = 'Test mode: hold the buttons below';
      else s = state.gpsFix ? 'GPS locked' : 'Waiting for GPS…';
    }
    $('status').textContent = s;
  }

  // Expose for automated tests.
  window.CabinTones = { state, start, stop, selectPack };
})();
