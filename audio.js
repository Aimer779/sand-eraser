(function (global) {
  'use strict';

  var NS = (global.SandEraser = global.SandEraser || {});

  // Healing D major / B minor 9th harmonic palette
  var CHORDS = [
    {
      pad: [146.83, 220.0, 329.63, 369.99],
      melody: [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25]
    },
    {
      pad: [123.47, 185.0, 220.0, 293.66],
      melody: [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 739.99]
    },
    {
      pad: [98.0, 146.83, 220.0, 246.94],
      melody: [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25]
    },
    {
      pad: [110.0, 164.81, 185.0, 246.94],
      melody: [293.66, 329.63, 369.99, 440.0, 493.88, 587.33]
    }
  ];

  function SandAudio() {
    this.ctx = null;
    this.enabled = true;
    this.musicEnabled = true;
    this.unlocked = false;
    this.pausedVisibility = false;

    this.masterGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.reverbNode = null;
    this.grainNoiseBuf = null;

    this.sweepGain = null;
    this.pourGain = null;
    this.carveGain = null;

    this._sweepFilter = null;
    this._carveTimer = 0;
    this._pourTimer = 0;
    this._grainTickCd = 0;

    this._chordIdx = 0;
    this._padTimer = 0.25;
    this._noteTimer = 1.4;
    this._lastNoteFreq = 0;
  }

  SandAudio.prototype._connectPanned = function (ctx, node, pan, dest) {
    if (typeof ctx.createStereoPanner === 'function') {
      var panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      node.connect(panner);
      panner.connect(dest);
    } else {
      node.connect(dest);
    }
  };

  SandAudio.prototype._buildReverbIR = function (ctx, seconds, decay) {
    var rate = ctx.sampleRate || 44100;
    var len = Math.max(1, Math.floor(rate * seconds));
    var buf = ctx.createBuffer(2, len, rate);
    var chL = buf.getChannelData(0);
    var chR = buf.getChannelData(1);
    var lastL = 0;
    var lastR = 0;
    var damp = 0.78;
    for (var i = 0; i < len; i++) {
      var env = Math.pow(1 - i / len, decay);
      var wL = (Math.random() * 2 - 1) * env;
      var wR = (Math.random() * 2 - 1) * env;
      lastL = lastL * damp + wL * (1 - damp);
      lastR = lastR * damp + wR * (1 - damp);
      chL[i] = lastL * 0.55;
      chR[i] = lastR * 0.55;
    }
    return buf;
  };

  SandAudio.prototype._buildGranularSandBuffer = function (ctx, seconds, grainsPerSec, lowpassCoeff) {
    var rate = ctx.sampleRate || 44100;
    var len = Math.max(1, Math.floor(rate * seconds));
    var buf = ctx.createBuffer(2, len, rate);
    var chL = buf.getChannelData(0);
    var chR = buf.getChannelData(1);

    var totalGrains = Math.max(1, Math.floor(seconds * grainsPerSec));
    for (var ch = 0; ch < 2; ch++) {
      var out = ch === 0 ? chL : chR;
      for (var g = 0; g < totalGrains; g++) {
        var grainDurSec = 0.0015 + Math.random() * 0.0030;
        var grainLen = Math.max(8, Math.floor(grainDurSec * rate));
        var start = Math.floor(Math.random() * len);
        var amp = 0.14 + 0.86 * Math.pow(Math.random(), 2.8);
        var sign = Math.random() < 0.5 ? -1 : 1;
        for (var j = 0; j < grainLen; j++) {
          var idx = (start + j) % len;
          var w = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / grainLen);
          var raw = (Math.random() * 2 - 1) * 0.82 + sign * 0.18;
          out[idx] += raw * w * amp * 0.36;
        }
      }
      var prev = 0;
      var lp = lowpassCoeff;
      var peak = 0;
      for (var i = 0; i < len; i++) {
        prev = prev * lp + out[i] * (1 - lp);
        out[i] = prev;
        var absV = Math.abs(prev);
        if (absV > peak) peak = absV;
      }
      if (peak > 0.92) {
        var norm = 0.92 / peak;
        for (var k = 0; k < len; k++) {
          out[k] *= norm;
        }
      }
    }
    return buf;
  };

  SandAudio.prototype._buildSoftNoiseBuffer = function (ctx, seconds) {
    var rate = ctx.sampleRate || 44100;
    var len = Math.max(1, Math.floor(rate * seconds));
    var buf = ctx.createBuffer(1, len, rate);
    var data = buf.getChannelData(0);
    var last = 0;
    for (var i = 0; i < len; i++) {
      last = last * 0.72 + (Math.random() * 2 - 1) * 0.28;
      data[i] = last;
    }
    return buf;
  };

  SandAudio.prototype.unlock = function () {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended' && !this.pausedVisibility) {
        this.ctx.resume().catch(function () {});
      }
      return;
    }
    var AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      var ctx = new AudioCtx();
      this.ctx = ctx;

      var master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(ctx.destination);
      this.masterGain = master;

      var sfxGain = ctx.createGain();
      sfxGain.gain.value = this.enabled ? 1.0 : 0.0;
      sfxGain.connect(master);
      this.sfxGain = sfxGain;

      var musicGain = ctx.createGain();
      musicGain.gain.value = this.musicEnabled ? 1.0 : 0.0;
      musicGain.connect(master);
      this.musicGain = musicGain;

      // Shared warm stereo reverb
      var reverb = null;
      if (typeof ctx.createConvolver === 'function') {
        reverb = ctx.createConvolver();
        reverb.buffer = this._buildReverbIR(ctx, 2.4, 2.8);
        reverb.connect(master);
        this.reverbNode = reverb;

        var sfxRevSend = ctx.createGain();
        sfxRevSend.gain.value = 0.14;
        sfxGain.connect(sfxRevSend);
        sfxRevSend.connect(reverb);

        var musicRevSend = ctx.createGain();
        musicRevSend.gain.value = 0.48;
        musicGain.connect(musicRevSend);
        musicRevSend.connect(reverb);
      }

      // Soft warm stereo echo loop for felt-piano ambiance
      if (typeof ctx.createDelay === 'function') {
        var delay = ctx.createDelay(1.2);
        delay.delayTime.value = 0.46;
        var delayLp = ctx.createBiquadFilter();
        delayLp.type = 'lowpass';
        delayLp.frequency.value = 1300;
        var delayFb = ctx.createGain();
        delayFb.gain.value = 0.24;
        var delayWet = ctx.createGain();
        delayWet.gain.value = 0.22;

        musicGain.connect(delay);
        delay.connect(delayLp);
        delayLp.connect(delayFb);
        delayFb.connect(delay);
        delayLp.connect(delayWet);
        delayWet.connect(master);
      }

      this.grainNoiseBuf = this._buildSoftNoiseBuffer(ctx, 1.2);

      // 1. Blade sand-sweep granular bus (silent on flat sand, warm friction when loaded)
      var sweepBuf = this._buildGranularSandBuffer(ctx, 4.0, 420, 0.58);
      var sweepSrc = ctx.createBufferSource();
      sweepSrc.buffer = sweepBuf;
      sweepSrc.loop = true;

      var sweepHp = ctx.createBiquadFilter();
      sweepHp.type = 'highpass';
      sweepHp.frequency.value = 180;

      var sweepLp = ctx.createBiquadFilter();
      sweepLp.type = 'lowpass';
      sweepLp.frequency.value = 620;
      sweepLp.Q.value = 0.6;

      var sweepGain = ctx.createGain();
      sweepGain.gain.value = 0;

      sweepSrc.connect(sweepHp);
      sweepHp.connect(sweepLp);
      sweepLp.connect(sweepGain);
      sweepGain.connect(sfxGain);
      sweepSrc.start();

      this._sweepFilter = sweepLp;
      this.sweepGain = sweepGain;

      // 2. Discrete quartz sand pouring bus (strictly capped at 4.2kHz to prevent hiss)
      var pourBuf = this._buildGranularSandBuffer(ctx, 4.0, 680, 0.34);
      var pourSrc = ctx.createBufferSource();
      pourSrc.buffer = pourBuf;
      pourSrc.loop = true;

      var pourHp = ctx.createBiquadFilter();
      pourHp.type = 'highpass';
      pourHp.frequency.value = 900;

      var pourLp = ctx.createBiquadFilter();
      pourLp.type = 'lowpass';
      pourLp.frequency.value = 4200;
      pourLp.Q.value = 0.7;

      var pourGain = ctx.createGain();
      pourGain.gain.value = 0;

      pourSrc.connect(pourHp);
      pourHp.connect(pourLp);
      pourLp.connect(pourGain);
      pourGain.connect(sfxGain);
      pourSrc.start();
      this.pourGain = pourGain;

      // 3. Soft dry sand carving scrape bus
      var carveBuf = this._buildGranularSandBuffer(ctx, 4.0, 520, 0.50);
      var carveSrc = ctx.createBufferSource();
      carveSrc.buffer = carveBuf;
      carveSrc.loop = true;

      var carveHp = ctx.createBiquadFilter();
      carveHp.type = 'highpass';
      carveHp.frequency.value = 220;

      var carveLp = ctx.createBiquadFilter();
      carveLp.type = 'lowpass';
      carveLp.frequency.value = 1350;
      carveLp.Q.value = 0.8;

      var carveGain = ctx.createGain();
      carveGain.gain.value = 0;

      carveSrc.connect(carveHp);
      carveHp.connect(carveLp);
      carveLp.connect(carveGain);
      carveGain.connect(sfxGain);
      carveSrc.start();
      this.carveGain = carveGain;

      this._padTimer = 0.3;
      this._noteTimer = 1.6;
      this.unlocked = true;
      if (ctx.state === 'suspended' && !this.pausedVisibility) {
        ctx.resume().catch(function () {});
      }
    } catch (e) {
      // Audio unavailable, stay silent gracefully
    }
  };

  SandAudio.prototype.setEnabled = function (enabled) {
    this.enabled = !!enabled;
    if (!this.ctx || !this.sfxGain) return;
    var now = this.ctx.currentTime;
    this.sfxGain.gain.setTargetAtTime(this.enabled ? 1.0 : 0.0, now, 0.08);
  };

  SandAudio.prototype.setMusicEnabled = function (enabled) {
    this.musicEnabled = !!enabled;
    if (this.musicEnabled && this._padTimer > 2.0) {
      this._padTimer = 0.25;
    }
    if (!this.ctx || !this.musicGain) return;
    var now = this.ctx.currentTime;
    this.musicGain.gain.setTargetAtTime(this.musicEnabled ? 1.0 : 0.0, now, 0.14);
  };

  SandAudio.prototype.setVisibilityPaused = function (hidden) {
    this.pausedVisibility = !!hidden;
    if (!this.ctx) return;
    if (this.pausedVisibility) {
      if (this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
        this.ctx.suspend().catch(function () {});
      }
    } else if (this.unlocked && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(function () {});
    }
  };

  SandAudio.prototype._triggerGrainTick = function () {
    if (!this.enabled || !this.ctx || !this.sfxGain || !this.grainNoiseBuf) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var src = ctx.createBufferSource();
    src.buffer = this.grainNoiseBuf;

    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2800 + Math.random() * 2000;
    bp.Q.value = 1.6;

    var dur = 0.004 + Math.random() * 0.005;
    var gain = ctx.createGain();
    var peak = 0.015 + Math.random() * 0.017;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.0012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(bp);
    bp.connect(gain);
    this._connectPanned(ctx, gain, (Math.random() - 0.5) * 0.85, this.sfxGain);

    var offset = Math.random() * Math.max(0.05, this.grainNoiseBuf.duration - 0.05);
    src.start(now, offset, dur + 0.01);
  };

  SandAudio.prototype.triggerPourPulse = function () {
    this._pourTimer = 0.14;
  };

  SandAudio.prototype.triggerCarvePulse = function (speed) {
    this._carveTimer = Math.min(0.15, 0.05 + speed * 0.5);
  };

  SandAudio.prototype.triggerStamp = function () {
    if (!this.enabled || !this.ctx || !this.sfxGain) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    // Soft lowpass dry sand thump + gentle low warmth
    if (this.grainNoiseBuf) {
      var noise = ctx.createBufferSource();
      noise.buffer = this.grainNoiseBuf;
      var lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260;
      var nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.085, now + 0.015);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      noise.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.sfxGain);
      noise.start(now, Math.random() * 0.5, 0.16);
    }

    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(78, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.16);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.24);
  };

  SandAudio.prototype.triggerSmoothedChime = function () {
    if (!this.enabled || !this.ctx || !this.sfxGain) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var notes = [587.33, 880.0, 739.99]; // D5, A5, F#5

    for (var i = 0; i < notes.length; i++) {
      var t0 = now + i * 0.11;
      var osc = ctx.createOscillator();
      var lp = ctx.createBiquadFilter();
      var gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i], t0);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, t0);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.028, t0 + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.6);

      osc.connect(lp);
      lp.connect(gain);
      this._connectPanned(ctx, gain, (i - 1) * 0.28, this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 2.68);
    }
  };

  SandAudio.prototype._playPadChord = function (chord) {
    if (!this.musicEnabled || !this.ctx || !this.musicGain) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var freqs = chord.pad;

    for (var i = 0; i < freqs.length; i++) {
      var oscA = ctx.createOscillator();
      var oscB = ctx.createOscillator();
      var lp = ctx.createBiquadFilter();
      var gain = ctx.createGain();

      oscA.type = 'sine';
      oscB.type = 'triangle';
      oscA.frequency.setValueAtTime(freqs[i], now);
      oscB.frequency.setValueAtTime(freqs[i] * 1.0023, now); // ~+4 cents warmth

      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(560, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.022, now + 3.2);
      gain.gain.setValueAtTime(0.022, now + 7.2);
      gain.gain.linearRampToValueAtTime(0.0001, now + 11.7);

      oscA.connect(lp);
      oscB.connect(lp);
      lp.connect(gain);
      var pan = ((i / Math.max(1, freqs.length - 1)) - 0.5) * 0.65;
      this._connectPanned(ctx, gain, pan, this.musicGain);

      oscA.start(now);
      oscB.start(now);
      oscA.stop(now + 11.8);
      oscB.stop(now + 11.8);
    }
  };

  SandAudio.prototype._playFeltNote = function (freq) {
    if (!this.musicEnabled || !this.ctx || !this.musicGain) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var oscFund = ctx.createOscillator();
    var oscHarm = ctx.createOscillator();
    var harmGain = ctx.createGain();
    var lp = ctx.createBiquadFilter();
    var env = ctx.createGain();

    oscFund.type = 'sine';
    oscFund.frequency.setValueAtTime(freq, now);

    oscHarm.type = 'triangle';
    oscHarm.frequency.setValueAtTime(freq * 2.0, now);
    harmGain.gain.setValueAtTime(0.18, now);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1950, now);
    lp.frequency.exponentialRampToValueAtTime(420, now + 1.5);

    var peak = 0.036 + Math.random() * 0.016;
    var tail = 3.2 + Math.random() * 1.0;

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.022);
    env.gain.exponentialRampToValueAtTime(0.0001, now + tail);

    oscFund.connect(lp);
    oscHarm.connect(harmGain);
    harmGain.connect(lp);
    lp.connect(env);

    this._connectPanned(ctx, env, (Math.random() - 0.5) * 0.9, this.musicGain);

    oscFund.start(now);
    oscHarm.start(now);
    oscFund.stop(now + tail + 0.08);
    oscHarm.stop(now + tail + 0.08);
  };

  SandAudio.prototype.update = function (dt, sim) {
    if (!this.unlocked || !this.ctx || this.pausedVisibility) return;
    var now = this.ctx.currentTime;

    this._pourTimer = Math.max(0, this._pourTimer - dt);
    this._carveTimer = Math.max(0, this._carveTimer - dt);
    this._grainTickCd = Math.max(0, this._grainTickCd - dt);

    var isAutoPouring = sim.autoSpoon && sim.autoSpoon.state === 'pouring';
    var isPouring = this.enabled && (this._pourTimer > 0 || isAutoPouring);
    var pourTarget = isPouring ? 0.072 : 0;
    this.pourGain.gain.setTargetAtTime(pourTarget, now, 0.05);

    if (isPouring && this._grainTickCd <= 0) {
      this._triggerGrainTick();
      if (Math.random() < 0.45) {
        this._triggerGrainTick();
      }
      this._grainTickCd = 0.075 + Math.random() * 0.055;
    }

    var carveTarget = this.enabled && this._carveTimer > 0 ? 0.062 : 0;
    this.carveGain.gain.setTargetAtTime(carveTarget, now, 0.045);

    // Silent on flat sand (no idle static hiss)
    var speedFactor = sim.paused ? 0 : Math.min(2.0, sim.speedMultiplier);
    var hasLoad = sim.totalBladeLoad >= 2.5;
    var loadFactor = hasLoad ? Math.min(1.0, (sim.totalBladeLoad - 2.5) / 160.0) : 0;
    var sweepTarget = this.enabled && !sim.paused && hasLoad
      ? (0.010 + loadFactor * 0.058) * (0.55 + 0.45 * speedFactor)
      : 0;

    if (this._sweepFilter) {
      this._sweepFilter.frequency.setTargetAtTime(520 + loadFactor * 530, now, 0.14);
    }
    this.sweepGain.gain.setTargetAtTime(sweepTarget, now, 0.09);

    // Ambient pure-music scheduler (driven by animation loop dt; pauses with visibility)
    if (this.musicEnabled && this.ctx.state === 'running') {
      this._padTimer -= dt;
      if (this._padTimer <= 0) {
        var currentChord = CHORDS[this._chordIdx];
        this._playPadChord(currentChord);
        this._chordIdx = (this._chordIdx + 1) % CHORDS.length;
        this._padTimer = 10.5;
      }

      this._noteTimer -= dt;
      if (this._noteTimer <= 0) {
        var activeChord = CHORDS[(this._chordIdx + CHORDS.length - 1) % CHORDS.length];
        var pool = activeChord.melody;
        var pick = pool[Math.floor(Math.random() * pool.length)];
        if (pool.length > 1 && pick === this._lastNoteFreq) {
          pick = pool[(pool.indexOf(pick) + 1) % pool.length];
        }
        this._lastNoteFreq = pick;
        this._playFeltNote(pick);
        this._noteTimer = 2.4 + Math.random() * 2.2;
      }
    }
  };

  NS.SandAudio = SandAudio;
})(typeof window !== 'undefined' ? window : globalThis);
