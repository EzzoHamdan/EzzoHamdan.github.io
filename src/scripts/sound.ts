// A quiet, slowly shifting major ninth chord. All sound is synthesized locally,
// and the audio graph only exists after an explicit press.
export function setupSound(button: HTMLButtonElement) {
  let context: AudioContext | undefined;
  let master: GainNode;
  let stopTimer: number;
  button.hidden = false;

  function createPad() {
    const audio = new AudioContext();
    master = audio.createGain();
    master.gain.value = 0;
    master.connect(audio.destination);
    [110, 164.81, 220.25, 277.18, 329.63, 493.88, 659.25].forEach((frequency, i) => {
      const tone = audio.createOscillator();
      tone.frequency.value = frequency;
      const volume = audio.createGain();
      volume.gain.value = 0.09 / (1 + i);
      const swell = audio.createOscillator();
      swell.frequency.value = 0.03 + 0.013 * i;
      const depth = audio.createGain();
      depth.gain.value = volume.gain.value * 0.9;
      swell.connect(depth).connect(volume.gain);
      tone.connect(volume).connect(master);
      tone.start();
      swell.start();
    });
    return audio;
  }

  button.addEventListener('click', () => {
    const enabled = button.getAttribute('aria-pressed') !== 'true';
    const audio = context ??= createPad();
    clearTimeout(stopTimer);
    if (enabled) void audio.resume();
    else stopTimer = window.setTimeout(() => audio.suspend(), 650);
    master.gain.setTargetAtTime(enabled ? 0.65 : 0, audio.currentTime, enabled ? 0.7 : 0.08);
    button.setAttribute('aria-pressed', String(enabled));
  });
}
