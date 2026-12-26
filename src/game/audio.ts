/** All sound is synthesised, so there is nothing to download. */
export function createAudio() {
  let ctx: AudioContext | null = null;
  let out: GainNode;
  let noise: AudioBuffer;
  let muted = false;

  function unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      out = ctx.createGain();
      out.gain.value = muted ? 0 : 0.7;
      out.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const wind = hiss(0, 'bandpass', 420, 0.05, 1e9);
      if (wind) wind.loop = true;
    }
    void ctx.resume();
  }

  function env(gain: number, dur: number) {
    const g = ctx!.createGain();
    g.gain.setValueAtTime(gain, ctx!.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0008, ctx!.currentTime + Math.min(dur, 30));
    g.connect(out);
    return g;
  }

  function hiss(delay: number, type: BiquadFilterType, freq: number, gain: number, dur: number) {
    if (!ctx) return null;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime + delay);
    if (dur < 1e8) g.gain.exponentialRampToValueAtTime(0.0008, ctx.currentTime + delay + dur);
    src.connect(f).connect(g).connect(out);
    src.start(ctx.currentTime + delay);
    if (dur < 1e8) src.stop(ctx.currentTime + delay + dur);
    return src;
  }

  function tone(type: OscillatorType, from: number, to: number, gain: number, dur: number) {
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(to, ctx.currentTime + dur);
    o.connect(env(gain, dur));
    o.start();
    o.stop(ctx.currentTime + dur);
  }

  return {
    unlock,
    toggle() { muted = !muted; if (ctx) out.gain.value = muted ? 0 : 0.7; return muted; },
    hit(power: number) {
      hiss(0, 'highpass', 1800, 0.25 + power * 0.5, 0.09);
      tone('triangle', 520 + power * 200, 140, 0.35 + power * 0.3, 0.12);
    },
    whiff() { hiss(0, 'bandpass', 900, 0.25, 0.22); },
    net() { hiss(0, 'lowpass', 600, 0.4, 0.2); },
    land() { hiss(0, 'lowpass', 500, 0.45, 0.14); tone('sine', 130, 55, 0.4, 0.14); },
    drum() { tone('sine', 190, 60, 0.7, 0.35); },
  };
}
