export class FrontierAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windGain: GainNode | null = null;
  private timeScale = 1.0;
  private lastScreamAt = 0;
  private lastImpactAt = 0;
  private loadingStarted = false;
  public muted = false;

  private buffers: Partial<
    Record<
      | 'bodyDrop'
      | 'bodyFall'
      | 'heavyFall'
      | 'screamHorror'
      | 'screamPain1'
      | 'screamPain2'
      | 'explosion'
      | 'reload'
      | 'gunshot',
      AudioBuffer
    >
  > = {};

  private readonly soundUrls: Record<
    | 'bodyDrop'
    | 'bodyFall'
    | 'heavyFall'
    | 'screamHorror'
    | 'screamPain1'
    | 'screamPain2'
    | 'explosion'
    | 'reload'
    | 'gunshot',
    string
  > = {
    bodyDrop: '/assets/aistudio/imagne_impossible-horror-body-drop-152091_40a7f0f5.mp3',
    bodyFall: '/assets/aistudio/freesound_community-body-fall-47877_cba73e8e.mp3',
    heavyFall: '/assets/aistudio/universfield-heavy-body-fall-352446_e25f1d65.mp3',
    screamHorror: '/assets/aistudio/universfield-male-horror-scream-123080_184bf1d9.mp3',
    screamPain1: '/assets/aistudio/universfield-man-pain-scream-567203_374d10b2.mp3',
    screamPain2: '/assets/aistudio/universfield-man-pain-scream-02-567205_04effa7f.mp3',
    explosion: '/assets/aistudio/soundreality-explosion-fx-343683_af7232b2.mp3',
    reload: '/assets/aistudio/freesound_community-gun-load-88938_768f770b.mp3',
    gunshot: '/assets/aistudio/freesound_community-submachine-gun-79846_05be5a0b.mp3',
  };

  public unlock() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.createNoiseBuffer();
      this.startAmbientCityHum();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.loadingStarted && this.ctx) {
      this.loadingStarted = true;
      this.preloadSamples();
    }
  }

  public setTimeScale(scale: number) {
    this.timeScale = Math.max(0.35, Math.min(1.5, scale));
  }

  private async preloadSamples() {
    if (!this.ctx) return;
    const entries = Object.entries(this.soundUrls) as [keyof FrontierAudio['buffers'], string][];
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          if (!this.ctx) return;
          const decoded = await this.ctx.decodeAudioData(arr);
          this.buffers[key] = decoded;
        } catch {
          // Graceful fallback to procedural audio if decoding fails
        }
      }),
    );
  }

  private playBuffer(
    key: keyof FrontierAudio['buffers'],
    volume: number,
    playbackRate = 1.0,
    maxDuration?: number,
  ): boolean {
    if (this.muted || !this.ctx) return false;
    const buf = this.buffers[key];
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.28, playbackRate * this.timeScale);
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain).connect(this.ctx.destination);
    const now = this.ctx.currentTime;
    src.start(now);
    if (maxDuration && maxDuration > 0) {
      src.stop(now + maxDuration / Math.max(0.35, this.timeScale));
    }
    return true;
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.windGain && this.ctx) {
      this.windGain.gain.setTargetAtTime(m ? 0 : 0.018, this.ctx.currentTime, 0.15);
    }
  }

  private createNoiseBuffer() {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const len = sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  private startAmbientCityHum() {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 170;

    const gain = this.ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.018;
    this.windGain = gain;

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.06;
    lfoGain.gain.value = 55;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();

    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start();
  }

  public playGunshot(isNpc = false) {
    if (this.muted || !this.ctx) return;
    const rate = isNpc ? 0.94 + Math.random() * 0.2 : 1.14 + Math.random() * 0.1;
    if (this.playBuffer('gunshot', isNpc ? 0.28 : 0.56, rate)) return;

    if (!this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const vol = isNpc ? 0.2 : 0.4;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1250, now);
    filter.frequency.exponentialRampToValueAtTime(190, now + 0.24);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.3);
  }

  public playShotgun() {
    if (this.muted || !this.ctx) return;
    // Deep pitched-down gun sample layered with heavy chest thump
    const played = this.playBuffer('gunshot', 0.85, 0.66 + Math.random() * 0.06);
    const now = this.ctx.currentTime;
    const sub = this.ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(135, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.28);
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(played ? 0.42 : 0.65, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    sub.connect(sGain).connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + 0.34);

    if (!played && this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2100, now);
      filter.frequency.exponentialRampToValueAtTime(140, now + 0.48);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.55, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
      src.connect(filter).connect(gain).connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.55);
    }
  }

  public playRepeater() {
    if (this.muted || !this.ctx) return;
    if (this.playBuffer('gunshot', 0.64, 0.96 + Math.random() * 0.09)) return;
    this.playGunshot(false);
  }

  public playDeagle() {
    if (this.muted || !this.ctx) return;
    const played = this.playBuffer('gunshot', 0.88, 0.78 + Math.random() * 0.06);
    const now = this.ctx.currentTime;
    const punch = this.ctx.createOscillator();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(190, now);
    punch.frequency.exponentialRampToValueAtTime(42, now + 0.19);
    const pGain = this.ctx.createGain();
    pGain.gain.setValueAtTime(played ? 0.36 : 0.6, now);
    pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
    punch.connect(pGain).connect(this.ctx.destination);
    punch.start(now);
    punch.stop(now + 0.22);
    if (!played) this.playGunshot(false);
  }

  private lastCasingAt = 0;
  public playShellCasing() {
    if (this.muted || !this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCasingAt < 55) return;
    this.lastCasingAt = nowMs;
    const now = this.ctx.currentTime;
    const base = 3900 + Math.random() * 900;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.88, now + 0.05);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.03, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playSlideRack() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Two crisp metallic snaps: rack back + slam forward
    [
      { t: 0, f: 980, g: 0.075 },
      { t: 0.095, f: 1420, g: 0.09 },
    ].forEach(({ t, f, g }) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.45, now + t + 0.055);
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(g, now + t);
      gain.gain.exponentialRampToValueAtTime(0.001, now + t + 0.065);
      osc.connect(gain).connect(this.ctx!.destination);
      osc.start(now + t);
      osc.stop(now + t + 0.07);
    });
  }

  public playImpact(strength = 1) {
    if (this.muted || !this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastImpactAt < 65) return;
    this.lastImpactAt = nowMs;

    const vol = Math.min(0.85, Math.max(0.28, 0.42 * strength));
    let key: 'bodyDrop' | 'bodyFall' | 'heavyFall';
    if (strength >= 1.15) {
      key = Math.random() < 0.5 ? 'heavyFall' : 'bodyDrop';
    } else if (strength >= 0.7) {
      const r = Math.random();
      key = r < 0.34 ? 'bodyFall' : r < 0.68 ? 'heavyFall' : 'bodyDrop';
    } else {
      key = Math.random() < 0.7 ? 'bodyFall' : 'bodyDrop';
    }
    const rate = 0.9 + Math.random() * 0.22;
    if (this.playBuffer(key, vol, rate)) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.4, 0.22 * strength), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playScream(kind: 'pain' | 'horror' = 'pain', volume = 0.52) {
    if (this.muted || !this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastScreamAt < 260) return;
    this.lastScreamAt = nowMs;

    let key: 'screamHorror' | 'screamPain1' | 'screamPain2';
    if (kind === 'horror') {
      key = Math.random() < 0.72 ? 'screamHorror' : 'screamPain2';
    } else {
      key = Math.random() < 0.5 ? 'screamPain1' : 'screamPain2';
    }
    const rate = 0.92 + Math.random() * 0.16;
    this.playBuffer(key, Math.min(0.75, volume), rate, 2.1);
  }

  public playExplosion() {
    if (this.muted || !this.ctx) return;
    if (this.playBuffer('explosion', 0.85, 0.94 + Math.random() * 0.1)) return;

    if (!this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(950, now);
    filter.frequency.exponentialRampToValueAtTime(70, now + 1.3);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.62, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 1.5);
  }

  public playCarCrash(severity = 1) {
    if (this.muted || !this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastImpactAt < 90) return;
    this.lastImpactAt = nowMs;
    const sev = Math.max(0.25, Math.min(1.5, severity));

    // Heavy crunch from uploaded impact samples
    this.playBuffer(sev > 0.85 ? 'heavyFall' : 'bodyDrop', Math.min(0.95, 0.55 * sev), 0.72 + Math.random() * 0.16);
    if (sev > 0.95) {
      this.playBuffer('explosion', Math.min(0.45, 0.24 * sev), 0.85, 0.65);
    }

    // Crisp metallic crumple burst
    if (this.noiseBuffer) {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1400, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.28);
      filter.Q.value = 1.4;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(Math.min(0.45, 0.22 * sev), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      src.connect(filter).connect(gain).connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.34);
    }
  }

  public playLasso() {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + 0.14);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.28);
    filter.Q.value = 3;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.32);
  }

  public playFootstep(isVehicle = false) {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = isVehicle ? 'lowpass' : 'bandpass';
    filter.frequency.value = isVehicle ? 130 + Math.random() * 60 : 320 + Math.random() * 110;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(isVehicle ? 0.05 : 0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isVehicle ? 0.09 : 0.055));
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.1);
  }

  public playWhistle() {
    if (this.muted || !this.ctx) return;
    // Modern vehicle key-fob / horn double beep
    const now = this.ctx.currentTime;
    [0, 0.14].forEach((offset) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(480, now + offset);
      osc.frequency.setValueAtTime(600, now + offset + 0.02);
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(0.08, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.09);
      osc.connect(gain).connect(this.ctx!.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.1);
    });
  }

  public playReload() {
    if (this.muted || !this.ctx) return;
    if (this.playBuffer('reload', 0.62, 1.0)) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.14;
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(680 + i * 190, t);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.055, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.05);
    }
  }

  public playCoin() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [1318, 1760].forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(0.1, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.2);
      osc.connect(gain).connect(this.ctx!.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.22);
    });
  }

  public playHonor(up: boolean) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const notes = up ? [392, 494, 587] : [220, 207, 175];
    notes.forEach((f, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = up ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(f, now + i * 0.11);
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(up ? 0.075 : 0.05, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.35);
      osc.connect(gain).connect(this.ctx!.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.38);
    });
  }

  public playDeadEye(entering: boolean) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(entering ? 150 : 62, now);
    osc.frequency.exponentialRampToValueAtTime(entering ? 42 : 130, now + 0.35);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  public playWantedSting() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [110, 165, 220].forEach((f) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      const filter = this.ctx!.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 540;
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
      osc.connect(filter).connect(gain).connect(this.ctx!.destination);
      osc.start(now);
      osc.stop(now + 0.8);
    });
  }

  public dispose() {
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
