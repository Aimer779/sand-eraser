(function (global) {
  'use strict';

  var NS = (global.SandEraser = global.SandEraser || {});

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function smoothMax(a, b, k) {
    var h = clamp(0.5 + 0.5 * (a - b) / k, 0, 1);
    return b + (a - b) * h + k * h * (1 - h);
  }

  function hash2(x, y) {
    var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return h - Math.floor(h);
  }

  /**
   * 320x320 heightfield sand simulation with mass-conserving blade transport,
   * radial bow-wave diffusion, and angle-of-repose slumping.
   * Normalized tray coordinates: (u, v) in [-1, 1]^2, +u right, +v down.
   */
  function SandSimulation(options) {
    options = options || {};
    this.N = options.gridSize || 320;
    this.M = options.bladeBins || 360;
    var N = this.N;
    var M = this.M;

    this.hubHalf = 0.050;
    this.hubClearRadius = 0.058;
    this.sandRadius = 1.0;

    this.baseH = new Float32Array(N * N);
    this.renderH = new Float32Array(N * N);
    this.grooveMask = new Float32Array(N * N);
    this.packedRG = new Float32Array(N * N * 2);
    this.delta = new Float32Array(N * N);
    this.insideMask = new Uint8Array(N * N);

    this.uCoord = new Float32Array(N);
    this.vCoord = new Float32Array(N);
    this.radiusGrid = new Float32Array(N * N);
    this.bladeLoad = new Float32Array(M);
    this.bladeLoadNext = new Float32Array(M);
    this.bladeLoadSmooth = new Float32Array(M);
    this.bladeLoadTmp = new Float32Array(M);

    // Match 0:00 of the reference video (~1 o'clock to 7 o'clock)
    this.bladeAngle = -0.35;
    this.angularSpeed = 1.01; // rad/s (~6.22s/rev, counterclockwise = angle decreases)
    this.speedMultiplier = 1.0;
    this.paused = false;

    this.depressionVolume = 0;
    this.totalBladeLoad = 0;
    this.hadSignificantDepression = false;
    this.smoothedNotified = false;
    this.onSmoothed = typeof options.onSmoothed === 'function' ? options.onSmoothed : null;

    this.activeStamp = null;
    this.openingSpoon = {
      active: false,
      phase: 0,
      duration: 1.05,
      u: 0.23,
      v: 0.14
    };
    this.autoSpoonEnabled = false;
    this.autoSpoon = {
      timer: 1.8,
      state: 'idle', // 'idle' | 'entering' | 'pouring' | 'leaving'
      phase: 0,
      u: 0.22,
      v: 0.16,
      amountRemaining: 0
    };

    this._stampCanvas = null;
    this._stampCtx = null;
    this._stampTempA = new Float32Array(N * N);
    this._stampTempB = new Float32Array(N * N);
    this._carveWeights = new Float32Array(N * N);

    this._initGridCoords();
    this.applyPreset('laugh');
  }

  SandSimulation.prototype._initGridCoords = function () {
    var N = this.N;
    for (var i = 0; i < N; i++) {
      var c = ((i + 0.5) / N) * 2 - 1;
      this.uCoord[i] = c;
      this.vCoord[i] = c;
    }
    for (var y = 0; y < N; y++) {
      var v = this.vCoord[y];
      var row = y * N;
      for (var x = 0; x < N; x++) {
        var u = this.uCoord[x];
        var r = Math.hypot(u, v);
        this.radiusGrid[row + x] = r;
        this.insideMask[row + x] = r <= 1.002 ? 1 : 0;
      }
    }
  };

  SandSimulation.prototype._binFromS = function (s) {
    var b = Math.floor(((s + 1) * 0.5) * this.M);
    return clamp(b, 0, this.M - 1);
  };

  SandSimulation.prototype.clearBladeLoad = function () {
    this.bladeLoad.fill(0);
    this.bladeLoadNext.fill(0);
    this.totalBladeLoad = 0;
  };

  SandSimulation.prototype.triggerOpeningSpoon = function () {
    this.openingSpoon.active = true;
    this.openingSpoon.phase = 0;
    this.openingSpoon.u = 0.23;
    this.openingSpoon.v = 0.14;
  };

  SandSimulation.prototype._stampContourStrokes = function (strokes, mapX, mapY) {
    var N = this.N;
    var segments = [];
    for (var si = 0; si < strokes.length; si++) {
      var st = strokes[si];
      var pts = st.pts;
      if (!pts || pts.length < 2) continue;

      // Catmull-Rom subdivision for smooth organic silhouettes
      var dense = [];
      var closed = !!st.closed;
      var count = pts.length;
      var segTotal = closed ? count : count - 1;
      var steps = 4;

      for (var i = 0; i < segTotal; i++) {
        var p0 = pts[closed ? (i - 1 + count) % count : Math.max(0, i - 1)];
        var p1 = pts[i];
        var p2 = pts[(i + 1) % count];
        var p3 = pts[closed ? (i + 2) % count : Math.min(count - 1, i + 2)];
        for (var j = 0; j < steps; j++) {
          var t = j / steps;
          var t2 = t * t;
          var t3 = t2 * t;
          var x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
          var y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
          dense.push([mapX(x), mapY(y)]);
        }
      }
      var lastPt = closed ? pts[0] : pts[count - 1];
      dense.push([mapX(lastPt[0]), mapY(lastPt[1])]);

      var halfW = st.width || 0.018;
      var depth = st.depth || 0.52;
      for (var d = 0; d < dense.length - 1; d++) {
        var a = dense[d];
        var b = dense[d + 1];
        segments.push({
          ax: a[0], ay: a[1],
          bx: b[0], by: b[1],
          dx: b[0] - a[0], dy: b[1] - a[1],
          lenSq: (b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]),
          w: halfW,
          depth: depth,
          minU: Math.min(a[0], b[0]) - halfW * 1.6,
          maxU: Math.max(a[0], b[0]) + halfW * 1.6,
          minV: Math.min(a[1], b[1]) - halfW * 1.6,
          maxV: Math.max(a[1], b[1]) + halfW * 1.6
        });
      }
    }

    for (var y = 0; y < N; y++) {
      var v = this.vCoord[y];
      var row = y * N;
      for (var x = 0; x < N; x++) {
        var idx = row + x;
        if (!this.insideMask[idx]) continue;
        var r = this.radiusGrid[idx];
        if (r < this.hubClearRadius + 0.012 || r > 0.96) continue;
        var u = this.uCoord[x];

        var bestGroove = 0;
        var bestLip = 0;
        for (var k = 0; k < segments.length; k++) {
          var sg = segments[k];
          if (u < sg.minU || u > sg.maxU || v < sg.minV || v > sg.maxV) continue;
          var proj = sg.lenSq > 1e-8 ? clamp(((u - sg.ax) * sg.dx + (v - sg.ay) * sg.dy) / sg.lenSq, 0, 1) : 0;
          var dist = Math.hypot(u - (sg.ax + sg.dx * proj), v - (sg.ay + sg.dy * proj));
          if (dist < sg.w) {
            var g = Math.pow(smoothstep(sg.w, 0, dist), 0.72) * sg.depth;
            if (g > bestGroove) bestGroove = g;
          } else if (dist < sg.w * 1.55) {
            var rimT = (dist - sg.w) / (sg.w * 0.55);
            var lip = Math.sin(rimT * Math.PI) * 0.032;
            if (lip > bestLip) bestLip = lip;
          }
        }

        if (bestGroove > 0.005) {
          this.baseH[idx] = -bestGroove;
          this.grooveMask[idx] = 0.08;
        } else if (bestLip > 0.002 && this.baseH[idx] >= 0) {
          this.baseH[idx] = Math.min(0.08, this.baseH[idx] + bestLip);
        }
      }
    }
  };

  SandSimulation.prototype.applyPreset = function (name) {
    var N = this.N;
    this.clearBladeLoad();
    this.activeStamp = null;
    this.autoSpoon.state = 'idle';
    this.autoSpoon.phase = 0;
    if (this.autoSpoonEnabled) {
      this.autoSpoon.timer = 1.6;
    }
    if (name !== 'sad') {
      this.openingSpoon.active = false;
      this.openingSpoon.phase = 0;
    }
    this.smoothedNotified = false;
    this.hadSignificantDepression = false;

    for (var y = 0; y < N; y++) {
      var v = this.vCoord[y];
      var row = y * N;
      for (var x = 0; x < N; x++) {
        var idx = row + x;
        if (!this.insideMask[idx]) {
          this.baseH[idx] = 0;
          this.grooveMask[idx] = 0;
          continue;
        }
        var u = this.uCoord[x];
        var r = this.radiusGrid[idx];
        var h = 0;
        var groove = 0.85;

        if (name === 'sad') {
          // Video opening frame: two vertical oval depressions + downward frown arc + initial sand scoop
          var dxL = (u + 0.24) / 0.105;
          var dyL = (v + 0.24) / 0.148;
          var dEyeL = Math.hypot(dxL, dyL);

          var dxR = (u - 0.27) / 0.102;
          var dyR = (v + 0.21) / 0.145;
          var dEyeR = Math.hypot(dxR, dyR);

          // Smooth downward-curving frown crescent matching 0:00 of the video
          var fCx = 0.0;
          var fCy = 0.78;
          var fRad = 0.45;
          var ang = Math.atan2(v - fCy, u - fCx); // up is -PI/2
          var maxSpan = 0.68;
          var angClamped = clamp(ang, -Math.PI * 0.5 - maxSpan, -Math.PI * 0.5 + maxSpan);
          var fx = fCx + Math.cos(angClamped) * fRad;
          var fy = fCy + Math.sin(angClamped) * fRad;
          var tFrown = clamp(Math.abs(angClamped + Math.PI * 0.5) / maxSpan, 0, 1);
          var halfThick = 0.082 * (1 - 0.52 * tFrown * tFrown);
          var dFrown = Math.hypot(u - fx, v - fy) / halfThick;

          var pit = 0;
          if (dEyeL < 1.15) {
            var pL = Math.pow(smoothstep(1.02, 0.0, dEyeL), 0.62);
            pit = Math.max(pit, pL * 0.66);
          }
          if (dEyeR < 1.15) {
            var pR = Math.pow(smoothstep(1.02, 0.0, dEyeR), 0.62);
            pit = Math.max(pit, pR * 0.64);
          }
          if (dFrown < 1.15) {
            var pF = Math.pow(smoothstep(1.04, 0.0, dFrown), 0.64);
            pit = Math.max(pit, pF * 0.58);
          }

          // Subtle natural micro variation on flat sand
          var micro = (hash2(x, y) - 0.5) * 0.008;
          h = -pit + micro * (1 - clamp(pit * 1.4, 0, 1));

          // Fresh spoon mound near center-right just like frame 0:00 of video
          var dScoop = Math.hypot(u - 0.22, v - 0.14) / 0.185;
          if (dScoop < 1.0 && r > this.hubClearRadius) {
            var mound = smoothstep(1.0, 0.0, dScoop);
            h += Math.pow(mound, 1.35) * 0.48;
          }

          if (pit > 0.06 || dScoop < 1.0) groove = 0.08;
        } else if (name === 'smile') {
          var sEyeL = Math.hypot((u + 0.25) / 0.085, (v + 0.25) / 0.115);
          var sEyeR = Math.hypot((u - 0.25) / 0.085, (v + 0.25) / 0.115);
          var sCy = 0.02;
          var sRad = 0.42;
          var sAng = Math.atan2(v - sCy, u);
          var sClamped = clamp(sAng, Math.PI * 0.5 - 0.92, Math.PI * 0.5 + 0.92);
          var sx = Math.cos(sClamped) * sRad;
          var sy = sCy + Math.sin(sClamped) * sRad;
          var st = clamp(Math.abs(sClamped - Math.PI * 0.5) / 0.92, 0, 1);
          var sThick = 0.075 * (1 - 0.35 * st * st);
          var dSmile = Math.hypot(u - sx, v - sy) / sThick;

          var sPit = 0;
          if (sEyeL < 1.05) sPit = Math.max(sPit, smoothstep(1.02, 0.0, sEyeL) * 0.72);
          if (sEyeR < 1.05) sPit = Math.max(sPit, smoothstep(1.02, 0.0, sEyeR) * 0.72);
          if (dSmile < 1.05) sPit = Math.max(sPit, smoothstep(1.02, 0.0, dSmile) * 0.68);
          h = -sPit + (hash2(x, y) - 0.5) * 0.006;
          if (sPit > 0.05) groove = 0.08;
        } else if (name === 'wave') {
          if (r > 0.14 && r < 0.92) {
            var waveVal = Math.sin(r * 24.0 + u * 2.2) * 0.5 + 0.5;
            var env = smoothstep(0.14, 0.28, r) * smoothstep(0.94, 0.78, r);
            h = -Math.pow(waveVal, 1.5) * 0.48 * env;
            groove = 0.25;
          }
        } else if (name === 'rain') {
          if (r > 0.15 && r < 0.88) {
            // Slanted fine rain-streak depressions across the tray
            var rx = u * 0.88 + v * 0.47;
            var ry = -u * 0.47 + v * 0.88;
            var lane = Math.round(rx * 11.5);
            var laneDist = Math.abs(rx * 11.5 - lane);
            var segOffset = hash2(lane + 13, 7) * 1.4;
            var segWave = Math.sin((ry * 4.2 + segOffset) * Math.PI);
            var dropMask = smoothstep(0.36, 0.04, laneDist) * smoothstep(0.15, 0.65, segWave);
            var rainEnv = smoothstep(0.15, 0.26, r) * smoothstep(0.88, 0.72, r);
            h = -dropMask * rainEnv * 0.44 + (hash2(x, y) - 0.5) * 0.005;
            if (dropMask * rainEnv > 0.08) groove = 0.14;
          }
        } else if (name === 'spiral') {
          if (r > 0.16 && r < 0.88) {
            // Broken concentric tree-ring / time arcs
            var angS = Math.atan2(v, u);
            var ringPos = r * 8.5;
            var ringIdx = Math.round(ringPos);
            var ringDist = Math.abs(ringPos - ringIdx);
            var gapMask = smoothstep(-0.15, 0.28, Math.sin(angS * 2.0 + ringIdx * 1.7));
            var arcMask = smoothstep(0.34, 0.04, ringDist) * gapMask;
            var arcEnv = smoothstep(0.16, 0.24, r) * smoothstep(0.88, 0.74, r);
            h = -arcMask * arcEnv * 0.46 + (hash2(x, y) - 0.5) * 0.005;
            if (arcMask * arcEnv > 0.08) groove = 0.14;
          }
        } else if (name === 'laugh') {
          h = (hash2(x, y) - 0.5) * 0.005;
          groove = 0.85;
        } else {
          // 'flat'
          h = (hash2(x, y) - 0.5) * 0.004;
          groove = 0.95;
        }

        // Keep central hub clear
        if (r < this.hubClearRadius + 0.015) {
          h *= smoothstep(this.hubClearRadius - 0.01, this.hubClearRadius + 0.03, r);
        }

        this.baseH[idx] = h;
        this.grooveMask[idx] = groove;
      }
    }

    if (name === 'laugh') {
      var laughStrokes = [
        // Outer head crown, pear-shaped back, rump & outer right tapered leg
        { width: 0.018, depth: 0.52, pts: [[0.295, 0.078], [0.385, 0.045], [0.485, 0.062], [0.545, 0.115], [0.615, 0.220], [0.688, 0.335], [0.740, 0.440], [0.758, 0.530], [0.735, 0.625], [0.672, 0.705], [0.650, 0.765], [0.638, 0.835], [0.616, 0.905]] },
        // Front face, tapered neck, protruding belly left edge & outer left tapered leg
        { width: 0.018, depth: 0.52, pts: [[0.295, 0.078], [0.264, 0.125], [0.268, 0.178], [0.305, 0.228], [0.265, 0.298], [0.205, 0.375], [0.155, 0.432], [0.130, 0.478], [0.145, 0.545], [0.168, 0.598], [0.208, 0.662], [0.262, 0.720], [0.278, 0.775], [0.318, 0.838], [0.354, 0.892]] },
        // Inner legs & lower belly crotch arch
        { width: 0.017, depth: 0.50, pts: [[0.415, 0.892], [0.428, 0.815], [0.438, 0.742], [0.460, 0.738], [0.474, 0.752], [0.505, 0.835], [0.556, 0.905]] },
        // Left flat webbed foot + toe cleft
        { width: 0.015, depth: 0.48, pts: [[0.354, 0.892], [0.275, 0.908], [0.202, 0.928], [0.192, 0.946], [0.242, 0.954], [0.355, 0.948], [0.448, 0.935], [0.445, 0.916], [0.415, 0.892]] },
        { width: 0.011, depth: 0.40, pts: [[0.212, 0.938], [0.254, 0.934]] },
        // Right flat webbed foot + toe clefts
        { width: 0.015, depth: 0.48, pts: [[0.556, 0.905], [0.495, 0.938], [0.452, 0.968], [0.456, 0.990], [0.525, 0.994], [0.608, 0.980], [0.648, 0.958], [0.640, 0.934], [0.616, 0.905]] },
        { width: 0.011, depth: 0.40, pts: [[0.478, 0.986], [0.498, 0.962]] },
        { width: 0.011, depth: 0.40, pts: [[0.522, 0.990], [0.532, 0.964]] },
        // Laughing expression: squinting eyes + wide-open mouth + upper teeth + tongue
        { width: 0.014, depth: 0.56, pts: [[0.268, 0.118], [0.296, 0.124], [0.320, 0.134]] },
        { width: 0.014, depth: 0.56, pts: [[0.382, 0.122], [0.418, 0.098], [0.456, 0.108]] },
        { width: 0.015, depth: 0.58, closed: true, pts: [[0.296, 0.168], [0.370, 0.156], [0.448, 0.144], [0.462, 0.175], [0.448, 0.218], [0.412, 0.248], [0.354, 0.236], [0.314, 0.198]] },
        { width: 0.011, depth: 0.44, pts: [[0.316, 0.174], [0.378, 0.164], [0.442, 0.154]] },
        { width: 0.011, depth: 0.44, pts: [[0.362, 0.232], [0.396, 0.210], [0.428, 0.215]] },
        // Right arm & forearm draped across belly (framed above and below central hub)
        { width: 0.015, depth: 0.48, pts: [[0.488, 0.335], [0.488, 0.398], [0.435, 0.416], [0.365, 0.445], [0.320, 0.466]] },
        { width: 0.015, depth: 0.48, pts: [[0.658, 0.385], [0.648, 0.452], [0.585, 0.502], [0.485, 0.532], [0.372, 0.542], [0.312, 0.548]] },
        // Right hand thumb & three fingers resting flat on belly
        { width: 0.012, depth: 0.45, pts: [[0.320, 0.466], [0.275, 0.456], [0.258, 0.470], [0.292, 0.484]] },
        { width: 0.012, depth: 0.45, pts: [[0.292, 0.484], [0.228, 0.494], [0.224, 0.508], [0.276, 0.508]] },
        { width: 0.012, depth: 0.45, pts: [[0.276, 0.508], [0.222, 0.520], [0.228, 0.533], [0.282, 0.528]] },
        { width: 0.012, depth: 0.45, pts: [[0.282, 0.528], [0.242, 0.545], [0.258, 0.556], [0.312, 0.548]] },
        // Left hand cupping left belly edge
        { width: 0.012, depth: 0.45, pts: [[0.155, 0.452], [0.180, 0.460], [0.172, 0.482], [0.145, 0.485]] },
        { width: 0.012, depth: 0.45, pts: [[0.145, 0.485], [0.178, 0.496], [0.174, 0.514], [0.145, 0.514]] },
        { width: 0.012, depth: 0.45, pts: [[0.145, 0.514], [0.176, 0.526], [0.168, 0.544], [0.145, 0.545]] },
        // Pale belly patch contour (upper chest-to-armpit arch + lower belly crescent under right forearm)
        { width: 0.012, depth: 0.40, pts: [[0.256, 0.312], [0.322, 0.318], [0.395, 0.348], [0.452, 0.384], [0.486, 0.402]] },
        { width: 0.012, depth: 0.40, pts: [[0.175, 0.598], [0.295, 0.618], [0.425, 0.602], [0.532, 0.555], [0.595, 0.495]] }
      ];
      this._stampContourStrokes(
        laughStrokes,
        function (px) { return (px - 0.450) * 1.20; },
        function (py) { return (py - 0.480) * 1.56; }
      );
    }

    // Keep central hub clear
    if (name === 'flat') {
      this.autoSpoon.state = 'idle';
      this.autoSpoon.phase = 0;
      this.autoSpoon.timer = 2.0;
    }

    if (name === 'sad') {
      this.bladeAngle = -1.24;
    } else if (name === 'laugh') {
      this.bladeAngle = -0.35;
    }

    // Gentle initial slumping so walls look natural immediately
    this._slumpPass(name === 'laugh' ? 0.16 : 0.24, name === 'laugh' ? 0.066 : 0.044);
    this._measureAndPack();
  };

  SandSimulation.prototype.carveStroke = function (u0, v0, u1, v1, radius, strength) {
    radius = radius || 0.068;
    strength = strength || 0.34;
    var N = this.N;
    var outerR = radius * 2.2;
    var rimStart = radius * 0.90;

    var minU = Math.min(u0, u1) - outerR;
    var maxU = Math.max(u0, u1) + outerR;
    var minV = Math.min(v0, v1) - outerR;
    var maxV = Math.max(v0, v1) + outerR;

    var x0 = clamp(Math.floor(((minU + 1) * 0.5) * N), 0, N - 1);
    var x1 = clamp(Math.ceil(((maxU + 1) * 0.5) * N), 0, N - 1);
    var y0 = clamp(Math.floor(((minV + 1) * 0.5) * N), 0, N - 1);
    var y1 = clamp(Math.ceil(((maxV + 1) * 0.5) * N), 0, N - 1);

    var du = u1 - u0;
    var dv = v1 - v0;
    var segLenSq = du * du + dv * dv;
    var segLen = Math.sqrt(segLenSq);
    var hasDir = segLen > 0.004;
    var dirU = hasDir ? du / segLen : 0;
    var dirV = hasDir ? dv / segLen : 0;

    var weights = this._carveWeights;
    var displacedVol = 0;
    var weightSum = 0;

    // Pass 1: Excavate dry-sand trough and measure displaced sand volume & berm weights
    for (var y = y0; y <= y1; y++) {
      var v = this.vCoord[y];
      var row = y * N;
      for (var x = x0; x <= x1; x++) {
        var idx = row + x;
        weights[idx] = 0;
        if (!this.insideMask[idx]) continue;
        var rCenter = this.radiusGrid[idx];
        if (rCenter < this.hubClearRadius + 0.01 || rCenter > 0.985) continue;

        var u = this.uCoord[x];
        var t = segLenSq > 1e-7 ? clamp(((u - u0) * du + (v - v0) * dv) / segLenSq, 0, 1) : 0;
        var cx = u0 + du * t;
        var cy = v0 + dv * t;
        var dx = u - cx;
        var dy = v - cy;
        var dist = Math.hypot(dx, dy);

        if (dist < radius) {
          var k = Math.pow(smoothstep(radius, 0, dist), 0.72);
          var prevH = this.baseH[idx];
          var targetDepth = -0.68;
          var next = prevH - k * strength;
          if (next < targetDepth) {
            next = targetDepth + (next - targetDepth) * 0.22;
          }
          var newH = clamp(next, -0.78, 1.05);
          if (newH < prevH) {
            displacedVol += prevH - newH;
          }
          this.baseH[idx] = newH;
          this.grooveMask[idx] *= 1 - 0.85 * k;
        }
        if (dist >= rimStart && dist < outerR) {
          var rimT = (dist - rimStart) / (outerR - rimStart);
          var w = Math.pow(Math.sin(rimT * Math.PI), 1.35);
          if (hasDir) {
            var fwdDot = clamp((dx * dirU + dy * dirV) / outerR, -1, 1);
            // Attenuate trailing wake behind stroke start while emphasizing flanks & plow nose
            if (t <= 0.001 && fwdDot < 0) {
              w *= Math.max(0.25, 1.0 + fwdDot * 0.85);
            } else {
              w *= 0.80 + 0.45 * Math.max(0, fwdDot);
            }
          }
          if (w > 0.001) {
            weights[idx] = w;
            weightSum += w;
          }
        }
      }
    }

    // Pass 2: Deposit excavated sand onto lateral flanking berms & leading plow nose
    if (displacedVol > 0.001 && weightSum > 0.001) {
      var scaleDeposit = (displacedVol * 0.80) / weightSum;
      for (var y2 = y0; y2 <= y1; y2++) {
        var row2 = y2 * N;
        for (var x2 = x0; x2 <= x1; x2++) {
          var idx2 = row2 + x2;
          var w2 = weights[idx2];
          if (w2 <= 0) continue;
          var curH = this.baseH[idx2];
          var headroom = curH > 0 ? clamp(1.0 - curH / 0.46, 0.12, 1.0) : 1.0;
          var add = w2 * scaleDeposit * headroom;
          this.baseH[idx2] = clamp(curH + add, -0.82, 0.52);
          this.grooveMask[idx2] *= 1 - 0.78 * Math.min(1, w2 * 1.4);
          weights[idx2] = 0;
        }
      }
    }

    this.smoothedNotified = false;
  };

  SandSimulation.prototype.pourSand = function (u, v, dt, radius, rate) {
    radius = radius || 0.165;
    rate = rate || 2.4;
    var N = this.N;
    var amount = rate * dt;

    var x0 = clamp(Math.floor(((u - radius + 1) * 0.5) * N), 0, N - 1);
    var x1 = clamp(Math.ceil(((u + radius + 1) * 0.5) * N), 0, N - 1);
    var y0 = clamp(Math.floor(((v - radius + 1) * 0.5) * N), 0, N - 1);
    var y1 = clamp(Math.ceil(((v + radius + 1) * 0.5) * N), 0, N - 1);

    for (var y = y0; y <= y1; y++) {
      var vc = this.vCoord[y];
      var row = y * N;
      for (var x = x0; x <= x1; x++) {
        var idx = row + x;
        if (!this.insideMask[idx]) continue;
        var rCenter = this.radiusGrid[idx];
        if (rCenter < this.hubClearRadius + 0.01 || rCenter > 0.985) continue;

        var uc = this.uCoord[x];
        var dist = Math.hypot(uc - u, vc - v);
        if (dist < radius) {
          var profile = smoothstep(radius, 0, dist);
          var curH = this.baseH[idx];
          var headroom = curH > 0 ? clamp(1.0 - curH / 0.76, 0.10, 1.0) : 1.0;
          var add = Math.pow(profile, 1.45) * amount * headroom;
          this.baseH[idx] = clamp(curH + add, -0.92, 0.85);
          this.grooveMask[idx] *= 1 - 0.7 * profile;
        }
      }
    }
  };

  SandSimulation.prototype._ensureStampCanvas = function () {
    if (this._stampCanvas) return this._stampCanvas;
    if (typeof document !== 'undefined' && document.createElement) {
      this._stampCanvas = document.createElement('canvas');
      this._stampCanvas.width = this.N;
      this._stampCanvas.height = this.N;
      this._stampCtx = this._stampCanvas.getContext('2d');
    }
    return this._stampCanvas;
  };

  SandSimulation.prototype._splitLinesForTray = function (text) {
    var clean = String(text || '').trim().replace(/\s+/g, ' ');
    if (!clean) return [];

    // Check if there are spaces (English / mixed phrase)
    if (clean.indexOf(' ') !== -1) {
      if (clean.length <= 5) return [clean];
      var words = clean.split(' ');
      if (words.length >= 2) {
        var bestIdx = 1;
        var bestDiff = Infinity;
        for (var i = 1; i < words.length; i++) {
          var left = words.slice(0, i).join(' ');
          var right = words.slice(i).join(' ');
          var diff = Math.abs(left.length - right.length);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
        return [words.slice(0, bestIdx).join(' '), words.slice(bestIdx).join(' ')];
      }
    }

    // For CJK / spaceless strings >= 4 chars, split into 2 lines so each glyph has ample pixel resolution
    if (clean.length <= 3) return [clean];
    var mid = Math.ceil(clean.length / 2);
    return [clean.slice(0, mid), clean.slice(mid)];
  };

  SandSimulation.prototype._blurBuffer = function (src, dst, passes) {
    var N = this.N;
    var tmp = this._stampTempB;
    dst.set(src);
    for (var p = 0; p < passes; p++) {
      // Horizontal
      for (var y = 0; y < N; y++) {
        var row = y * N;
        for (var x = 0; x < N; x++) {
          var xm = x > 0 ? x - 1 : x;
          var xp = x < N - 1 ? x + 1 : x;
          tmp[row + x] = dst[row + xm] * 0.25 + dst[row + x] * 0.5 + dst[row + xp] * 0.25;
        }
      }
      // Vertical
      for (var y2 = 0; y2 < N; y2++) {
        var ym = y2 > 0 ? y2 - 1 : y2;
        var yp = y2 < N - 1 ? y2 + 1 : y2;
        var r0 = ym * N;
        var r1 = y2 * N;
        var r2 = yp * N;
        for (var x2 = 0; x2 < N; x2++) {
          dst[r1 + x2] = tmp[r0 + x2] * 0.25 + tmp[r1 + x2] * 0.5 + tmp[r2 + x2] * 0.25;
        }
      }
    }
  };

  /**
   * Stamp emotional text into the sand bed, avoiding the central square hub.
   * Accepts an optional alphaMask (Uint8ClampedArray or Float32Array length N*N) for headless testing.
   */
  SandSimulation.prototype.imprintText = function (text, optionalAlphaMask) {
    var N = this.N;
    var rawAlpha = this._stampTempA;
    rawAlpha.fill(0);

    if (optionalAlphaMask) {
      for (var i = 0; i < N * N; i++) {
        rawAlpha[i] = optionalAlphaMask[i] > 1 ? optionalAlphaMask[i] / 255 : optionalAlphaMask[i];
      }
    } else {
      var canvas = this._ensureStampCanvas();
      var ctx = this._stampCtx;
      if (!canvas || !ctx) return false;

      var lines = this._splitLinesForTray(text);
      if (lines.length === 0) return false;

      ctx.clearRect(0, 0, N, N);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      var fontStack = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", "Segoe UI", sans-serif';

      function drawFittedLine(str, yCenter, maxWidth, baseSize) {
        var size = baseSize;
        ctx.font = '500 ' + size + 'px ' + fontStack;
        var measured = ctx.measureText(str).width;
        if (measured > maxWidth) {
          size = Math.max(20, Math.floor(size * (maxWidth / measured)));
          ctx.font = '500 ' + size + 'px ' + fontStack;
        }
        ctx.fillText(str, N * 0.5, yCenter);
      }

      if (lines.length === 1) {
        // Place centered in upper half above the hub so it stays crisp and unobstructed
        var size1 = lines[0].length <= 2 ? 66 : lines[0].length <= 3 ? 56 : 44;
        drawFittedLine(lines[0], N * 0.31, N * 0.65, size1);
      } else {
        var maxLen = Math.max(lines[0].length, lines[1].length);
        var size2 = maxLen <= 2 ? 58 : maxLen <= 4 ? 46 : maxLen <= 7 ? 36 : 29;
        drawFittedLine(lines[0], N * 0.295, N * 0.64, size2);
        drawFittedLine(lines[1], N * 0.705, N * 0.64, size2);
      }

      var imgData = ctx.getImageData(0, 0, N, N).data;
      for (var p = 0; p < N * N; p++) {
        rawAlpha[p] = imgData[p * 4 + 3] / 255;
      }
    }

    // Create crisp beveled depression from rasterized mask (1 blur pass preserves fine CJK inner strokes)
    var blurred = new Float32Array(N * N);
    this._blurBuffer(rawAlpha, blurred, 1);

    var target = new Float32Array(N * N);
    var hasInk = false;
    for (var y = 0; y < N; y++) {
      var row = y * N;
      for (var x = 0; x < N; x++) {
        var idx = row + x;
        if (!this.insideMask[idx]) continue;
        var r = this.radiusGrid[idx];
        if (r < this.hubClearRadius + 0.045 || r > 0.90) continue;

        var core = Math.max(rawAlpha[idx] * 0.78, blurred[idx] * 0.88);
        if (core > 0.05) {
          hasInk = true;
          target[idx] = -clamp(core * 0.56, 0, 0.52);
        }
      }
    }

    if (!hasInk) return false;

    // Freshly level entire sand bed so prior patterns leave zero ghost silhouette behind stamped text
    this.openingSpoon.active = false;
    this.openingSpoon.phase = 0;
    this.autoSpoon.state = 'idle';
    this.autoSpoon.phase = 0;
    if (this.autoSpoonEnabled) {
      this.autoSpoon.timer = 1.6;
    }
    for (var y3 = 0; y3 < N; y3++) {
      var row3 = y3 * N;
      for (var x3 = 0; x3 < N; x3++) {
        var k = row3 + x3;
        if (this.insideMask[k]) {
          this.baseH[k] = (hash2(x3, y3) - 0.5) * 0.004;
          this.grooveMask[k] = 0.92;
        } else {
          this.baseH[k] = 0;
          this.grooveMask[k] = 0;
        }
      }
    }
    this.clearBladeLoad();
    this._composeRenderHeight();
    this._measureAndPack();

    this.activeStamp = {
      target: target,
      progress: 0,
      applied: 0,
      duration: 0.36
    };
    this.smoothedNotified = false;
    return true;
  };

  SandSimulation.prototype._updateActiveStamp = function (dt) {
    var st = this.activeStamp;
    if (!st) return;

    st.progress = Math.min(1.0, st.progress + dt / st.duration);
    var eased = 1 - Math.pow(1 - st.progress, 3);
    var deltaFactor = eased - st.applied;
    st.applied = eased;

    var N = this.N;
    var target = st.target;
    for (var i = 0; i < N * N; i++) {
      var d = target[i];
      if (d < -0.001) {
        this.baseH[i] = clamp(this.baseH[i] + d * deltaFactor, -0.88, 1.2);
        this.grooveMask[i] *= 1 - 0.85 * deltaFactor;
      }
    }

    if (st.progress >= 1.0) {
      this.activeStamp = null;
    }
  };

  SandSimulation.prototype._slumpPass = function (rate, talus) {
    var N = this.N;
    var h = this.baseH;
    var d = this.delta;
    var mask = this.insideMask;
    d.fill(0);

    // 8-neighbor isotropic angle-of-repose slumping (soft mounds, crisp dry-sand crater rims)
    var rateOrtho = rate * 0.68;
    var rateDiag = rate * 0.34;
    var talusPit = 0.066;
    var talusPitDiag = talusPit * 1.4142;
    var talusDiag = talus * 1.4142;

    for (var y = 0; y < N; y++) {
      var row = y * N;
      for (var x = 0; x < N; x++) {
        var idx = row + x;
        if (!mask[idx]) continue;
        var h0 = h[idx];
        var isPit0 = h0 < -0.02;

        if (x + 1 < N && mask[idx + 1]) {
          var h1 = h[idx + 1];
          var dhx = h1 - h0;
          var ax = dhx < 0 ? -dhx : dhx;
          var tLimX = (isPit0 || h1 < -0.02) ? talusPit : talus;
          if (ax > tLimX) {
            var fx = (ax - tLimX) * rateOrtho * (dhx > 0 ? 1 : -1);
            d[idx] += fx;
            d[idx + 1] -= fx;
          }
        }
        if (y + 1 < N && mask[idx + N]) {
          var h2 = h[idx + N];
          var dhy = h2 - h0;
          var ay = dhy < 0 ? -dhy : dhy;
          var tLimY = (isPit0 || h2 < -0.02) ? talusPit : talus;
          if (ay > tLimY) {
            var fy = (ay - tLimY) * rateOrtho * (dhy > 0 ? 1 : -1);
            d[idx] += fy;
            d[idx + N] -= fy;
          }
        }
        if (x + 1 < N && y + 1 < N && mask[idx + N + 1]) {
          var h3 = h[idx + N + 1];
          var dh1 = h3 - h0;
          var a1 = dh1 < 0 ? -dh1 : dh1;
          var tLimD1 = (isPit0 || h3 < -0.02) ? talusPitDiag : talusDiag;
          if (a1 > tLimD1) {
            var f1 = (a1 - tLimD1) * rateDiag * (dh1 > 0 ? 1 : -1);
            d[idx] += f1;
            d[idx + N + 1] -= f1;
          }
        }
        if (x - 1 >= 0 && y + 1 < N && mask[idx + N - 1]) {
          var h4 = h[idx + N - 1];
          var dh2 = h4 - h0;
          var a2 = dh2 < 0 ? -dh2 : dh2;
          var tLimD2 = (isPit0 || h4 < -0.02) ? talusPitDiag : talusDiag;
          if (a2 > tLimD2) {
            var f2 = (a2 - tLimD2) * rateDiag * (dh2 > 0 ? 1 : -1);
            d[idx] += f2;
            d[idx + N - 1] -= f2;
          }
        }
      }
    }

    for (var i = 0; i < N * N; i++) {
      if (mask[i]) {
        h[i] = clamp(h[i] + d[i], -0.95, 0.88);
      }
    }

    // Gentle crest rounding exclusively on positive mounds so peaks stay pillowy (never pointed cones)
    for (var y2 = 1; y2 < N - 1; y2++) {
      var r2 = y2 * N;
      for (var x2 = 1; x2 < N - 1; x2++) {
        var k = r2 + x2;
        if (!mask[k] || h[k] <= 0.025) continue;
        if (!mask[k - 1] || !mask[k + 1] || !mask[k - N] || !mask[k + N]) continue;
        var avg4 = (h[k - 1] + h[k + 1] + h[k - N] + h[k + N]) * 0.25;
        if (avg4 > 0.0 && h[k] > avg4) {
          h[k] -= (h[k] - avg4) * 0.06;
        }
      }
    }
  };

  SandSimulation.prototype._stepBlade = function (dt) {
    if (this.paused) return;
    var totalDelta = this.angularSpeed * this.speedMultiplier * dt;
    if (totalDelta <= 0) return;

    var subSteps = clamp(Math.ceil(totalDelta / 0.025), 1, 5);
    var stepAngle = totalDelta / subSteps;
    var N = this.N;
    var M = this.M;
    var load = this.bladeLoad;
    var loadNext = this.bladeLoadNext;
    var hubBinLo = Math.floor((( -this.hubClearRadius + 1) * 0.5) * M);
    var hubBinHi = Math.ceil(((  this.hubClearRadius + 1) * 0.5) * M);

    for (var step = 0; step < subSteps; step++) {
      var theta0 = this.bladeAngle;
      var theta1 = theta0 - stepAngle; // CCW rotation
      this.bladeAngle = theta1;

      var cos0 = Math.cos(theta0);
      var sin0 = Math.sin(theta0);
      var cos1 = Math.cos(theta1);
      var sin1 = Math.sin(theta1);

      // 1. Exact zero-crossing swept cells
      for (var y = 0; y < N; y++) {
        var v = this.vCoord[y];
        var row = y * N;
        for (var x = 0; x < N; x++) {
          var idx = row + x;
          if (!this.insideMask[idx]) continue;
          var r = this.radiusGrid[idx];
          if (r <= this.hubClearRadius || r >= 0.992) continue;

          var u = this.uCoord[x];
          var fwd0 = u * sin0 - v * cos0;
          var fwd1 = u * sin1 - v * cos1;
          var s = u * cos1 + v * sin1;

          var swept = s >= 0 ? (fwd0 >= 0 && fwd1 < 0) : (fwd0 <= 0 && fwd1 > 0);
          if (swept) {
            var binF = clamp(((s + 1) * 0.5) * (M - 1), 0, M - 1);
            var b0 = Math.floor(binF);
            var b1 = Math.min(M - 1, b0 + 1);
            var frac = binF - b0;
            var w0 = 1 - frac;
            var w1 = frac;
            var hVal = this.baseH[idx];
            if (hVal > 0.0005) {
              this.baseH[idx] = 0;
              load[b0] += hVal * w0;
              load[b1] += hVal * w1;
            } else if (hVal < -0.0005) {
              var availSwept = load[b0] * w0 + load[b1] * w1;
              if (availSwept > 0.0005) {
                // Bounded per-cell fill with bilinear bin withdrawal prevents scan-order starvation striations
                var need = -hVal;
                var give = Math.min(need, availSwept * 0.48);
                this.baseH[idx] = hVal + give;
                var d0 = Math.min(load[b0], give * w0);
                var d1 = Math.min(load[b1], give * w1);
                load[b0] -= d0;
                load[b1] -= d1;
                var rem = give - (d0 + d1);
                if (rem > 0) {
                  if (load[b0] > load[b1]) load[b0] = Math.max(0, load[b0] - rem);
                  else load[b1] = Math.max(0, load[b1] - rem);
                }
              }
            }
            this.grooveMask[idx] = Math.min(1.0, this.grooveMask[idx] + 0.88);
          } else {
            // Tight advancing-lip avalanche into entering edge of pit (bilinearly sampled)
            var fwdSigned = s >= 0 ? fwd1 : -fwd1;
            if (fwdSigned > 0 && fwdSigned < 0.032) {
              var hAhead = this.baseH[idx];
              if (hAhead < -0.012) {
                var binFA = clamp(((s + 1) * 0.5) * (M - 1), 0, M - 1);
                var ba0 = Math.floor(binFA);
                var ba1 = Math.min(M - 1, ba0 + 1);
                var fa = binFA - ba0;
                var avail = load[ba0] * (1 - fa) + load[ba1] * fa;
                if (avail > 0.02) {
                  var reach = clamp(0.012 + Math.sqrt(avail) * 0.006, 0.012, 0.030);
                  if (fwdSigned < reach) {
                    var edgeWeight = 1.0 - fwdSigned / reach;
                    var trickle = Math.min(-hAhead * 0.22, avail * 0.045 * edgeWeight);
                    this.baseH[idx] = hAhead + trickle;
                    var ta0 = Math.min(load[ba0], trickle * (1 - fa));
                    var ta1 = Math.min(load[ba1], trickle * fa);
                    load[ba0] -= ta0;
                    load[ba1] -= ta1;
                  }
                }
              }
            }
          }
        }
      }

      // 2. Radial lateral spreading with subtle outward centrifugal drift along blade
      loadNext.set(load);
      for (var b = 1; b < M - 1; b++) {
        if (b >= hubBinLo && b <= hubBinHi) {
          loadNext[b] = 0;
          continue;
        }
        var cur = load[b];
        if (cur <= 0.001) continue;
        // Higher mounds spread wider radially, elongating into a crescent sand ribbon
        var diffRate = clamp(0.15 + cur * 0.011, 0.15, 0.42);
        var share = cur * diffRate;
        var canLeft = !(b - 1 >= hubBinLo && b - 1 <= hubBinHi) && b > 2;
        var canRight = !(b + 1 >= hubBinLo && b + 1 <= hubBinHi) && b < M - 3;
        var wLeft = b > hubBinHi ? 0.465 : 0.535;
        var wRight = 1.0 - wLeft;
        if (canLeft && canRight) {
          loadNext[b] -= share;
          loadNext[b - 1] += share * wLeft;
          loadNext[b + 1] += share * wRight;
        } else if (canLeft) {
          loadNext[b] -= share * 0.5;
          loadNext[b - 1] += share * 0.5;
        } else if (canRight) {
          loadNext[b] -= share * 0.5;
          loadNext[b + 1] += share * 0.5;
        }
      }
      // 3. Natural under-blade bedding / ironing so excess sand flattens out smoothly
      var hasPits = this.depressionVolume > 2.0;
      var decay = hasPits ? Math.exp(-0.042 * stepAngle) : Math.exp(-0.28 * stepAngle);
      var floorDrain = (hasPits ? 0.04 : 0.56) * stepAngle;
      for (var k = 0; k < M; k++) {
        var nextLoad = loadNext[k] * decay - floorDrain;
        load[k] = nextLoad > 0.002 ? clamp(nextLoad, 0, 72.0) : 0;
      }
    }

    // Keep bladeAngle bounded to avoid precision loss over long runs
    var twoPi = Math.PI * 2;
    this.bladeAngle = ((this.bladeAngle % twoPi) + twoPi) % twoPi;
    if (this.bladeAngle > Math.PI) this.bladeAngle -= twoPi;
  };

  SandSimulation.prototype._updateAutoSpoon = function (dt) {
    if (!this.autoSpoonEnabled) {
      this.autoSpoon.state = 'idle';
      this.autoSpoon.phase = 0;
      return;
    }

    var sp = this.autoSpoon;
    if (sp.state === 'idle') {
      sp.timer -= dt;
      if (sp.timer <= 0) {
        // Pick a radial target where depressions exist and blade load is relatively low
        var target = this._findBestAutoSpoonTarget();
        if (!target) {
          sp.timer = 1.2;
          return;
        }
        sp.u = target.u;
        sp.v = target.v;
        sp.state = 'entering';
        sp.phase = 0;
        sp.amountRemaining = 1.0;
      }
    } else if (sp.state === 'entering') {
      sp.phase += dt / 0.55;
      if (sp.phase >= 1) {
        sp.state = 'pouring';
        sp.phase = 0;
        sp.pourDuration = this.depressionVolume < 160 ? 0.34 : 0.50;
      }
    } else if (sp.state === 'pouring') {
      sp.phase += dt / (sp.pourDuration || 0.50);
      this.pourSand(sp.u, sp.v, dt, 0.16, 1.85);
      if (sp.phase >= 1) {
        sp.state = 'leaving';
        sp.phase = 0;
      }
    } else if (sp.state === 'leaving') {
      sp.phase += dt / 0.45;
      if (sp.phase >= 1) {
        sp.state = 'idle';
        sp.phase = 0;
        sp.timer = 1.1 + Math.random() * 0.7;
      }
    }
  };

  SandSimulation.prototype._findBestAutoSpoonTarget = function () {
    var N = this.N;
    var bandDeficit = new Float32Array(8); // radius 0.14..0.90 split into 8 radial bands
    var bandSum = 0;

    for (var y = 0; y < N; y += 2) {
      var row = y * N;
      for (var x = 0; x < N; x += 2) {
        var idx = row + x;
        if (!this.insideMask[idx]) continue;
        var h = this.baseH[idx];
        if (h < -0.04) {
          var r = this.radiusGrid[idx];
          if (r > 0.13 && r < 0.92) {
            var band = clamp(Math.floor(((r - 0.13) / 0.79) * 8), 0, 7);
            bandDeficit[band] += -h;
            bandSum += -h;
          }
        }
      }
    }

    if (bandSum < 0.8) return null;
    if (this.totalBladeLoad > this.depressionVolume * 2.2 + 120) return null;

    var bestBand = 0;
    var bestScore = -1;
    for (var b = 0; b < 8; b++) {
      var rMid = 0.13 + ((b + 0.5) / 8) * 0.79;
      var binPos = this._binFromS(rMid);
      var binNeg = this._binFromS(-rMid);
      var existing = this.bladeLoad[binPos] + this.bladeLoad[binNeg];
      var score = bandDeficit[b] - existing * 0.35;
      if (score > bestScore) {
        bestScore = score;
        bestBand = b;
      }
    }

    if (bestScore <= 1.2) return null;

    var targetR = clamp(0.13 + ((bestBand + 0.5) / 8) * 0.79 + (Math.random() - 0.5) * 0.06, 0.17, 0.78);
    // Drop well ahead of the blade's upcoming sweep so the spoon finishes pouring before the blade arrives
    var aheadOffset = 1.35 + Math.random() * 0.55;
    var dropAngle = this.bladeAngle - aheadOffset;
    var u = Math.cos(dropAngle) * targetR;
    var v = Math.sin(dropAngle) * targetR;
    // Prefer lower/right hemisphere visually when feasible
    if (v < -0.15 && Math.random() < 0.65) {
      u = -u;
      v = -v;
    }
    return { u: clamp(u, -0.76, 0.76), v: clamp(v, -0.76, 0.76) };
  };

  SandSimulation.prototype._composeRenderHeight = function () {
    var N = this.N;
    var M = this.M;
    this.renderH.set(this.baseH);

    // 3-pass smoothing on bladeLoad for a silky, stair-step-free crescent ribbon
    var smooth = this.bladeLoadSmooth;
    var tmp = this.bladeLoadTmp;
    var hubBinLo = Math.floor(((-this.hubClearRadius + 1) * 0.5) * M);
    var hubBinHi = Math.ceil(((this.hubClearRadius + 1) * 0.5) * M);
    smooth.set(this.bladeLoad);
    for (var pass = 0; pass < 3; pass++) {
      tmp[0] = 0;
      tmp[M - 1] = 0;
      for (var b = 1; b < M - 1; b++) {
        if (b >= hubBinLo && b <= hubBinHi) {
          tmp[b] = 0;
        } else {
          tmp[b] = smooth[b - 1] * 0.25 + smooth[b] * 0.5 + smooth[b + 1] * 0.25;
        }
      }
      smooth.set(tmp);
    }

    var cosA = Math.cos(this.bladeAngle);
    var sinA = Math.sin(this.bladeAngle);

    // Project carried bladeLoad as broad pillowy crescent bow-wave with curved slip-face
    for (var y = 0; y < N; y++) {
      var v = this.vCoord[y];
      var row = y * N;
      for (var x = 0; x < N; x++) {
        var idx = row + x;
        if (!this.insideMask[idx]) continue;
        var r = this.radiusGrid[idx];
        if (r <= this.hubClearRadius || r >= 0.992) continue;

        var u = this.uCoord[x];
        var s = u * cosA + v * sinA;
        var fwd = u * sinA - v * cosA;
        var fwdSigned = s >= 0 ? fwd : -fwd;
        if (fwdSigned <= 0.002 || fwdSigned >= 0.23) continue;

        var binF = ((s + 1) * 0.5) * M;
        var b0 = clamp(Math.floor(binF), 0, M - 1);
        var b1 = clamp(b0 + 1, 0, M - 1);
        var frac = binF - b0;
        var load = smooth[b0] * (1 - frac) + smooth[b1] * frac;
        if (load < 0.008) continue;

        var wobble = 1.0 + 0.045 * Math.sin(s * 14.0 + this.bladeAngle * 1.6) + 0.025 * Math.cos(s * 23.0 - this.bladeAngle * 0.9);
        var ridgeWidth = clamp((0.024 + Math.pow(load, 0.52) * 0.030) * wobble, 0.024, 0.215);
        if (fwdSigned >= ridgeWidth) continue;

        var t = fwdSigned / ridgeWidth;
        var frontSlip = Math.pow(clamp(1.0 - Math.pow(t, 2.5), 0.0, 1.0), 0.55);
        var bladeLip = smoothstep(0.0, 0.075, t);
        var endFade = smoothstep(this.hubClearRadius, this.hubClearRadius + 0.065, r) * smoothstep(0.992, 0.945, r);
        var profile = frontSlip * bladeLip * endFade;
        var ridgeH = Math.min(0.42, Math.pow(load, 0.48) * 0.092) * profile;

        // C1-smooth merge over any unshaved positive mound (eliminates fold creases)
        var base = this.renderH[idx];
        var nextH = base > 0 ? smoothMax(base, ridgeH, 0.14) : base + ridgeH;
        this.renderH[idx] = clamp(nextH, -0.95, 1.05);
      }
    }
  };

  SandSimulation.prototype._measureAndPack = function () {
    var N = this.N;
    var dep = 0;
    for (var i = 0; i < N * N; i++) {
      var h = this.renderH[i];
      var g = this.grooveMask[i];
      var ridgeDiff = h - this.baseH[i];
      if (ridgeDiff > 0.012) {
        g *= clamp(1.0 - ridgeDiff * 6.0, 0.0, 1.0);
      }
      this.packedRG[i * 2] = h;
      this.packedRG[i * 2 + 1] = g;
      if (this.insideMask[i] && this.baseH[i] < -0.025) {
        dep += -this.baseH[i];
      }
    }

    var loadSum = 0;
    for (var b = 0; b < this.M; b++) {
      loadSum += this.bladeLoad[b];
    }

    this.depressionVolume = dep;
    this.totalBladeLoad = loadSum;

    if (dep > 8.0) {
      this.hadSignificantDepression = true;
      this.smoothedNotified = false;
    } else if (this.hadSignificantDepression && !this.smoothedNotified && dep < 0.45 && loadSum < 12.0) {
      this.smoothedNotified = true;
      this.hadSignificantDepression = false;
      if (this.onSmoothed) this.onSmoothed();
    }
  };

  SandSimulation.prototype.step = function (dt) {
    dt = clamp(dt, 0.001, 0.05);
    if (this.openingSpoon.active) {
      this.openingSpoon.phase += dt / this.openingSpoon.duration;
      if (this.openingSpoon.phase >= 1.0) {
        this.openingSpoon.active = false;
        this.openingSpoon.phase = 1.0;
      }
    }
    this._updateActiveStamp(dt);
    this._updateAutoSpoon(dt);
    this._stepBlade(dt);
    this._slumpPass(0.24, 0.048);
    this._composeRenderHeight();
    this._measureAndPack();
  };

  NS.SandSimulation = SandSimulation;
})(typeof window !== 'undefined' ? window : globalThis);
