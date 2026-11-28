(function (global) {
  'use strict';

  var NS = (global.SandEraser = global.SandEraser || {});

  function init() {
    var appEl = document.getElementById('app');
    var stageEl = document.getElementById('stage');
    var webglCanvas = document.getElementById('sand-webgl');
    var overlayCanvas = document.getElementById('sand-overlay');
    var whisperEl = document.getElementById('status-whisper');

    var btnAutoSpoon = document.getElementById('btn-auto-spoon');
    var btnMusic = document.getElementById('btn-music');
    var iconMusicOn = document.getElementById('icon-music-on');
    var iconMusicOff = document.getElementById('icon-music-off');
    var btnAudio = document.getElementById('btn-audio');
    var iconAudioOn = document.getElementById('icon-audio-on');
    var iconAudioOff = document.getElementById('icon-audio-off');

    var btnCarve = document.getElementById('tool-carve');
    var btnSpoon = document.getElementById('tool-spoon');
    var btnImprintToggle = document.getElementById('btn-imprint-toggle');
    var imprintDrawer = document.getElementById('imprint-drawer');
    var imprintInput = document.getElementById('imprint-input');
    var btnImprintConfirm = document.getElementById('btn-imprint-confirm');

    var btnPlayToggle = document.getElementById('btn-play-toggle');
    var iconPause = document.getElementById('icon-pause');
    var iconPlay = document.getElementById('icon-play');
    var btnSpeed = document.getElementById('btn-speed');
    var btnResetSad = document.getElementById('btn-reset-sad');
    var btnFlatten = document.getElementById('btn-flatten');

    var whisperTimer = null;
    var hasInteracted = false;

    // 1.8s restrained skippable intro reveal
    var introVeil = document.getElementById('intro-veil');
    var introFinished = false;
    var introShowTimer = null;
    var introDoneTimer = null;

    function finishIntroImmediately() {
      if (introFinished) return;
      introFinished = true;
      if (introShowTimer) clearTimeout(introShowTimer);
      if (introDoneTimer) clearTimeout(introDoneTimer);
      appEl.classList.remove('is-intro');
      if (introVeil) {
        introVeil.classList.add('is-leaving');
        introVeil.classList.add('is-done');
      }
      window.removeEventListener('pointerdown', onIntroSkip, true);
      window.removeEventListener('keydown', onIntroSkip, true);
    }

    function revealStage() {
      if (introFinished) return;
      introFinished = true;
      appEl.classList.remove('is-intro');
      if (introVeil) {
        introVeil.classList.add('is-leaving');
        introDoneTimer = setTimeout(function () {
          introVeil.classList.add('is-done');
        }, 860);
      }
      window.removeEventListener('pointerdown', onIntroSkip, true);
      window.removeEventListener('keydown', onIntroSkip, true);
    }

    function onIntroSkip() {
      finishIntroImmediately();
    }

    var prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion || !introVeil) {
      finishIntroImmediately();
    } else {
      window.addEventListener('pointerdown', onIntroSkip, true);
      window.addEventListener('keydown', onIntroSkip, true);

      var fontGate = document.fonts && document.fonts.ready
        ? Promise.race([
            document.fonts.ready,
            new Promise(function (resolve) { setTimeout(resolve, 240); })
          ])
        : Promise.resolve();

      fontGate.then(function () {
        if (introFinished) return;
        requestAnimationFrame(function () {
          if (introFinished) return;
          introVeil.classList.add('is-shown');
          introShowTimer = setTimeout(revealStage, 880);
        });
      });
    }

    function showWhisper(text, glow, durationMs) {
      if (!whisperEl) return;
      if (whisperTimer) {
        clearTimeout(whisperTimer);
        whisperTimer = null;
      }
      whisperEl.textContent = text;
      whisperEl.classList.remove('is-quiet');
      if (glow) {
        whisperEl.classList.add('is-glow');
      } else {
        whisperEl.classList.remove('is-glow');
      }
      if (durationMs > 0) {
        whisperTimer = setTimeout(function () {
          whisperEl.classList.add('is-quiet');
          whisperEl.classList.remove('is-glow');
        }, durationMs);
      }
    }

    function quietInitialWhisper() {
      if (!whisperEl) return;
      if (!hasInteracted) {
        hasInteracted = true;
        setTimeout(function () {
          if (!whisperEl.classList.contains('is-glow')) {
            whisperEl.classList.add('is-quiet');
          }
        }, 1600);
      }
    }

    var audio = new NS.SandAudio();

    var sim = new NS.SandSimulation({
      gridSize: 320,
      bladeBins: 360,
      onSmoothed: function () {
        showWhisper('沙面已归平', true, 2800);
        audio.triggerSmoothedChime();
      }
    });

    var renderer = new NS.SandRenderer(webglCanvas, overlayCanvas, sim);

    var currentTool = 'spoon';
    var lastImprint = { type: 'preset', value: 'laugh', label: '大笑' };
    var speedOptions = [0.5, 1.0, 2.0];
    var speedIdx = 1;
    var pointerState = {
      down: false,
      pointerId: null,
      u: 0,
      v: 0,
      lastU: 0,
      lastV: 0
    };

    function setTool(tool) {
      currentTool = tool === 'spoon' ? 'spoon' : 'carve';
      renderer.pointer.tool = currentTool;
      btnCarve.classList.toggle('active', currentTool === 'carve');
      btnSpoon.classList.toggle('active', currentTool === 'spoon');
    }

    var currentDrawerTab = 'text';
    var panelText = document.getElementById('panel-text');
    var panelPattern = document.getElementById('panel-pattern');
    var drawerTabs = imprintDrawer.querySelectorAll('.drawer-tab');

    function setDrawerTab(tab) {
      currentDrawerTab = tab === 'pattern' ? 'pattern' : 'text';
      for (var t = 0; t < drawerTabs.length; t++) {
        var active = drawerTabs[t].getAttribute('data-tab') === currentDrawerTab;
        drawerTabs[t].classList.toggle('active', active);
        drawerTabs[t].setAttribute('aria-selected', active ? 'true' : 'false');
      }
      if (panelText) panelText.classList.toggle('hidden', currentDrawerTab !== 'text');
      if (panelPattern) panelPattern.classList.toggle('hidden', currentDrawerTab !== 'pattern');
      if (currentDrawerTab === 'text' && imprintDrawer.classList.contains('is-open')) {
        setTimeout(function () {
          imprintInput.focus();
        }, 20);
      }
    }

    for (var t = 0; t < drawerTabs.length; t++) {
      drawerTabs[t].addEventListener('click', function () {
        setDrawerTab(this.getAttribute('data-tab'));
      });
    }

    function setDrawerOpen(open) {
      var isOpen = !!open;
      if (isOpen) hideTooltip();
      imprintDrawer.classList.toggle('is-open', isOpen);
      imprintDrawer.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
      btnImprintToggle.classList.toggle('is-active', isOpen);
      btnImprintToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (isOpen && currentDrawerTab === 'text') {
        setTimeout(function () {
          imprintInput.focus();
        }, 40);
      }
    }

    function togglePlay() {
      sim.paused = !sim.paused;
      iconPause.classList.toggle('hidden', sim.paused);
      iconPlay.classList.toggle('hidden', !sim.paused);
    }

    function setAutoSpoon(enabled) {
      sim.autoSpoonEnabled = !!enabled;
      btnAutoSpoon.setAttribute('aria-pressed', sim.autoSpoonEnabled ? 'true' : 'false');
      if (sim.autoSpoonEnabled) {
        sim.autoSpoon.timer = 0.35;
      }
    }

    function submitImprintText(rawText) {
      var text = (rawText != null ? String(rawText) : imprintInput.value).trim();
      if (!text) return false;
      audio.unlock();
      var ok = sim.imprintText(text);
      if (ok) {
        lastImprint = { type: 'text', value: text, label: text };
        audio.triggerStamp();
        quietInitialWhisper();
        setDrawerOpen(false);
        showWhisper('已将「' + text + '」压入沙面', false, 2400);
      }
      return ok;
    }

    function clientToTray(clientX, clientY) {
      var rect = stageEl.getBoundingClientRect();
      var nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      var ny = ((clientY - rect.top) / rect.height) * 2 - 1;
      return {
        u: nx * NS.TRAY_SPAN,
        v: ny * NS.TRAY_SPAN
      };
    }

    stageEl.addEventListener('pointerenter', function (e) {
      var pt = clientToTray(e.clientX, e.clientY);
      renderer.pointer.active = true;
      renderer.pointer.u = pt.u;
      renderer.pointer.v = pt.v;
    });

    stageEl.addEventListener('pointerleave', function () {
      renderer.pointer.active = false;
    });

    stageEl.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      audio.unlock();
      quietInitialWhisper();
      if (imprintDrawer.classList.contains('is-open')) {
        setDrawerOpen(false);
      }

      var pt = clientToTray(e.clientX, e.clientY);
      if (Math.hypot(pt.u, pt.v) > 1.02) return;

      stageEl.setPointerCapture(e.pointerId);
      pointerState.down = true;
      pointerState.pointerId = e.pointerId;
      pointerState.u = pt.u;
      pointerState.v = pt.v;
      pointerState.lastU = pt.u;
      pointerState.lastV = pt.v;

      renderer.pointer.active = true;
      renderer.pointer.down = true;
      renderer.pointer.u = pt.u;
      renderer.pointer.v = pt.v;

      if (currentTool === 'spoon') {
        sim.pourSand(pt.u, pt.v, 0.032, 0.165, 2.4);
        renderer.spawnPourGrains(pt.u, pt.v, 4);
        audio.triggerPourPulse();
      } else {
        sim.carveStroke(pt.u, pt.v, pt.u, pt.v, 0.068, 0.34);
        audio.triggerCarvePulse(0.05);
      }
    });

    stageEl.addEventListener('pointermove', function (e) {
      var pt = clientToTray(e.clientX, e.clientY);
      renderer.pointer.active = true;
      renderer.pointer.u = pt.u;
      renderer.pointer.v = pt.v;

      if (!pointerState.down || pointerState.pointerId !== e.pointerId) return;

      var prevU = pointerState.u;
      var prevV = pointerState.v;
      pointerState.u = pt.u;
      pointerState.v = pt.v;

      if (currentTool === 'spoon') {
        // Pouring handled continuously in animation loop, also sprinkle along fast drag
        var d = Math.hypot(pt.u - prevU, pt.v - prevV);
        if (d > 0.03) {
          sim.pourSand(pt.u, pt.v, 0.016, 0.165, 2.2);
          renderer.spawnPourGrains(pt.u, pt.v, 2);
        }
      } else {
        var dist = Math.hypot(pt.u - prevU, pt.v - prevV);
        sim.carveStroke(prevU, prevV, pt.u, pt.v, 0.068, 0.34);
        audio.triggerCarvePulse(dist);
      }
    });

    function endPointer(e) {
      if (pointerState.pointerId !== e.pointerId) return;
      pointerState.down = false;
      pointerState.pointerId = null;
      renderer.pointer.down = false;
    }

    stageEl.addEventListener('pointerup', endPointer);
    stageEl.addEventListener('pointercancel', endPointer);

    // UI button bindings
    btnCarve.addEventListener('click', function () {
      audio.unlock();
      setTool('carve');
    });

    btnSpoon.addEventListener('click', function () {
      audio.unlock();
      setTool('spoon');
    });

    btnAutoSpoon.addEventListener('click', function () {
      audio.unlock();
      setAutoSpoon(!sim.autoSpoonEnabled);
    });

    function toggleMusic() {
      var next = !audio.musicEnabled;
      audio.setMusicEnabled(next);
      if (btnMusic) btnMusic.setAttribute('aria-pressed', next ? 'true' : 'false');
      if (iconMusicOn) iconMusicOn.classList.toggle('hidden', !next);
      if (iconMusicOff) iconMusicOff.classList.toggle('hidden', next);
    }

    if (btnMusic) {
      btnMusic.addEventListener('click', function () {
        audio.unlock();
        toggleMusic();
      });
    }

    btnAudio.addEventListener('click', function () {
      audio.unlock();
      var next = !audio.enabled;
      audio.setEnabled(next);
      btnAudio.setAttribute('aria-pressed', next ? 'true' : 'false');
      iconAudioOn.classList.toggle('hidden', !next);
      iconAudioOff.classList.toggle('hidden', next);
    });

    btnImprintToggle.addEventListener('click', function () {
      audio.unlock();
      setDrawerOpen(!imprintDrawer.classList.contains('is-open'));
    });

    btnImprintConfirm.addEventListener('click', function () {
      submitImprintText();
    });

    imprintInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitImprintText();
      } else if (e.key === 'Escape') {
        hideTooltip();
        setDrawerOpen(false);
      }
    });

    var chips = imprintDrawer.querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener('click', function () {
        audio.unlock();
        quietInitialWhisper();
        var preset = this.getAttribute('data-preset');
        var text = this.getAttribute('data-text');
        if (preset) {
          var presetLabel = this.textContent ? this.textContent.trim() : '';
          lastImprint = { type: 'preset', value: preset, label: presetLabel || preset };
          sim.applyPreset(preset);
          audio.triggerStamp();
          setDrawerOpen(false);
          if (presetLabel) {
            showWhisper('已印入「' + presetLabel + '」', false, 2000);
          }
        } else if (text) {
          imprintInput.value = text;
          submitImprintText(text);
        }
      });
    }

    btnPlayToggle.addEventListener('click', function () {
      audio.unlock();
      togglePlay();
    });

    btnSpeed.addEventListener('click', function () {
      audio.unlock();
      speedIdx = (speedIdx + 1) % speedOptions.length;
      sim.speedMultiplier = speedOptions[speedIdx];
      btnSpeed.textContent = sim.speedMultiplier + '×';
    });

    btnResetSad.addEventListener('click', function () {
      audio.unlock();
      if (lastImprint.type === 'text') {
        sim.imprintText(lastImprint.value);
        audio.triggerStamp();
        showWhisper('已重演「' + lastImprint.value + '」', false, 2000);
      } else {
        sim.applyPreset(lastImprint.value);
        audio.triggerStamp();
        showWhisper('已重演「' + lastImprint.label + '」', false, 2000);
      }
    });

    btnFlatten.addEventListener('click', function () {
      audio.unlock();
      sim.applyPreset('flat');
      showWhisper('沙面已归平', true, 2000);
    });

    document.addEventListener('keydown', function (e) {
      var activeTag = document.activeElement ? document.activeElement.tagName : '';
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        audio.unlock();
        togglePlay();
      } else if (e.key === '1') {
        setTool('carve');
      } else if (e.key === '2') {
        setTool('spoon');
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        setDrawerOpen(!imprintDrawer.classList.contains('is-open'));
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        audio.unlock();
        toggleMusic();
      } else if (e.key === 'Escape') {
        hideTooltip();
        setDrawerOpen(false);
      }
    });

    window.addEventListener('resize', function () {
      hideTooltip();
      renderer.resize();
    });

    document.addEventListener('visibilitychange', function () {
      audio.setVisibilityPaused(document.hidden);
    });

    // Custom tooltip controller (replaces native browser title popups)
    var tooltipEl = document.getElementById('ui-tooltip');
    var tooltipTextEl = tooltipEl ? tooltipEl.querySelector('.ui-tooltip-text') : null;
    var tooltipKbdEl = tooltipEl ? tooltipEl.querySelector('.ui-tooltip-kbd') : null;
    var tooltipTimer = null;
    var activeTooltipTarget = null;
    var canHover = window.matchMedia ? window.matchMedia('(hover: hover)').matches : true;

    function hideTooltip() {
      if (tooltipTimer) {
        clearTimeout(tooltipTimer);
        tooltipTimer = null;
      }
      activeTooltipTarget = null;
      if (!tooltipEl) return;
      tooltipEl.classList.remove('is-visible');
      tooltipEl.setAttribute('aria-hidden', 'true');
    }

    function positionAndShowTooltip(el) {
      if (!tooltipEl || !tooltipTextEl || !el) return;
      if (imprintDrawer.classList.contains('is-open') && el.closest('.dock')) return;

      var text = el.getAttribute('data-tooltip');
      if (!text) return;
      var kbd = el.getAttribute('data-kbd');
      var pos = el.getAttribute('data-tooltip-pos') === 'bottom' ? 'bottom' : 'top';

      tooltipTextEl.textContent = text;
      if (tooltipKbdEl) {
        if (kbd) {
          tooltipKbdEl.textContent = kbd;
          tooltipKbdEl.classList.remove('hidden');
        } else {
          tooltipKbdEl.textContent = '';
          tooltipKbdEl.classList.add('hidden');
        }
      }

      tooltipEl.classList.toggle('is-bottom', pos === 'bottom');
      tooltipEl.style.left = '0px';
      tooltipEl.style.top = '0px';

      var rect = el.getBoundingClientRect();
      var tipRect = tooltipEl.getBoundingClientRect();
      var margin = 12;

      var left = rect.left + (rect.width - tipRect.width) * 0.5;
      left = Math.max(margin, Math.min(window.innerWidth - tipRect.width - margin, left));

      var top = pos === 'bottom' ? rect.bottom + 9 : rect.top - tipRect.height - 9;
      top = Math.max(margin, Math.min(window.innerHeight - tipRect.height - margin, top));

      tooltipEl.style.left = Math.round(left) + 'px';
      tooltipEl.style.top = Math.round(top) + 'px';
      tooltipEl.classList.add('is-visible');
      tooltipEl.setAttribute('aria-hidden', 'false');
    }

    function scheduleTooltip(el, immediate) {
      if (tooltipTimer) {
        clearTimeout(tooltipTimer);
        tooltipTimer = null;
      }
      activeTooltipTarget = el;
      if (immediate) {
        positionAndShowTooltip(el);
      } else {
        tooltipTimer = setTimeout(function () {
          if (activeTooltipTarget === el) {
            positionAndShowTooltip(el);
          }
        }, 140);
      }
    }

    var tipTargets = document.querySelectorAll('[data-tooltip]');
    for (var ti = 0; ti < tipTargets.length; ti++) {
      (function (el) {
        el.addEventListener('pointerenter', function (e) {
          if (!canHover || e.pointerType === 'touch') return;
          scheduleTooltip(el, false);
        });
        el.addEventListener('pointerleave', function () {
          if (activeTooltipTarget === el) hideTooltip();
        });
        el.addEventListener('pointerdown', function () {
          hideTooltip();
        });
        el.addEventListener('focus', function () {
          if (el.matches && el.matches(':focus-visible')) {
            scheduleTooltip(el, true);
          }
        });
        el.addEventListener('blur', function () {
          if (activeTooltipTarget === el) hideTooltip();
        });
      })(tipTargets[ti]);
    }

    // Main loop
    var lastTs = performance.now();
    function frame(now) {
      var dt = Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (pointerState.down && currentTool === 'spoon') {
        if (Math.hypot(pointerState.u, pointerState.v) < 1.0) {
          sim.pourSand(pointerState.u, pointerState.v, dt, 0.165, 2.35);
          if (Math.random() < 0.78) {
            renderer.spawnPourGrains(pointerState.u, pointerState.v, 2);
          }
          audio.triggerPourPulse();
        }
      }

      sim.step(dt);
      renderer.updateOverlayParticles(dt);
      renderer.render(now / 1000);
      audio.update(dt, sim);

      requestAnimationFrame(frame);
    }

    // Expose read-only & automation inspection handle
    global.__sandApp = {
      sim: sim,
      renderer: renderer,
      audio: audio,
      imprintText: function (txt) {
        return submitImprintText(txt);
      },
      applyPreset: function (name) {
        if (name && name !== 'flat') {
          lastImprint = { type: 'preset', value: name, label: name };
        }
        sim.applyPreset(name);
      },
      setAutoSpoon: setAutoSpoon,
      setTool: setTool
    };

    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
