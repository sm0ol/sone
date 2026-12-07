import type { UiFoleyKind } from '../types/audio';
import { clamp, type ScheduledVoices } from './utils';

export type { UiFoleyKind };

// Per-AudioContext cached tiny 80ms noise buffer (0 KB external assets, zero per-click allocation)
const foleyNoiseCache = new WeakMap<AudioContext, AudioBuffer>();

function getFoleyNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const existing = foleyNoiseCache.get(ctx);
  if (existing) return existing;

  const length = Math.max(256, Math.floor(ctx.sampleRate * 0.08));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let lp = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Gentle analog rolloff so paper whispers never sound brittle
    lp += 0.55 * (white - lp);
    data[i] = lp;
  }
  foleyNoiseCache.set(ctx, buffer);
  return buffer;
}

/**
 * Dry, subtle (-18 dB to -15 dB), 0 KB synthesized tactile pen-and-paper micro-foley.
 * Strictly silent when masterVolume < 0.02 or when AudioContext is not running.
 */
export function playUiFoley(
  ctx: AudioContext,
  dest: AudioNode,
  kind: UiFoleyKind,
  masterVolume: number,
  voices?: ScheduledVoices
): void {
  if (ctx.state !== 'running') return;
  const vol = clamp(masterVolume, 0, 1);
  if (vol < 0.02) return;

  const now = ctx.currentTime + 0.002;
  const scale = Math.pow(vol, 1.05);

  switch (kind) {
    case 'mode': {
      // 32ms warm bandpass-filtered cotton-paper brush whisper (~1.5 kHz, ~ -17.5 dB)
      const noise = ctx.createBufferSource();
      noise.buffer = getFoleyNoiseBuffer(ctx);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450, now);
      bp.frequency.linearRampToValueAtTime(1640, now + 0.032);
      bp.Q.setValueAtTime(1.45, now);

      const env = ctx.createGain();
      const peak = 0.132 * scale;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.007);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.034);

      noise.connect(bp);
      bp.connect(env);
      env.connect(dest);

      noise.start(now, 0, 0.04);
      const cleanup = () => {
        noise.disconnect();
        bp.disconnect();
        env.disconnect();
      };
      if (voices) voices.track(noise, cleanup);
      else noise.onended = cleanup;
      break;
    }

    case 'toggle': {
      // 11ms crisp damped fountain-pen detent click (~920 Hz sine-pop + micro transient, ~ -17 dB)
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.011);

      const oscEnv = ctx.createGain();
      const oscPeak = 0.122 * scale;
      oscEnv.gain.setValueAtTime(0.0001, now);
      oscEnv.gain.linearRampToValueAtTime(oscPeak, now + 0.0015);
      oscEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.012);

      const tick = ctx.createBufferSource();
      tick.buffer = getFoleyNoiseBuffer(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2400, now);
      hp.Q.setValueAtTime(2.1, now);

      const tickEnv = ctx.createGain();
      tickEnv.gain.setValueAtTime(0.0001, now);
      tickEnv.gain.linearRampToValueAtTime(0.068 * scale, now + 0.001);
      tickEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.006);

      osc.connect(oscEnv);
      oscEnv.connect(dest);
      tick.connect(hp);
      hp.connect(tickEnv);
      tickEnv.connect(dest);

      osc.start(now);
      osc.stop(now + 0.016);
      tick.start(now, 0, 0.01);

      const cleanup = () => {
        osc.disconnect();
        oscEnv.disconnect();
        tick.disconnect();
        hp.disconnect();
        tickEnv.disconnect();
      };
      if (voices) voices.track(osc, cleanup, tick);
      else osc.onended = cleanup;
      break;
    }

    case 'skip': {
      // 25ms soft upward parchment turn whisper (~1.9 kHz, ~ -17.5 dB)
      const noise = ctx.createBufferSource();
      noise.buffer = getFoleyNoiseBuffer(ctx);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1580, now);
      bp.frequency.exponentialRampToValueAtTime(2240, now + 0.025);
      bp.Q.setValueAtTime(1.75, now);

      const env = ctx.createGain();
      const peak = 0.126 * scale;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.027);

      noise.connect(bp);
      bp.connect(env);
      env.connect(dest);

      noise.start(now, 0, 0.034);
      const cleanup = () => {
        noise.disconnect();
        bp.disconnect();
        env.disconnect();
      };
      if (voices) voices.track(noise, cleanup);
      else noise.onended = cleanup;
      break;
    }

    case 'stamp': {
      // 65ms warm muted wooden hanko-block thump (145 Hz -> 72 Hz) + faint paper press (~ -15 dB)
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(72, now + 0.055);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(340, now);

      const thumpEnv = ctx.createGain();
      const thumpPeak = 0.185 * scale;
      thumpEnv.gain.setValueAtTime(0.0001, now);
      thumpEnv.gain.linearRampToValueAtTime(thumpPeak, now + 0.004);
      thumpEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.066);

      // Cotton-paper press contact
      const press = ctx.createBufferSource();
      press.buffer = getFoleyNoiseBuffer(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150, now);
      bp.Q.setValueAtTime(1.2, now);

      const pressEnv = ctx.createGain();
      pressEnv.gain.setValueAtTime(0.0001, now);
      pressEnv.gain.linearRampToValueAtTime(0.075 * scale, now + 0.003);
      pressEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

      osc.connect(lp);
      lp.connect(thumpEnv);
      thumpEnv.connect(dest);

      press.connect(bp);
      bp.connect(pressEnv);
      pressEnv.connect(dest);

      osc.start(now);
      osc.stop(now + 0.072);
      press.start(now, 0, 0.03);

      const cleanup = () => {
        osc.disconnect();
        lp.disconnect();
        thumpEnv.disconnect();
        press.disconnect();
        bp.disconnect();
        pressEnv.disconnect();
      };
      if (voices) voices.track(osc, cleanup, press);
      else osc.onended = cleanup;
      break;
    }
  }
}
