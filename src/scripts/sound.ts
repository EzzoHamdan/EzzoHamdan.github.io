// A score in D major, two bars of 6/8 to each harmony. The melody leaves
// space for the previous notes to ring across the next change of bass.
const BEAT = 0.44;
const score = [
  { bass: 38, voices: [50, 57, 61, 66], melody: [69, 76, 74, 73] },
  { bass: 35, voices: [50, 54, 57, 62], melody: [69, 66, 62] },
  { bass: 31, voices: [47, 54, 57, 62], melody: [66, 69, 71, 74] },
  { bass: 33, voices: [49, 52, 59, 64], melody: [73, 71, 69] },
  { bass: 35, voices: [47, 54, 62, 66], melody: [74, 78, 76, 74] },
  { bass: 30, voices: [45, 52, 57, 61], melody: [73, 69, 64] },
  { bass: 31, voices: [50, 54, 59, 62], melody: [62, 69, 71, 66] },
  { bass: 33, voices: [52, 57, 59, 62], melody: [64, 66, 69] },
];

function createScore() {
  const audio = new AudioContext();
  const mix = audio.createGain();
  const master = audio.createGain();
  master.gain.value = 0;
  mix.connect(master).connect(audio.destination);

  // Stereo room with a diffuse tail. Generate its impulse only on first play.
  const room = audio.createConvolver();
  const impulse = audio.createBuffer(2, Math.ceil(audio.sampleRate * 3.8), audio.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const samples = impulse.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 4;
    }
  }
  room.buffer = impulse;
  const wet = audio.createGain();
  wet.gain.value = 0.42;
  mix.connect(room).connect(wet).connect(master);

  const strings = audio.createPeriodicWave(new Float32Array(7), new Float32Array([0, 1, .33, .18, .07, .04, .025]));
  function note(midi: number, time: number, volume: number, pan: number, sustained = false) {
    const amp = audio.createGain();
    const position = audio.createStereoPanner();
    position.pan.value = pan;
    amp.connect(position).connect(mix);
    const end = time + (sustained ? BEAT * 16 : 3.9);
    amp.gain.setValueAtTime(0, time);
    if (sustained) {
      amp.gain.linearRampToValueAtTime(volume, time + 1.8);
      amp.gain.linearRampToValueAtTime(volume * .8, time + BEAT * 10);
      amp.gain.linearRampToValueAtTime(0, end);
    } else {
      amp.gain.linearRampToValueAtTime(volume, time + .018);
      amp.gain.exponentialRampToValueAtTime(.00005, end);
    }
    // Two slightly detuned bows, or a struck key with a short, bright overtone.
    const hz = 440 * 2 ** ((midi - 69) / 12);
    for (const overtone of [false, true]) {
      const source = audio.createOscillator();
      source.frequency.value = hz;
      if (sustained) {
        source.setPeriodicWave(strings);
        source.detune.value = overtone ? 4 : -4;
      } else if (overtone) {
        source.frequency.value = hz * 2.003;
        const hammer = audio.createGain();
        hammer.gain.setValueAtTime(.28, time);
        hammer.gain.exponentialRampToValueAtTime(.0001, time + 1.2);
        source.connect(hammer).connect(amp);
        source.start(time);
        source.stop(time + 1.2);
        continue;
      }
      source.connect(amp);
      source.start(time);
      source.stop(end);
    }
  }

  let tick = 0;
  let next = .04;
  function schedule() {
    // Schedule on the audio clock so rendering a heavy frame can't delay a note.
    next = Math.max(next, audio.currentTime + .015);
    while (next < audio.currentTime + .32) {
      const progress = scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight);
      const flight = Math.sin(Math.PI * Math.min(1, Math.max(0, progress)));
      const phrase = Math.floor(tick / 12);
      const { bass, voices, melody } = score[phrase % score.length];
      const beat = tick % 12;
      if (beat === 0) {
        note(bass, next, .07, 0, true);
        voices.forEach((pitch, i) => note(pitch, next + i * .074, .033, i % 2 ? .55 : -.55, true));
      }
      const rhythm = phrase % 2 ? [0, 4, 7] : [0, 3, 5, 9];
      const pitch = melody[rhythm.indexOf(beat)];
      if (pitch) {
        note(pitch, next, .105, -.18);
        note(pitch, next + BEAT * 1.5, .026, .52);
      }
      if (flight > .08 && beat % 3 !== 0) {
        const index = (beat + Math.floor(phrase / score.length)) % voices.length;
        note(voices[index] + 12, next, .037 * flight, index % 2 ? .68 : -.68);
      }
      tick++;
      next += BEAT;
    }
  }
  return { audio, master, schedule };
}

// The waveform is opt-in. Keep a single transport so muting, switching tabs
// and resuming never stack soundtracks or restart the melody.
export function setupSound(button: HTMLButtonElement) {
  let player: ReturnType<typeof createScore> | undefined;
  let timer: number;
  let pause: number;
  button.hidden = false;

  function sync() {
    if (!player) return;
    const { audio, master, schedule } = player;
    clearInterval(timer);
    clearTimeout(pause);
    const active = button.getAttribute('aria-pressed') === 'true' && !document.hidden;
    master.gain.setTargetAtTime(active ? .62 : 0, audio.currentTime, active ? .24 : .06);
    if (active) {
      void audio.resume();
      schedule();
      timer = window.setInterval(schedule, 100);
    } else if (document.hidden) {
      void audio.suspend();
    } else {
      pause = window.setTimeout(() => audio.suspend(), 450);
    }
  }

  button.addEventListener('click', () => {
    player ??= createScore();
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    sync();
  });
  document.addEventListener('visibilitychange', sync);
}
