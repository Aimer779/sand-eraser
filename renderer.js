(function (global) {
  'use strict';

  var NS = (global.SandEraser = global.SandEraser || {});
  NS.TRAY_SPAN = 1.085;

  var VERT_SRC = `#version 300 es
  precision highp float;
  out vec2 vUv;
  void main() {
    float x = float((gl_VertexID & 1) << 2) - 1.0;
    float y = float((gl_VertexID & 2) << 1) - 1.0;
    vUv = vec2(x, y) * 0.5 + 0.5;
    gl_Position = vec4(x, y, 0.0, 1.0);
  }`;

  var FRAG_SRC = `#version 300 es
  precision highp float;

  in vec2 vUv;
  out vec4 fragColor;

  uniform sampler2D uSimTex;
  uniform float uGridSize;
  uniform float uBladeAngle;
  uniform float uTraySpan;
  uniform float uTime;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  vec2 sampleSim(vec2 p) {
    vec2 f = clamp(p * 0.5 + 0.5, 0.0, 1.0) * uGridSize - 0.5;
    ivec2 maxI = ivec2(int(uGridSize) - 1);
    ivec2 i0 = clamp(ivec2(floor(f)), ivec2(0), maxI);
    ivec2 i1 = min(i0 + ivec2(1), maxI);
    vec2 t = clamp(f - floor(f), 0.0, 1.0);
    vec2 a = texelFetch(uSimTex, i0, 0).rg;
    vec2 b = texelFetch(uSimTex, ivec2(i1.x, i0.y), 0).rg;
    vec2 c = texelFetch(uSimTex, ivec2(i0.x, i1.y), 0).rg;
    vec2 d = texelFetch(uSimTex, i1, 0).rg;
    return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
  }

  float sampleH(vec2 p) {
    return sampleSim(p).r;
  }

  float sdRoundBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  void main() {
    // Tray coordinates: +u right, +v down
    vec2 p = vec2(vUv.x * 2.0 - 1.0, 1.0 - vUv.y * 2.0) * uTraySpan;
    float r = length(p);

    // Pure black-obsidian background + soft outer halo fading smoothly to zero before canvas boundary
    vec3 bgCol = vec3(0.01176, 0.01176, 0.01568);
    float haloFade = smoothstep(1.082, 1.022, r);
    float outerHalo = exp(-max(0.0, r - 1.024) * 44.0) * 0.25 * haloFade;
    bgCol += vec3(0.88, 0.91, 0.99) * outerHalo;

    if (r > 1.048) {
      fragColor = vec4(bgCol, 1.0);
      return;
    }

    // Sleek narrow glowing white LED ring (~2.7% of radius) + slim outer dark bezel
    if (r > 1.00) {
      float rimIn = smoothstep(0.996, 1.003, r);
      float rimOut = 1.0 - smoothstep(1.024, 1.031, r);
      float ledMask = rimIn * rimOut;

      float ringProfile = sin(clamp((r - 1.0) / 0.027, 0.0, 1.0) * 3.14159);
      vec3 ledCol = mix(vec3(0.76, 0.80, 0.88), vec3(0.995, 0.995, 1.0), pow(ringProfile, 0.50));

      float outerBezel = smoothstep(1.026, 1.031, r) * (1.0 - smoothstep(1.041, 1.048, r));
      vec3 bezelCol = vec3(0.08, 0.08, 0.09) * outerBezel;
      vec3 col = mix(bgCol, ledCol, ledMask) + bezelCol * (1.0 - ledMask);
      fragColor = vec4(col, 1.0);
      return;
    }

    // Inside circular sand bed (r <= 1.0)
    vec2 sim = sampleSim(p);
    float h = sim.r;
    float grooveMask = sim.g;

    // 3x3 Sobel normal in (+u right, +v down, +z up) space
    float eps = 2.0 / uGridSize;
    float hTL = sampleH(p + vec2(-eps, -eps));
    float hT  = sampleH(p + vec2( 0.0, -eps));
    float hTR = sampleH(p + vec2( eps, -eps));
    float hL  = sampleH(p + vec2(-eps,  0.0));
    float hR  = sampleH(p + vec2( eps,  0.0));
    float hBL = sampleH(p + vec2(-eps,  eps));
    float hB  = sampleH(p + vec2( 0.0,  eps));
    float hBR = sampleH(p + vec2( eps,  eps));

    float dhdu = ((hTR + 2.0 * hR + hBR) - (hTL + 2.0 * hL + hBL)) * 0.25;
    float dhdv = ((hBL + 2.0 * hB + hBR) - (hTL + 2.0 * hT + hTR)) * 0.25;
    float slopeScale = 19.0;
    vec3 N = normalize(vec3(-dhdu * slopeScale, -dhdv * slopeScale, 1.0));

    // Multi-scale organic quartz grain (dual-frequency rotated lattice + continuous mineral drift)
    vec2 grainCoordA = p * 390.0;
    vec2 pRot = mat2(0.80, -0.60, 0.60, 0.80) * p;
    vec2 grainCoordB = pRot * 640.0;
    float gA = hash12(floor(grainCoordA));
    float gB = hash12(floor(grainCoordB + vec2(37.1, 19.7)));
    float gDrift = valueNoise(p * 34.0) * 0.62 + valueNoise(p * 82.0) * 0.38;
    vec2 gVec = (hash22(floor(grainCoordA)) - 0.5) * 0.65 + (hash22(floor(grainCoordB)) - 0.5) * 0.35;

    // Ultra-subtle organic concentric sweep whisper (no vinyl-record stripes)
    float ringNoise = valueNoise(p * 18.0);
    float ringWave = sin(r * 340.0 + ringNoise * 2.2) * 0.5 + 0.5;
    float ringMicro = sin(r * 710.0 + valueNoise(p * 42.0) * 1.8) * 0.5 + 0.5;
    float concentric = mix(ringWave, ringMicro, 0.5) * grooveMask * (0.45 + 0.55 * ringNoise);

    // Subtle micro-grain normal perturbation + gentle concentric whisper
    vec2 radialDir = normalize(p + 1e-5);
    vec3 Nmicro = normalize(N + vec3(
      gVec.x * 0.14 + radialDir.x * (concentric - 0.5) * 0.022,
      gVec.y * 0.14 + radialDir.y * (concentric - 0.5) * 0.022,
      0.0
    ));

    // Primary overhead-upper grazing light (matches video pit shadow orientation)
    vec3 Lkey = normalize(vec3(-0.14, -0.76, 0.56));
    float ndlKey = max(dot(Nmicro, Lkey), 0.0);

    // Heightfield raymarch shadow along key light
    float shadow = 1.0;
    vec2 rayStep = Lkey.xy * 0.011;
    float rayZStep = Lkey.z * 0.165;
    float rayH = h + 0.008;
    for (int i = 1; i <= 12; i++) {
      vec2 sp = p + rayStep * float(i);
      if (length(sp) >= 0.995) break;
      rayH += rayZStep;
      float occH = sampleH(sp);
      float diff = occH - rayH;
      if (diff > 0.0) {
        shadow -= clamp(diff * 6.4, 0.0, 0.90) * (1.0 - float(i) / 14.0);
      }
    }
    shadow = clamp(shadow, 0.07, 1.0);

    // Multi-scale ambient occlusion (wide crater ring + tight pinhole ring)
    float aoSum = 0.0;
    float aoR = 0.036;
    aoSum += sampleH(p + vec2( aoR,  0.0));
    aoSum += sampleH(p + vec2(-aoR,  0.0));
    aoSum += sampleH(p + vec2( 0.0,  aoR));
    aoSum += sampleH(p + vec2( 0.0, -aoR));
    aoSum += sampleH(p + vec2( aoR * 0.7,  aoR * 0.7));
    aoSum += sampleH(p + vec2(-aoR * 0.7,  aoR * 0.7));
    aoSum += sampleH(p + vec2( aoR * 0.7, -aoR * 0.7));
    aoSum += sampleH(p + vec2(-aoR * 0.7, -aoR * 0.7));
    float avgWideH = aoSum * 0.125;

    float aoR2 = 0.015;
    float avgTightH = 0.25 * (
      sampleH(p + vec2( aoR2, 0.0)) +
      sampleH(p + vec2(-aoR2, 0.0)) +
      sampleH(p + vec2(0.0,  aoR2)) +
      sampleH(p + vec2(0.0, -aoR2))
    );
    float avgLocalH = mix(avgWideH, avgTightH, 0.45);
    float relH = min(0.0, h - avgLocalH) * 1.65 + max(0.0, h) * 0.44 + min(0.0, h) * 0.56;
    float cavityAO = clamp(0.95 + relH, 0.14, 1.15);

    // Authentic 360-degree LED rim radial falloff (luminous outer perimeter -> moodier center)
    float radialLight = mix(0.68, 1.12, pow(smoothstep(0.08, 0.985, r), 1.45));
    vec3 Lrim = normalize(vec3(radialDir.x, radialDir.y, 0.28));
    float rimWrap = max(dot(Nmicro, Lrim), 0.0);
    float rimFalloff = smoothstep(0.42, 0.995, r);
    float rimBounce = rimWrap * (0.16 + 0.40 * rimFalloff) + rimFalloff * 0.26;

    // Neutral-warm dry quartz sand palette + fine salt-and-pepper mineral flecks
    float baseMix = gDrift * 0.48 + gA * 0.30 + gB * 0.22;
    vec3 sandBase = mix(vec3(0.56, 0.50, 0.42), vec3(0.80, 0.75, 0.67), baseMix);
    float darkSpeck = smoothstep(0.86, 0.99, gB);
    float paleSilica = smoothstep(0.85, 0.99, gA);
    sandBase *= 1.0 - darkSpeck * 0.21;
    sandBase += vec3(0.09, 0.085, 0.075) * paleSilica;
    sandBase *= 0.991 + 0.018 * concentric;

    // Deep warm-charcoal pit shadows + neutral 5500K key light + cool-ivory LED rim wash
    vec3 shadowTint = vec3(0.11, 0.085, 0.062);
    vec3 keyLightCol = vec3(0.99, 0.97, 0.94);
    vec3 rimLightCol = vec3(0.95, 0.97, 1.0);

    float directTerm = ndlKey * shadow;
    vec3 lit = sandBase * (
      shadowTint * (0.34 * cavityAO) +
      keyLightCol * (0.58 * directTerm * cavityAO + 0.24 * cavityAO) * radialLight +
      rimLightCol * (rimBounce * 0.42)
    );

    // Subtle quartz micro-sparkle on sunlit silica grains
    vec3 Hhalf = normalize(Lkey + vec3(0.0, 0.0, 1.0));
    float glint = pow(max(dot(Nmicro, Hhalf), 0.0), 46.0) * smoothstep(0.72, 0.98, gA) * shadow;
    lit += vec3(0.96, 0.94, 0.90) * glint * 0.18;

    // Crisp hairline inner-wall contact AO + luminous inward LED bloom
    float innerWallAO = smoothstep(1.0, 0.988, r);
    lit *= mix(0.84, 1.0, innerWallAO);
    lit += vec3(0.88, 0.91, 0.97) * smoothstep(0.82, 0.995, r) * 0.16;

    // Rotating blade shadow & metallic body
    vec2 bladeDir = vec2(cos(uBladeAngle), sin(uBladeAngle));
    vec2 bladePerp = vec2(-bladeDir.y, bladeDir.x);

    // Depth-aware blade cast shadow along -Lkey.xy
    float bladeElev = 0.18;
    vec2 shadowOffset = -Lkey.xy * clamp((bladeElev - h) * 0.040, 0.004, 0.025);
    vec2 pShad = p - shadowOffset;
    float dShadPerp = abs(dot(pShad, bladePerp));
    float dShadAlong = abs(dot(pShad, bladeDir));
    if (dShadAlong < 0.996) {
      float bladeShadowMask = (1.0 - smoothstep(0.0045, 0.0155, dShadPerp)) * smoothstep(0.044, 0.068, dShadAlong);
      lit *= (1.0 - bladeShadowMask * 0.46);
    }

    // Actual scraper blade bar: dark charcoal-plum with cool lavender-silver spine & LED rim reflection
    float dPerp = dot(p, bladePerp);
    float absPerp = abs(dPerp);
    float dAlong = abs(dot(p, bladeDir));
    float halfBladeW = 0.0085;
    if (dAlong < 0.999 && absPerp < halfBladeW + 0.0035) {
      float bladeAlpha = 1.0 - smoothstep(halfBladeW - 0.0016, halfBladeW + 0.0016, absPerp);
      float edgeBevel = clamp(dot(bladePerp * sign(dPerp + 1e-6), Lkey.xy), -1.0, 1.0);
      float topSpec = smoothstep(halfBladeW * 0.18, halfBladeW * 0.92, absPerp) * max(edgeBevel, 0.0);
      float spine = 1.0 - smoothstep(0.0, halfBladeW * 0.52, absPerp);
      float rimRefl = smoothstep(0.42, 0.98, dAlong);
      float angleMod = 0.65 + 0.35 * abs(dot(bladePerp, Lkey.xy));

      vec3 bladeCol = vec3(0.085, 0.072, 0.10);
      bladeCol += vec3(0.46, 0.42, 0.54) * topSpec * angleMod;
      bladeCol += vec3(0.24, 0.21, 0.28) * spine * (0.6 + 0.5 * rimRefl);
      bladeCol += vec3(0.44, 0.44, 0.52) * rimRefl * (0.28 + 0.45 * topSpec);
      lit = mix(lit, bladeCol, bladeAlpha);
    }

    // Compact clear-acrylic square hub with directional glass rim refraction
    float hubHalf = 0.050;
    vec2 pHubLocal = vec2(dot(p, bladeDir), dot(p, bladePerp));
    vec2 pHubShadow = vec2(dot(p - shadowOffset * 0.85, bladeDir), dot(p - shadowOffset * 0.85, bladePerp));
    float sdHubShadow = sdRoundBox(pHubShadow, vec2(hubHalf), 0.011);
    float hubShadowMask = 1.0 - smoothstep(-0.004, 0.015, sdHubShadow);
    lit *= (1.0 - hubShadowMask * 0.20);

    float sdHub = sdRoundBox(pHubLocal, vec2(hubHalf), 0.011);
    if (sdHub < 0.005) {
      float hubAlpha = 1.0 - smoothstep(-0.0022, 0.0022, sdHub);
      // Clear acrylic look: keeps sand & blade subtly visible underneath with cool glass tint
      vec3 clearGlass = mix(lit, vec3(0.62, 0.59, 0.56), 0.30);

      // Approximate box-edge normal in world space for directional acrylic bevel specular
      vec2 edgeLocal = abs(pHubLocal.x) > abs(pHubLocal.y)
        ? vec2(sign(pHubLocal.x), 0.0)
        : vec2(0.0, sign(pHubLocal.y));
      vec2 edgeWorld = edgeLocal.x * bladeDir + edgeLocal.y * bladePerp;
      float edgeSun = clamp(dot(edgeWorld, Lkey.xy), -0.4, 1.0);

      float rimBevel = exp(-abs(sdHub + 0.0025) * 320.0);
      float innerBevel = exp(-abs(sdHub + 0.008) * 260.0);
      float axleRing = exp(-abs(length(p) - 0.022) * 260.0);

      vec3 hubCol = clearGlass;
      hubCol += vec3(0.44, 0.47, 0.54) * rimBevel * (0.45 + 0.65 * max(edgeSun, 0.0));
      hubCol += vec3(0.22, 0.24, 0.28) * innerBevel * 0.48;
      hubCol += vec3(0.20, 0.21, 0.24) * axleRing;
      // Compact metallic axle pin + tiny glint
      float pinMask = 1.0 - smoothstep(0.008, 0.012, length(p));
      float pinGlint = 1.0 - smoothstep(0.002, 0.005, length(p - Lkey.xy * 0.003));
      hubCol = mix(hubCol, vec3(0.15, 0.14, 0.16) + vec3(0.28) * pinGlint, pinMask * 0.72);
      lit = mix(lit, hubCol, hubAlpha);
    }

    // Subtle filmic tone curve + gentle micro dither
    lit = lit / (0.88 + lit * 0.24);
    lit += (hash12(gl_FragCoord.xy + uTime * 13.7) - 0.5) * 0.006;

    fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
  }`;

  function compileShader(gl, type, src) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      var info = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error('Shader compile error: ' + info);
    }
    return shader;
  }

  function SandRenderer(webglCanvas, overlayCanvas, sim) {
    this.webglCanvas = webglCanvas;
    this.overlayCanvas = overlayCanvas;
    this.sim = sim;
    this.traySpan = NS.TRAY_SPAN;
    this.dpr = 1;
    this.sizePx = 600;

    this.mode = 'none';
    this.gl = null;
    this.ctx2d = null;
    this.overlayCtx = overlayCanvas.getContext('2d');

    this.grains = [];
    this.pointer = { active: false, u: 0, v: 0, tool: 'spoon', down: false };

    this._initGL();
    this.resize();
  }

  SandRenderer.prototype._initGL = function () {
    var gl = this.webglCanvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance'
    });

    if (!gl) {
      this._init2DFallback();
      return;
    }

    try {
      var vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      var fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      var prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog));
      }

      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

      var N = this.sim.N;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, N, N, 0, gl.RG, gl.FLOAT, this.sim.packedRG);

      this.gl = gl;
      this.program = prog;
      this.simTex = tex;
      this.vao = gl.createVertexArray();
      this.uSimTexLoc = gl.getUniformLocation(prog, 'uSimTex');
      this.uGridSizeLoc = gl.getUniformLocation(prog, 'uGridSize');
      this.uBladeAngleLoc = gl.getUniformLocation(prog, 'uBladeAngle');
      this.uTraySpanLoc = gl.getUniformLocation(prog, 'uTraySpan');
      this.uTimeLoc = gl.getUniformLocation(prog, 'uTime');
      this.mode = 'webgl2';
    } catch (err) {
      console.warn('WebGL2 init failed, falling back to 2D:', err);
      this.gl = null;
      this._init2DFallback();
    }
  };

  SandRenderer.prototype._init2DFallback = function () {
    this.ctx2d = this.webglCanvas.getContext('2d');
    this._fallbackOffscreen = document.createElement('canvas');
    this._fallbackOffscreen.width = this.sim.N;
    this._fallbackOffscreen.height = this.sim.N;
    this._fallbackCtx = this._fallbackOffscreen.getContext('2d');
    this._fallbackImage = this._fallbackCtx.createImageData(this.sim.N, this.sim.N);
    this.mode = 'canvas2d';
  };

  SandRenderer.prototype.resize = function () {
    var rect = this.webglCanvas.parentElement.getBoundingClientRect();
    var cssSize = Math.max(200, Math.round(rect.width));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.sizePx = cssSize;

    var pxSize = Math.round(cssSize * this.dpr);
    this.webglCanvas.width = pxSize;
    this.webglCanvas.height = pxSize;
    this.overlayCanvas.width = pxSize;
    this.overlayCanvas.height = pxSize;

    if (this.gl) {
      this.gl.viewport(0, 0, pxSize, pxSize);
    }
  };

  SandRenderer.prototype.trayToPx = function (u, v) {
    var half = this.sizePx * 0.5;
    return {
      x: ((u / this.traySpan) * 0.5 + 0.5) * this.sizePx,
      y: ((v / this.traySpan) * 0.5 + 0.5) * this.sizePx,
      scale: half / this.traySpan
    };
  };

  SandRenderer.prototype.spawnPourGrains = function (u, v, count) {
    count = count || 6;
    for (var i = 0; i < count; i++) {
      if (this.grains.length > 140) this.grains.shift();
      this.grains.push({
        u: u - 0.025 + (Math.random() - 0.5) * 0.036,
        v: v - 0.07 + (Math.random() - 0.5) * 0.02,
        targetV: v + 0.015 + (Math.random() - 0.5) * 0.028,
        speed: 0.26 + Math.random() * 0.22,
        size: 1.5 + Math.random() * 1.6,
        alpha: 0.85 + Math.random() * 0.15
      });
    }
  };

  SandRenderer.prototype.updateOverlayParticles = function (dt) {
    for (var i = this.grains.length - 1; i >= 0; i--) {
      var g = this.grains[i];
      g.v += g.speed * dt;
      g.alpha -= dt * 1.65;
      if (g.v >= g.targetV + 0.02 || g.alpha <= 0) {
        this.grains.splice(i, 1);
      }
    }
  };

  SandRenderer.prototype._renderWebGL = function (timeSec) {
    var gl = this.gl;
    var N = this.sim.N;

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.simTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RG, gl.FLOAT, this.sim.packedRG);

    gl.uniform1i(this.uSimTexLoc, 0);
    gl.uniform1f(this.uGridSizeLoc, N);
    gl.uniform1f(this.uBladeAngleLoc, this.sim.bladeAngle);
    gl.uniform1f(this.uTraySpanLoc, this.traySpan);
    gl.uniform1f(this.uTimeLoc, timeSec);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  SandRenderer.prototype._render2DFallback = function () {
    var ctx = this.ctx2d;
    var N = this.sim.N;
    var img = this._fallbackImage;
    var data = img.data;
    var h = this.sim.renderH;

    for (var y = 0; y < N; y++) {
      var row = y * N;
      for (var x = 0; x < N; x++) {
        var idx = row + x;
        var p = idx * 4;
        if (!this.sim.insideMask[idx]) {
          data[p] = 3;
          data[p + 1] = 3;
          data[p + 2] = 4;
          data[p + 3] = 255;
          continue;
        }
        var hl = x > 0 ? h[idx - 1] : h[idx];
        var hr = x < N - 1 ? h[idx + 1] : h[idx];
        var hu = y > 0 ? h[idx - N] : h[idx];
        var hd = y < N - 1 ? h[idx + N] : h[idx];
        var shade = 0.85 + (hu - hd) * 3.8 + (hl - hr) * 1.1 + h[idx] * 0.45;
        shade = shade < 0.2 ? 0.2 : shade > 1.25 ? 1.25 : shade;
        data[p] = Math.min(255, Math.round(196 * shade));
        data[p + 1] = Math.min(255, Math.round(176 * shade));
        data[p + 2] = Math.min(255, Math.round(145 * shade));
        data[p + 3] = 255;
      }
    }

    this._fallbackCtx.putImageData(img, 0, 0);

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.fillStyle = '#030304';
    ctx.fillRect(0, 0, this.sizePx, this.sizePx);

    var center = this.sizePx * 0.5;
    var sandR = center / this.traySpan;

    ctx.drawImage(
      this._fallbackOffscreen,
      center - sandR,
      center - sandR,
      sandR * 2,
      sandR * 2
    );

    ctx.beginPath();
    ctx.arc(center, center, sandR * 1.0135, 0, Math.PI * 2);
    ctx.lineWidth = sandR * 0.027;
    ctx.strokeStyle = '#f2f5fb';
    ctx.stroke();

    ctx.translate(center, center);
    ctx.rotate(this.sim.bladeAngle);
    ctx.fillStyle = '#231d22';
    ctx.fillRect(-sandR * 0.995, -sandR * 0.009, sandR * 1.99, sandR * 0.018);

    ctx.fillStyle = 'rgba(220, 214, 205, 0.55)';
    var hub = sandR * 0.050;
    ctx.fillRect(-hub, -hub, hub * 2, hub * 2);
    ctx.restore();
  };

  SandRenderer.prototype._drawSpoonSilhouette = function (ctx, targetU, targetV, tiltProgress, opacity) {
    var pt = this.trayToPx(targetU, targetV);
    var scale = pt.scale;
    var angle = 0.84 - tiltProgress * 0.24; // Points toward bottom-right corner (+u, +v) like video

    ctx.save();
    ctx.globalAlpha = opacity;

    // Layer 1: Soft diffused cast shadow onto sand below (feathered via gradients, avoiding ctx.filter)
    ctx.save();
    ctx.translate(pt.x + scale * 0.012, pt.y + scale * 0.052);
    ctx.rotate(angle);

    ctx.save();
    ctx.scale(1, 0.65);
    var bowlShadowGrad = ctx.createRadialGradient(0, 0, scale * 0.015, 0, 0, scale * 0.138);
    bowlShadowGrad.addColorStop(0, 'rgba(10, 7, 5, 0.28)');
    bowlShadowGrad.addColorStop(0.45, 'rgba(10, 7, 5, 0.19)');
    bowlShadowGrad.addColorStop(0.78, 'rgba(10, 7, 5, 0.06)');
    bowlShadowGrad.addColorStop(1, 'rgba(10, 7, 5, 0.0)');
    ctx.fillStyle = bowlShadowGrad;
    ctx.beginPath();
    ctx.arc(0, 0, scale * 0.138, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    var shadowPasses = [
      { pad: 0.022, alpha: 0.06 },
      { pad: 0.012, alpha: 0.09 },
      { pad: 0.004, alpha: 0.12 }
    ];
    for (var sp = 0; sp < shadowPasses.length; sp++) {
      var pass = shadowPasses[sp];
      var hShadowGrad = ctx.createLinearGradient(scale * 0.06, 0, scale * 0.56, 0);
      hShadowGrad.addColorStop(0, 'rgba(10, 7, 5, ' + pass.alpha + ')');
      hShadowGrad.addColorStop(0.65, 'rgba(10, 7, 5, ' + (pass.alpha * 0.55).toFixed(3) + ')');
      hShadowGrad.addColorStop(1, 'rgba(10, 7, 5, 0.0)');
      ctx.fillStyle = hShadowGrad;
      ctx.beginPath();
      ctx.moveTo(scale * 0.065, -scale * (0.014 + pass.pad));
      ctx.lineTo(scale * 0.56, -scale * (0.032 + pass.pad));
      ctx.lineTo(scale * 0.56, scale * (0.032 + pass.pad));
      ctx.lineTo(scale * 0.065, scale * (0.014 + pass.pad));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Layer 2: Out-of-focus foreground underlit ceramic spoon bowl + tapered neck
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.rotate(angle);

    // Subtle soft DoF halo under handle and ceramic bowl
    var handleHaloGrad = ctx.createLinearGradient(scale * 0.06, 0, scale * 0.56, 0);
    handleHaloGrad.addColorStop(0, 'rgba(220, 214, 206, 0.24)');
    handleHaloGrad.addColorStop(0.55, 'rgba(216, 210, 202, 0.14)');
    handleHaloGrad.addColorStop(1, 'rgba(210, 206, 200, 0.0)');
    ctx.fillStyle = handleHaloGrad;
    ctx.beginPath();
    ctx.moveTo(scale * 0.066, -scale * 0.020);
    ctx.lineTo(scale * 0.56, -scale * 0.032);
    ctx.lineTo(scale * 0.56, scale * 0.032);
    ctx.lineTo(scale * 0.066, scale * 0.020);
    ctx.closePath();
    ctx.fill();

    // Tapered translucent white handle fading smoothly into transparency
    var handleGrad = ctx.createLinearGradient(scale * 0.06, 0, scale * 0.56, 0);
    handleGrad.addColorStop(0, 'rgba(228, 224, 218, 0.92)');
    handleGrad.addColorStop(0.55, 'rgba(216, 212, 206, 0.56)');
    handleGrad.addColorStop(1, 'rgba(210, 206, 200, 0.0)');

    ctx.fillStyle = handleGrad;
    ctx.beginPath();
    ctx.moveTo(scale * 0.068, -scale * 0.013);
    ctx.lineTo(scale * 0.56, -scale * 0.025);
    ctx.lineTo(scale * 0.56, scale * 0.025);
    ctx.lineTo(scale * 0.068, scale * 0.013);
    ctx.closePath();
    ctx.fill();

    // Soft outer halo for teardrop bowl rim
    var haloScale = scale * 1.045;
    ctx.fillStyle = 'rgba(220, 214, 206, 0.22)';
    ctx.beginPath();
    ctx.moveTo(haloScale * 0.086, 0);
    ctx.bezierCurveTo(haloScale * 0.072, -haloScale * 0.052, -haloScale * 0.042, -haloScale * 0.068, -haloScale * 0.092, 0);
    ctx.bezierCurveTo(-haloScale * 0.042, haloScale * 0.068, haloScale * 0.072, haloScale * 0.052, haloScale * 0.086, 0);
    ctx.closePath();
    ctx.fill();

    // Teardrop bowl outer shell with bright LED underlit rim bounce
    ctx.beginPath();
    ctx.moveTo(scale * 0.086, 0);
    ctx.bezierCurveTo(scale * 0.072, -scale * 0.052, -scale * 0.042, -scale * 0.068, -scale * 0.092, 0);
    ctx.bezierCurveTo(-scale * 0.042, scale * 0.068, scale * 0.072, scale * 0.052, scale * 0.086, 0);
    ctx.closePath();

    var rimGrad = ctx.createRadialGradient(
      -scale * 0.022, -scale * 0.008, scale * 0.010,
      0, 0, scale * 0.096
    );
    rimGrad.addColorStop(0, 'rgba(222, 216, 208, 0.92)');
    rimGrad.addColorStop(0.68, 'rgba(238, 234, 226, 0.94)');
    rimGrad.addColorStop(1, 'rgba(182, 178, 170, 0.88)');
    ctx.fillStyle = rimGrad;
    ctx.fill();

    // Concave shadowed inner bowl hollow (matches camera-facing shadow inside spoon)
    var hollowGrad = ctx.createRadialGradient(
      -scale * 0.005, 0, scale * 0.006,
      0, 0, scale * 0.072
    );
    hollowGrad.addColorStop(0, 'rgba(66, 54, 42, 0.72)');
    hollowGrad.addColorStop(0.62, 'rgba(128, 114, 98, 0.56)');
    hollowGrad.addColorStop(1, 'rgba(220, 214, 205, 0.0)');
    ctx.fillStyle = hollowGrad;
    ctx.beginPath();
    ctx.ellipse(-scale * 0.006, 0, scale * 0.068, scale * 0.042, 0, 0, Math.PI * 2);
    ctx.fill();

    // Fine sand pinch nestled in the spoon hollow
    if (tiltProgress < 0.86) {
      var sandAlpha = (0.86 * (1 - tiltProgress * 0.76)).toFixed(3);
      ctx.fillStyle = 'rgba(196, 176, 144, ' + sandAlpha + ')';
      ctx.beginPath();
      ctx.ellipse(-scale * 0.016, 0, scale * 0.042, scale * 0.027, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.restore();
  };

  SandRenderer.prototype._renderOverlay = function () {
    var ctx = this.overlayCtx;
    ctx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Falling sand grains
    for (var i = 0; i < this.grains.length; i++) {
      var g = this.grains[i];
      var pt = this.trayToPx(g.u, g.v);
      ctx.fillStyle = 'rgba(42, 32, 20, ' + (g.alpha * 0.45).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(pt.x + 1, pt.y + 1.5, g.size, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(235, 219, 190, ' + g.alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, g.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Opening 0:00-0:01 spoon withdrawal animation (or active auto-spoon)
    var sp = this.sim.autoSpoon;
    var osp = this.sim.openingSpoon;
    var edgeU = 1.10;
    var edgeV = 1.04;

    if (sp && sp.state !== 'idle') {
      var curU = sp.u;
      var curV = sp.v;
      var tilt = 0;
      var alpha = 1;

      if (sp.state === 'entering') {
        var tIn = 1 - Math.pow(1 - sp.phase, 3);
        curU = edgeU + (sp.u - edgeU) * tIn;
        curV = edgeV + (sp.v - edgeV) * tIn;
        alpha = Math.min(1, sp.phase * 1.6);
      } else if (sp.state === 'pouring') {
        tilt = Math.sin(Math.min(1, sp.phase) * Math.PI);
        if (Math.random() < 0.72) {
          this.spawnPourGrains(sp.u, sp.v, 2);
        }
      } else if (sp.state === 'leaving') {
        var tOut = sp.phase * sp.phase;
        curU = sp.u + (edgeU - sp.u) * tOut;
        curV = sp.v + (edgeV - sp.v) * tOut;
        alpha = Math.max(0, 1 - sp.phase * 1.1);
      }
      this._drawSpoonSilhouette(ctx, curU, curV, tilt, alpha);
    } else if (osp && osp.active) {
      var hold = 0.18;
      var tLeave = osp.phase <= hold ? 0 : (osp.phase - hold) / (1 - hold);
      var easeOut = tLeave * tLeave;
      var oU = osp.u + (edgeU - osp.u) * easeOut;
      var oV = osp.v + (edgeV - osp.v) * easeOut;
      var oAlpha = osp.phase <= hold ? 0.94 : Math.max(0, 0.94 * (1 - tLeave * 1.08));
      var oTilt = osp.phase <= hold ? 0.28 : 0.28 * (1 - tLeave);
      if (osp.phase < 0.24 && Math.random() < 0.45) {
        this.spawnPourGrains(osp.u, osp.v, 1);
      }
      this._drawSpoonSilhouette(ctx, oU, oV, oTilt, oAlpha);
    }

    // 3. User cursor (carve ring or tilted spoon)
    var ptr = this.pointer;
    if (ptr.active) {
      var rPtr = Math.hypot(ptr.u, ptr.v);
      if (rPtr < 1.04) {
        var isSpoon = ptr.tool === 'spoon';
        if (isSpoon) {
          var userTilt = ptr.down ? 0.78 : 0.08;
          this._drawSpoonSilhouette(ctx, ptr.u, ptr.v, userTilt, 0.94);
        } else {
          var pPt = this.trayToPx(ptr.u, ptr.v);
          var ringR = pPt.scale * (ptr.down ? 0.056 : 0.066);
          ctx.strokeStyle = ptr.down ? 'rgba(244, 236, 224, 0.85)' : 'rgba(232, 223, 210, 0.55)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(pPt.x, pPt.y, ringR, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = 'rgba(244, 236, 224, 0.75)';
          ctx.beginPath();
          ctx.arc(pPt.x, pPt.y, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  };

  SandRenderer.prototype.render = function (timeSec) {
    if (this.mode === 'webgl2') {
      this._renderWebGL(timeSec);
    } else if (this.mode === 'canvas2d') {
      this._render2DFallback();
    }
    this._renderOverlay();
  };

  NS.SandRenderer = SandRenderer;
})(typeof window !== 'undefined' ? window : globalThis);
