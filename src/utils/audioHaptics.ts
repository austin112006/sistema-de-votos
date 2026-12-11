let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playTone(
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  peakGain = 0.08
): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export function playOpenVotingSound(muted = false): void {
  if (muted) return;
  try {
    playTone(392.0, 0, 0.18, 'triangle', 0.08); // G4
    playTone(587.33, 0.14, 0.34, 'sine', 0.09); // D5
  } catch {
    // Audio playback blocked before user gesture
  }
}

export function playCountdownTickSound(muted = false, urgent = false): void {
  if (muted) return;
  try {
    playTone(urgent ? 880 : 660, 0, 0.09, 'sine', 0.06);
  } catch {
    // Ignore autoplay errors
  }
}

export function playCloseVotingSound(muted = false): void {
  if (muted) return;
  try {
    playTone(587.33, 0, 0.16, 'triangle', 0.08); // D5
    playTone(440.0, 0.14, 0.18, 'triangle', 0.08); // A4
    playTone(293.66, 0.28, 0.42, 'sine', 0.1); // D4
  } catch {
    // Ignore autoplay errors
  }
}

export function triggerHaptic(pattern: number | number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Haptics not supported
    }
  }
}
