(function (global) {
  'use strict';

  var NS = (global.SandEraser = global.SandEraser || {});

  function SandAudio() {
    this.ctx = null;
    this.enabled = true;
    this.unlocked = false;

    this.masterGain = null;
    this.sweepGain = null;
    this.pourGain = null;
    this.carveGain = null;

    this._sweepFilter = null;
    this._carveTimer = 0;
    this._pourTimer = 0;
  }

  SandAudio.prototype._buildNoiseBuffer = function (ctx, seconds) {
    var len = Math.floor(ctx.sampleRate * seconds);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    var last = 0;
    for (var i = 0; i < len; i++) {
      var white = Math.random() * 2 - 1;
      // Subtle pink-ish tilt for fine quartz hiss
      last = last * 0.62 + white * 0.38;
      data[i] = last;
    }
    return buf;
  };

  SandAudio.prototype.unlock = function () {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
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
      master.gain.value = this.enabled ? 0.55 : 0;
      master.connect(ctx.destination);
      this.masterGain = master;

      var noiseBuf = this._buildNoiseBuffer(ctx, 2.5);

      // 1. Continuous blade sand-sweep whisper
      var sweepSrc = ctx.createBufferSource();
      sweepSrc.buffer = noiseBuf;
      sweepSrc.loop = true;

      var sweepFilter = ctx.createBiquadFilter();
      sweepFilter.type = 'bandpass';
      sweepFilter.frequency.value = 1450;
      sweepFilter.Q.value = 1.1;

      var sweepGain = ctx.createGain();
      sweepGain.gain.value = 0;

      sweepSrc.connect(sweepFilter);
      sweepFilter.connect(sweepGain);
      sweepGain.connect(master);
      sweepSrc.start();

      this._sweepFilter = sweepFilter;
      this.sweepGain = sweepGain;

      // 2. Granular pouring shimmer
      var pourSrc = ctx.createBufferSource();
      pourSrc.buffer = noiseBuf;
      pourSrc.loop = true;

      var pourFilter = ctx.createBiquadFilter();
      pourFilter.type = 'highpass';
      pourFilter.frequency.value = 2600;
      pourFilter.Q.value = 0.7;

      var pourGain = ctx.createGain();
      pourGain.gain.value = 0;

      pourSrc.connect(pourFilter);
      pourFilter.connect(pourGain);
      pourGain.connect(master);
      pourSrc.start();
      this.pourGain = pourGain;

      // 3. Carving scrape
      var carveSrc = ctx.createBufferSource();
      carveSrc.buffer = noiseBuf;
      carveSrc.loop = true;

      var carveFilter = ctx.createBiquadFilter();
      carveFilter.type = 'bandpass';
      carveFilter.frequency.value = 920;
      carveFilter.Q.value = 1.4;

      var carveGain = ctx.createGain();
      carveGain.gain.value = 0;

      carveSrc.connect(carveFilter);
      carveFilter.connect(carveGain);
      carveGain.connect(master);
      carveSrc.start();
      this.carveGain = carveGain;

      this.unlocked = true;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(function () {});
      }
    } catch (e) {
      // Audio unavailable, stay silent gracefully
    }
  };

  SandAudio.prototype.setEnabled = function (enabled) {
    this.enabled = !!enabled;
    if (!this.ctx || !this.masterGain) return;
    var now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.enabled ? 0.55 : 0, now, 0.06);
  };

  SandAudio.prototype.triggerPourPulse = function () {
    this._pourTimer = 0.12;
  };

  SandAudio.prototype.triggerCarvePulse = function (speed) {
    this._carveTimer = Math.min(0.14, 0.05 + speed * 0.5);
  };

  SandAudio.prototype.triggerStamp = function () {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.22);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.30);
  };

  SandAudio.prototype.triggerSmoothedChime = function () {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.65);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 1.7);
  };

  SandAudio.prototype.update = function (dt, sim) {
    if (!this.unlocked || !this.ctx) return;
    var now = this.ctx.currentTime;

    this._pourTimer = Math.max(0, this._pourTimer - dt);
    this._carveTimer = Math.max(0, this._carveTimer - dt);

    var isAutoPouring = sim.autoSpoon && sim.autoSpoon.state === 'pouring';
    var pourTarget = this.enabled && (this._pourTimer > 0 || isAutoPouring) ? 0.085 : 0;
    this.pourGain.gain.setTargetAtTime(pourTarget, now, 0.045);

    var carveTarget = this.enabled && this._carveTimer > 0 ? 0.07 : 0;
    this.carveGain.gain.setTargetAtTime(carveTarget, now, 0.04);

    var speedFactor = sim.paused ? 0 : Math.min(2.0, sim.speedMultiplier);
    var loadFactor = Math.min(1.0, sim.totalBladeLoad / 180.0);
    var sweepTarget = this.enabled && !sim.paused
      ? (0.012 + loadFactor * 0.055) * (0.55 + 0.45 * speedFactor)
      : 0;

    if (this._sweepFilter) {
      this._sweepFilter.frequency.setTargetAtTime(1200 + loadFactor * 900, now, 0.12);
    }
    this.sweepGain.gain.setTargetAtTime(sweepTarget, now, 0.08);
  };

  NS.SandAudio = SandAudio;
})(typeof window !== 'undefined' ? window : globalThis);
