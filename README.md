# CabinTones

Speed-reactive sounds for a car's built-in web browser. Open the page in the car, press **Start** and drive.
All sounds are generated live with the Web Audio API, so there are no audio files to find or mix.

## How it works
- **Speed:** the browser's location (GPS) API. Location never leaves the browser.
- **Acceleration and braking:** worked out from how fast the speed changes.
- **Sound:** each pack in `sounds.js` turns speed and acceleration into synthesizer settings.

## Sound packs
Starship, Jet turbine, Retro 8-bit, V8 muscle, Steam train, and "Your own loop" (any audio file you pick).

## Try it
Open `index.html` in any browser and choose **Test (parked)**. Hold the accelerate button to hear a pack rev up.

## Host it
Any static host works, for example GitHub Pages (Settings > Pages > Deploy from branch `main`).
The page must be served over HTTPS for location to work.

## Add a sound pack
Add an object to the `packs` list in `sounds.js` with `create(ctx, out)` returning `update(s)` and `stop()`.
`s` holds `speed` (km/h), `load` (0 to 1, accelerating), `brake` (0 to 1) and `now` (audio clock time).
