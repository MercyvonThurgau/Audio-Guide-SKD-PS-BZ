/* ==========================================================================
   SKD Audio-Guide – Clientseitige Anwendungslogik (Offline-PWA)
   - Routenführung & Fortschrittsspeicherung (localStorage)
   - Interaktiver SVG-Lageplan (Semperbau am Zwinger, 3 Etagen)
   - Dual-Voice Audio-Controller (Original vs. KI-Stimme, nahtloser Wechsel)
     inkl. automatischem Demo-Takt-Fallback, solange MP3-Dateien fehlen
   - Zeitgesteuerte Bild-Pins (erste 90 Sekunden) & Zoom-Viewer
   - Vier Vertiefungsmodule inkl. interaktivem Bildvergleich & Station-6-Exkurs
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'skd_antike_frauenbilder_v1';

  const appState = {
    data: null,
    view: 'home',            // 'home' | 'station' | 'complete'
    currentStationId: 1,
    completedIds: [],
    voice: 'original',       // 'original' | 'ki'
    playbackRate: 1.0,       // 1.0 | 1.25
    activeFloor: 'eg',       // 'eg' | 'pavillon' | 'og1'
    activePinNumber: null,
    manualPinHoldUntil: 0,
    bilingualSideBySide: false,
    showAllTransitions: false,
    swRegistration: null
  };

  /* -------------------- Hilfsfunktionen -------------------- */

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function loadSavedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed.currentStationId === 'number') {
        appState.currentStationId = Math.min(6, Math.max(1, parsed.currentStationId));
      }
      if (Array.isArray(parsed.completedIds)) {
        appState.completedIds = parsed.completedIds.filter((n) => Number.isInteger(n) && n >= 1 && n <= 6);
      }
      if (parsed.voice === 'original' || parsed.voice === 'ki') {
        appState.voice = parsed.voice;
      }
      if (parsed.playbackRate === 1 || parsed.playbackRate === 1.25) {
        appState.playbackRate = parsed.playbackRate;
      }
    } catch (_) {
      // Speicher im Privatmodus ggf. nicht verfügbar
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        currentStationId: appState.currentStationId,
        completedIds: appState.completedIds,
        voice: appState.voice,
        playbackRate: appState.playbackRate
      }));
    } catch (_) {}
  }

  function getStation(id) {
    if (!appState.data) return null;
    return appState.data.stations.find((s) => s.id === id) || appState.data.stations[0];
  }

  function markCompleted(stationId) {
    if (!appState.completedIds.includes(stationId)) {
      appState.completedIds.push(stationId);
      appState.completedIds.sort((a, b) => a - b);
      saveState();
    }
  }

  /**
   * Erzeugt eine elegante Museums-Platzhalterkarte, falls eine JPG-Datei noch nicht in /images liegt.
   */
  function buildArtworkFallbackHtml(title, subtitle, expectedPath) {
    return `
      <div class="fallback-frame">
        <svg class="fallback-silhouette" viewBox="0 0 64 64" aria-hidden="true">
          <rect x="10" y="52" width="44" height="5" rx="2" fill="currentColor" opacity="0.35"/>
          <path d="M22 52 L24 22 C24 15 40 15 40 22 L42 52 Z" fill="none" stroke="currentColor" stroke-width="2.2"/>
          <circle cx="32" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="2.2"/>
          <path d="M25 28 C29 33 35 33 39 28" fill="none" stroke="currentColor" stroke-width="1.6"/>
        </svg>
        <p class="fallback-title">${escapeHtml(title)}</p>
        ${subtitle ? `<p class="fallback-artist">${escapeHtml(subtitle)}</p>` : ''}
        <span class="fallback-path">${escapeHtml(expectedPath)}</span>
      </div>
    `;
  }

  /**
   * Lädt ein Bild in ein <img>-Element und schaltet bei fehlender Datei sauber auf den Museums-Platzhalter um.
   */
  function bindImageWithFallback(imgEl, fallbackEl, src, alt, title, subtitle) {
    imgEl.alt = alt || title || '';
    imgEl.hidden = false;
    if (fallbackEl) {
      fallbackEl.hidden = true;
      fallbackEl.innerHTML = buildArtworkFallbackHtml(title, subtitle, src);
    }
    imgEl.dataset.fallbackActive = '0';
    imgEl.onload = () => {
      imgEl.hidden = false;
      imgEl.dataset.fallbackActive = '0';
      if (fallbackEl) fallbackEl.hidden = true;
    };
    imgEl.onerror = () => {
      imgEl.hidden = true;
      imgEl.dataset.fallbackActive = '1';
      if (fallbackEl) fallbackEl.hidden = false;
    };
    imgEl.src = src;
  }

  /* ==========================================================================
     DUAL-VOICE AUDIO CONTROLLER (Original vs. KI-Stimme + Demo-Takt-Fallback)
     ========================================================================== */

  class DualVoiceAudioController {
    constructor(audioEl, callbacks) {
      this.audio = audioEl;
      this.cb = callbacks || {};
      this.sources = { original: '', ki: '' };
      this.voice = 'original';
      this.rate = 1.0;
      this.expectedDuration = 90;
      this.demoMode = false;
      this.demoPlaying = false;
      this.demoTime = 0;
      this.demoTimer = null;
      this.lastTick = 0;
      this.pendingSeek = null;
      this.pendingAutoPlay = false;

      this.audio.addEventListener('loadedmetadata', () => {
        if (this.demoMode) return;
        const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0
          ? this.audio.duration
          : this.expectedDuration;
        this.expectedDuration = dur;
        this.audio.playbackRate = this.rate;
        if (this.pendingSeek !== null) {
          this.audio.currentTime = Math.min(dur, Math.max(0, this.pendingSeek));
          this.pendingSeek = null;
        }
        if (this.pendingAutoPlay) {
          this.pendingAutoPlay = false;
          this.audio.play().catch(() => {});
        }
        this.emitUpdate();
      });

      this.audio.addEventListener('timeupdate', () => {
        if (!this.demoMode) this.emitUpdate();
      });

      this.audio.addEventListener('play', () => {
        if (!this.demoMode) this.emitState();
      });

      this.audio.addEventListener('pause', () => {
        if (!this.demoMode) this.emitState();
      });

      this.audio.addEventListener('ended', () => {
        if (!this.demoMode) {
          this.emitState();
          if (this.cb.onEnded) this.cb.onEnded();
        }
      });

      this.audio.addEventListener('error', () => {
        // MP3 noch nicht vorhanden -> nahtlos in den Demo-Takt-Modus schalten
        this.activateDemoMode(this.pendingSeek !== null ? this.pendingSeek : this.demoTime, this.pendingAutoPlay);
        this.pendingSeek = null;
        this.pendingAutoPlay = false;
      });
    }

    setCallbacks(callbacks) {
      this.cb = callbacks || {};
    }

    load(sources, durationSec, voice, rate) {
      this.stopDemoLoop();
      this.audio.pause();
      this.sources = {
        original: sources.original || '',
        ki: sources.ki || ''
      };
      this.expectedDuration = Number(durationSec) || 90;
      this.voice = voice || 'original';
      this.rate = rate || 1.0;
      this.demoMode = false;
      this.demoPlaying = false;
      this.demoTime = 0;
      this.pendingSeek = 0;
      this.pendingAutoPlay = false;

      const src = this.sources[this.voice];
      if (src) {
        this.audio.src = src;
        this.audio.load();
      } else {
        this.activateDemoMode(0, false);
      }
      this.emitState();
      this.emitUpdate();
    }

    activateDemoMode(startSec, shouldPlay) {
      this.demoMode = true;
      this.demoTime = Math.min(this.expectedDuration, Math.max(0, Number(startSec) || 0));
      if (shouldPlay) {
        this.startDemoLoop();
      } else {
        this.stopDemoLoop();
      }
      this.emitState();
      this.emitUpdate();
    }

    startDemoLoop() {
      this.stopDemoLoop();
      if (this.demoTime >= this.expectedDuration) {
        this.demoTime = 0;
      }
      this.demoPlaying = true;
      this.lastTick = performance.now();
      this.demoTimer = window.setInterval(() => {
        const now = performance.now();
        const dt = ((now - this.lastTick) / 1000) * this.rate;
        this.lastTick = now;
        this.demoTime = Math.min(this.expectedDuration, this.demoTime + dt);
        this.emitUpdate();
        if (this.demoTime >= this.expectedDuration) {
          this.stopDemoLoop();
          this.emitState();
          if (this.cb.onEnded) this.cb.onEnded();
        }
      }, 150);
      this.emitState();
    }

    stopDemoLoop() {
      if (this.demoTimer) {
        clearInterval(this.demoTimer);
        this.demoTimer = null;
      }
      this.demoPlaying = false;
    }

    isPlaying() {
      return this.demoMode ? this.demoPlaying : (!this.audio.paused && !this.audio.ended);
    }

    getCurrentTime() {
      return this.demoMode ? this.demoTime : (Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0);
    }

    getDuration() {
      if (this.demoMode) return this.expectedDuration;
      return Number.isFinite(this.audio.duration) && this.audio.duration > 0
        ? this.audio.duration
        : this.expectedDuration;
    }

    play() {
      if (this.demoMode) {
        this.startDemoLoop();
        return;
      }
      this.audio.playbackRate = this.rate;
      const p = this.audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Falls Datei nicht abspielbar / 404, auf Demo-Takt umschalten
          this.activateDemoMode(this.getCurrentTime(), true);
        });
      }
    }

    pause() {
      if (this.demoMode) {
        this.stopDemoLoop();
        this.emitState();
        return;
      }
      this.audio.pause();
    }

    togglePlay() {
      if (this.isPlaying()) {
        this.pause();
      } else {
        this.play();
      }
    }

    seek(sec) {
      const clamped = Math.min(this.getDuration(), Math.max(0, Number(sec) || 0));
      if (this.demoMode) {
        this.demoTime = clamped;
        this.emitUpdate();
        return;
      }
      if (this.audio.readyState >= 1) {
        this.audio.currentTime = clamped;
      } else {
        this.pendingSeek = clamped;
      }
      this.emitUpdate();
    }

    rewind(deltaSec) {
      this.seek(this.getCurrentTime() - deltaSec);
    }

    setRate(rate) {
      this.rate = rate;
      if (!this.demoMode) {
        this.audio.playbackRate = rate;
      }
      this.emitState();
    }

    /**
     * Nahtloser Sprecherwechsel: bewahrt exakte Sekunde, Play-Status und Geschwindigkeit.
     */
    switchVoice(newVoice) {
      if (this.voice === newVoice) return;
      const keepTime = this.getCurrentTime();
      const wasPlaying = this.isPlaying();
      this.voice = newVoice;

      const nextSrc = this.sources[newVoice];
      if (!nextSrc) {
        this.activateDemoMode(keepTime, wasPlaying);
        return;
      }

      this.stopDemoLoop();
      this.audio.pause();
      this.demoMode = false;
      this.demoTime = keepTime;
      this.pendingSeek = keepTime;
      this.pendingAutoPlay = wasPlaying;
      this.audio.src = nextSrc;
      this.audio.load();
      this.emitState();
      this.emitUpdate();
    }

    emitUpdate() {
      if (this.cb.onTimeUpdate) {
        this.cb.onTimeUpdate(this.getCurrentTime(), this.getDuration(), this.demoMode);
      }
    }

    emitState() {
      if (this.cb.onStateChange) {
        this.cb.onStateChange(this.isPlaying(), this.demoMode, this.rate, this.voice);
      }
    }
  }

  let mainPlayer = null;
  let subPlayer = null;

  /* ==========================================================================
     INTERAKTIVER VEKTOR-LAGEPLAN (SVG · SEMPERBAU AM ZWINGER)
     ========================================================================== */

  function renderSvgForFloor(floorId) {
    const stations = appState.data.stations;

    const renderStationNode = (stationId, x, y, subLabel) => {
      const isCurrent = appState.currentStationId === stationId;
      const isDone = appState.completedIds.includes(stationId);
      const cls = ['svg-node'];
      if (isCurrent) cls.push('is-current');
      else if (isDone) cls.push('is-done');

      const labelText = isDone && !isCurrent ? '✓' : String(stationId);
      const station = getStation(stationId);
      const aria = `Station ${stationId}: ${station ? station.title : ''}`;

      return `
        <g class="${cls.join(' ')}" data-map-station="${stationId}" tabindex="0" role="button" aria-label="${escapeHtml(aria)}">
          ${isCurrent ? `<circle class="svg-pulse-ring" cx="${x}" cy="${y}" r="14"></circle>` : ''}
          <circle class="svg-node-circle" cx="${x}" cy="${y}" r="13"></circle>
          <text class="svg-node-text" x="${x}" y="${y}">${labelText}</text>
          ${subLabel ? `<text class="svg-room-label svg-room-label-sm" x="${x}" y="${y + 23}">${escapeHtml(subLabel)}</text>` : ''}
        </g>
      `;
    };

    if (floorId === 'eg') {
      return `
        <svg class="semperbau-svg" viewBox="0 0 360 270" role="img" aria-label="Lageplan Erdgeschoss Semperbau am Zwinger">
          <!-- Zwingerhof-Andeutung oben -->
          <rect class="svg-courtyard" x="14" y="10" width="332" height="58" rx="10"/>
          <text class="svg-room-label" x="180" y="34">ZWINGERHOF · WEG ZUM DEUTSCHEN PAVILLON (STATION 4)</text>
          <text class="svg-room-label svg-room-label-sm" x="180" y="49">↑ Ausgang Richtung Deutscher Pavillon / Mengs’sche Abgüsse</text>

          <!-- Semperbau Hauptbaukörper Erdgeschoss -->
          <rect class="svg-room" x="14" y="82" width="332" height="174" rx="12"/>

          <!-- Raumaufteilung -->
          <rect class="svg-room-accent" x="24" y="94" width="110" height="72" rx="8"/>
          <text class="svg-room-label" x="79" y="112">Barockskulptur</text>
          <text class="svg-room-label svg-room-label-sm" x="79" y="124">Ostflügel</text>

          <rect class="svg-room-accent" x="142" y="94" width="194" height="72" rx="8"/>
          <text class="svg-room-label" x="239" y="112">Bronzekabinette (um 1700)</text>

          <rect class="svg-room-accent" x="24" y="176" width="136" height="68" rx="8"/>
          <text class="svg-room-label" x="92" y="193">Antikenhalle</text>

          <rect class="svg-room-accent" x="168" y="176" width="168" height="68" rx="8"/>
          <text class="svg-room-label" x="252" y="193">Antikensammlung &amp; Glastür</text>
          <text class="svg-room-label svg-room-label-sm" x="276" y="232">Sichtachse ↗ 1. OG</text>

          <!-- Gestrichelte Routenlinie 1 -> 2 -> 3 -> (Pavillon 4) -> 5 -> 6 -->
          <path class="svg-route-line" d="M 86 146 L 176 146 L 266 146 L 266 64"/>
          <path class="svg-route-line" d="M 218 64 L 218 214 L 100 214"/>

          <!-- Sichtachse-Markierung an Station 5 -->
          <line class="svg-sightline" x1="218" y1="214" x2="294" y2="214"/>

          <!-- Übergangs-Chip zum Deutschen Pavillon -->
          <g class="svg-node" data-switch-floor="pavillon" role="button" tabindex="0" aria-label="Zum Deutschen Pavillon (Station 4) wechseln">
            <rect x="206" y="54" width="76" height="20" rx="10" fill="#FBF4E7" stroke="#B0874B" stroke-width="1.2"/>
            <text class="svg-room-label" x="244" y="67" style="fill:#7A5622;">→ St. 4 Pavillon</text>
          </g>

          <!-- Stationen EG: 1, 2, 3, 5, 6 -->
          ${renderStationNode(1, 86, 146, 'Atalante')}
          ${renderStationNode(2, 176, 146, 'Daphne')}
          ${renderStationNode(3, 266, 146, 'Helena')}
          ${renderStationNode(5, 218, 214, 'Lucilla')}
          ${renderStationNode(6, 100, 214, 'Herkulanerinnen')}
        </svg>
      `;
    }

    if (floorId === 'pavillon') {
      return `
        <svg class="semperbau-svg" viewBox="0 0 360 270" role="img" aria-label="Lageplan Deutscher Pavillon am Zwinger">
          <!-- Zwinger-Umgebung -->
          <rect class="svg-courtyard" x="14" y="14" width="332" height="242" rx="12"/>
          <text class="svg-room-label" x="180" y="34">ZWINGER · DEUTSCHER PAVILLON</text>

          <!-- Pavillon-Grundriss -->
          <rect class="svg-room" x="54" y="52" width="252" height="148" rx="16"/>
          <rect class="svg-room-accent" x="78" y="72" width="204" height="108" rx="10"/>
          <text class="svg-room-label" x="180" y="92">Mengs’sche Abgusssammlung</text>
          <text class="svg-room-label svg-room-label-sm" x="180" y="106">Historische Gipsabgüsse nach antiken Originalen</text>

          <!-- Gestrichelte Zu- und Abgangsroute -->
          <path class="svg-route-line" d="M 110 232 L 110 144 L 180 144 L 250 144 L 250 232"/>

          <!-- Rückweg-Chips -->
          <g class="svg-node" data-switch-floor="eg" role="button" tabindex="0" aria-label="Zurück ins Erdgeschoss">
            <rect x="44" y="218" width="124" height="24" rx="12" fill="#FFFFFF" stroke="#D2C8B8" stroke-width="1.2"/>
            <text class="svg-room-label" x="106" y="233">← Von St. 3 (EG)</text>
          </g>
          <g class="svg-node" data-switch-floor="eg" role="button" tabindex="0" aria-label="Weiter zu Station 5 im Erdgeschoss">
            <rect x="192" y="218" width="124" height="24" rx="12" fill="#F9EAE6" stroke="#9C4835" stroke-width="1.2"/>
            <text class="svg-room-label" x="254" y="233" style="fill:#9C4835;">Weiter St. 5 (EG) →</text>
          </g>

          <!-- Station 4 -->
          ${renderStationNode(4, 180, 144, 'Laokoon-Gruppe')}
        </svg>
      `;
    }

    // 1. Obergeschoss (Gemäldegalerie Alte Meister: Gemälde zu Station 5)
    return `
      <svg class="semperbau-svg" viewBox="0 0 360 270" role="img" aria-label="Lageplan 1. Obergeschoss Gemäldegalerie Alte Meister">
        <rect class="svg-room" x="14" y="18" width="332" height="234" rx="12"/>
        <text class="svg-room-label" x="180" y="38">SEMPERBAU · 1. OBERGESCHOSS · GEMÄLDEGALERIE ALTE MEISTER</text>

        <!-- Säle -->
        <rect class="svg-room-accent" x="28" y="54" width="96" height="130" rx="8"/>
        <text class="svg-room-label" x="76" y="114">Treppenhaus</text>
        <text class="svg-room-label svg-room-label-sm" x="76" y="128">Aufgang vom EG</text>

        <rect class="svg-room-accent" x="136" y="54" width="196" height="130" rx="8"/>
        <text class="svg-room-label" x="234" y="76">Venezianische Malerei (16. Jh.)</text>
        <text class="svg-room-label svg-room-label-sm" x="234" y="90">Giorgione / Tizian · Gal.-Nr. 185</text>

        <!-- Dialog-Hinweis unten -->
        <rect x="28" y="198" width="304" height="40" rx="8" fill="#FBF4E7" stroke="#E2CEAA" stroke-width="1.1"/>
        <text class="svg-room-label" x="180" y="215" style="fill:#7A5622;">DIALOG ZU STATION 5 (LUCILLA IM ERDGESCHOSS)</text>
        <text class="svg-room-label svg-room-label-sm" x="180" y="229" style="fill:#8A6B37;">Gegenüberstellung: Antike Marmorstatue (EG) &amp; Schlummernde Venus (1. OG)</text>

        <!-- Gestrichelte Route Treppenhaus -> Gemälde Station 5 -->
        <path class="svg-route-line" d="M 76 144 L 234 144"/>

        <!-- Klickbarer Rücksprung ins EG -->
        <g class="svg-node" data-switch-floor="eg" role="button" tabindex="0" aria-label="Ins Erdgeschoss wechseln">
          <rect x="38" y="148" width="76" height="22" rx="11" fill="#FFFFFF" stroke="#D2C8B8" stroke-width="1.2"/>
          <text class="svg-room-label" x="76" y="162">↓ EG Lucilla</text>
        </g>

        <!-- Station 5 (Gemälde) -->
        ${renderStationNode(5, 234, 144, 'Schlummernde Venus')}
      </svg>
    `;
  }

  function getContextualTransition() {
    const transitions = appState.data.transitions || [];
    // Suche den passenden Übergang zur aktuellen (oder nächsten) Station
    const current = appState.currentStationId;
    const match = transitions.find((t) => t.to === current) || transitions[0];
    return match;
  }

  function renderMapWidget(container) {
    if (!container || !appState.data) return;

    const floors = appState.data.floors;
    const activeFloorObj = floors.find((f) => f.id === appState.activeFloor) || floors[0];
    const transition = getContextualTransition();
    const allTransitions = appState.data.transitions || [];

    container.innerHTML = `
      <div class="map-widget">
        <div class="floor-tabs" role="tablist" aria-label="Etage auswählen">
          ${floors.map((f) => `
            <button type="button"
              class="floor-tab ${f.id === activeFloorObj.id ? 'is-active' : ''}"
              role="tab"
              aria-selected="${f.id === activeFloorObj.id}"
              data-floor-tab="${f.id}">
              ${escapeHtml(f.shortLabel)}
            </button>
          `).join('')}
        </div>

        <p class="floor-subtitle">${escapeHtml(activeFloorObj.subtitle)}</p>

        <div class="svg-map-frame">
          ${renderSvgForFloor(activeFloorObj.id)}
        </div>

        <div class="map-legend" aria-label="Kartenlegende">
          <span class="map-legend-item"><span class="legend-dot current"></span>Aktuelle Station</span>
          <span class="map-legend-item"><span class="legend-dot done"></span>Erledigt (✓)</span>
          <span class="map-legend-item"><span class="legend-dot open"></span>Offen (antippen)</span>
        </div>

        ${transition ? `
          <div class="map-transition-box">
            <p class="map-transition-kicker">Orientierung im Raum · Station ${transition.to}</p>
            <p class="map-transition-text">${escapeHtml(transition.text)}</p>
            <button type="button" class="map-transitions-toggle" data-toggle-transitions>
              ${appState.showAllTransitions ? 'Alle Übergänge ausblenden ▲' : 'Alle 6 Raumübergänge anzeigen ▼'}
            </button>
            <div class="map-all-transitions" ${appState.showAllTransitions ? '' : 'hidden'}>
              ${allTransitions.map((t) => `
                <div class="transition-item">
                  <strong>${t.from === 0 ? 'Start → St. 1' : `St. ${t.from} → St. ${t.to}`}:</strong>
                  ${escapeHtml(t.text)}
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;

    // Event-Bindings für Etagen-Tabs, Stationen und Übergänge
    container.querySelectorAll('[data-floor-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.activeFloor = btn.dataset.floorTab;
        refreshAllMaps();
      });
    });

    container.querySelectorAll('[data-switch-floor]').forEach((el) => {
      el.addEventListener('click', () => {
        appState.activeFloor = el.dataset.switchFloor;
        refreshAllMaps();
      });
    });

    container.querySelectorAll('[data-map-station]').forEach((node) => {
      const go = () => {
        const targetId = Number(node.dataset.mapStation);
        closeModal('modal-map');
        openStation(targetId);
      };
      node.addEventListener('click', go);
      node.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          go();
        }
      });
    });

    const toggleBtn = container.querySelector('[data-toggle-transitions]');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        appState.showAllTransitions = !appState.showAllTransitions;
        refreshAllMaps();
      });
    }
  }

  function refreshAllMaps() {
    renderMapWidget($('home-map-mount'));
    if (!$('modal-map').hidden) {
      renderMapWidget($('modal-map-mount'));
    }
  }

  /* ==========================================================================
     HOME VIEW
     ========================================================================== */

  function renderHome() {
    const meta = appState.data.meta;
    $('home-title').textContent = meta.title;
    $('home-subtitle').textContent = meta.institutions;
    $('home-intro').textContent = meta.intro;

    const doneCount = appState.completedIds.length;
    $('home-progress-pill').textContent = `${doneCount} / ${appState.data.stations.length} erledigt`;

    const startLabel = doneCount > 0 && doneCount < appState.data.stations.length
      ? `Rundgang fortsetzen (Station ${appState.currentStationId})`
      : 'Rundgang starten';
    $('btn-start-label').textContent = startLabel;

    // 6-Stationen-Übersichtsliste
    const listEl = $('home-station-list');
    listEl.innerHTML = appState.data.stations.map((s) => {
      const isDone = appState.completedIds.includes(s.id);
      const isCurrent = appState.currentStationId === s.id;
      const cls = ['station-list-item'];
      if (isCurrent) cls.push('is-current');
      if (isDone) cls.push('is-done');
      return `
        <li>
          <button type="button" class="${cls.join(' ')}" data-open-station="${s.id}">
            <span class="station-num-badge">${isDone ? '✓' : s.id}</span>
            <span class="station-list-body">
              <span class="station-list-title">${escapeHtml(s.title)}</span>
              <span class="station-list-sub">${escapeHtml(s.artist)} · ${escapeHtml(s.date)}</span>
            </span>
            <svg class="icon station-list-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </li>
      `;
    }).join('');

    listEl.querySelectorAll('[data-open-station]').forEach((btn) => {
      btn.addEventListener('click', () => openStation(Number(btn.dataset.openStation)));
    });

    renderMapWidget($('home-map-mount'));
  }

  /* ==========================================================================
     STATION VIEW & SYNCHRONISIERTE BLICKFÜHRUNG (90 SEKUNDEN)
     ========================================================================== */

  function showView(viewName) {
    appState.view = viewName;
    $('view-home').hidden = viewName !== 'home';
    $('view-station').hidden = viewName !== 'station';
    $('view-complete').hidden = viewName !== 'complete';
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function openStation(stationId) {
    const station = getStation(stationId);
    if (!station) return;

    appState.currentStationId = station.id;
    appState.activeFloor = station.floorId || 'eg';
    appState.activePinNumber = null;
    appState.manualPinHoldUntil = 0;
    saveState();

    // Sub-Audio sicher pausieren
    if (subPlayer) subPlayer.pause();

    // Topbar aktualisieren
    const total = appState.data.stations.length;
    $('station-progress-text').textContent = `Station ${station.id} von ${total}`;
    const floorObj = appState.data.floors.find((f) => f.id === station.floorId);
    $('station-floor-tag').textContent = floorObj ? floorObj.label : '';

    const segsEl = $('station-progress-segments');
    segsEl.setAttribute('aria-valuenow', String(station.id));
    segsEl.innerHTML = appState.data.stations.map((s) => {
      const cls = ['progress-seg'];
      if (s.id === station.id) cls.push('is-current');
      else if (appState.completedIds.includes(s.id)) cls.push('is-done');
      return `<span class="${cls.join(' ')}"></span>`;
    }).join('');

    // Titel & Werkdaten
    $('station-kicker').textContent = `Station ${station.id} · ${station.themeTag}`;
    $('station-title').textContent = station.title;
    $('station-meta').textContent = `${station.artist} · ${station.date} · ${station.location}`;

    // Hauptbild + Fallback
    bindImageWithFallback(
      $('station-image'),
      $('station-image-fallback'),
      station.image,
      station.imageCaption,
      station.title,
      `${station.artist} (${station.date})`
    );

    // Pins auf dem Bild positionieren
    renderStationPins(station);

    // Timeline-Markierungen für Pin-Zeitfenster
    renderTimelinePinRanges(station);

    // Weiter-Buttons beschriften
    const isLast = station.id === total;
    $('btn-next-label').textContent = isLast ? 'Abschließen' : 'Weiter';
    $('btn-next-footer-label').textContent = isLast ? 'Rundgang abschließen' : `Weiter zu Station ${station.id + 1}`;
    $('btn-prev-station').disabled = station.id === 1;
    $('btn-prev-station').style.opacity = station.id === 1 ? '0.45' : '1';

    // Station-6-Exkurs (Diana von Versailles & Demeter)
    renderExkurs(station);

    // Haupt-Audio-Player laden
    syncVoiceButtonsUI(document);
    $('main-seek').max = String(station.basisAudio.durationSec || 90);
    $('main-seek').value = '0';
    $('main-time-current').textContent = '0:00';
    $('main-time-duration').textContent = formatTime(station.basisAudio.durationSec || 90);

    mainPlayer.load(
      station.basisAudio,
      station.basisAudio.durationSec || 90,
      appState.voice,
      appState.playbackRate
    );

    updatePinHighlightForTime(0, true);
    showView('station');
    if (location.hash !== `#station-${station.id}`) {
      history.replaceState(null, '', `#station-${station.id}`);
    }
  }

  function renderStationPins(station) {
    const pinsLayer = $('pins-layer');
    const pillsEl = $('pin-pills');

    pinsLayer.innerHTML = station.pins.map((pin) => `
      <button type="button"
        class="artwork-pin"
        data-pin-num="${pin.number}"
        style="left: ${pin.x}%; top: ${pin.y}%;"
        aria-label="Detail ${pin.number}: ${escapeHtml(pin.label)} (${formatTime(pin.startSec)} bis ${formatTime(pin.endSec)})">
        ${pin.number}
      </button>
    `).join('');

    pillsEl.innerHTML = station.pins.map((pin) => `
      <button type="button" class="pin-pill" data-pin-jump="${pin.number}">
        <span class="pin-pill-num">${pin.number}</span>
        <span>${escapeHtml(pin.label)}</span>
      </button>
    `).join('');

    const jumpToPin = (pinNum, evt) => {
      if (evt) evt.stopPropagation();
      const pin = station.pins.find((p) => p.number === pinNum);
      if (!pin) return;
      appState.manualPinHoldUntil = Date.now() + 1800;
      activatePinUI(pin);
      mainPlayer.seek(pin.startSec);
      if (!mainPlayer.isPlaying()) {
        mainPlayer.play();
      }
    };

    pinsLayer.querySelectorAll('[data-pin-num]').forEach((btn) => {
      btn.addEventListener('click', (e) => jumpToPin(Number(btn.dataset.pinNum), e));
    });
    pillsEl.querySelectorAll('[data-pin-jump]').forEach((btn) => {
      btn.addEventListener('click', (e) => jumpToPin(Number(btn.dataset.pinJump), e));
    });
  }

  function renderTimelinePinRanges(station) {
    const dur = station.basisAudio.durationSec || 90;
    const container = $('timeline-pin-ranges');
    container.innerHTML = station.pins.map((pin) => {
      const left = Math.max(0, Math.min(100, (pin.startSec / dur) * 100));
      const width = Math.max(2, Math.min(100 - left, ((pin.endSec - pin.startSec) / dur) * 100));
      return `<span class="timeline-pin-seg" style="left:${left}%; width:${width}%;" title="Pin ${pin.number}: ${escapeHtml(pin.label)}"></span>`;
    }).join('');
  }

  function activatePinUI(pin) {
    const pinNum = pin ? pin.number : null;
    if (appState.activePinNumber === pinNum && pinNum !== null) return;
    appState.activePinNumber = pinNum;

    document.querySelectorAll('#pins-layer .artwork-pin').forEach((el) => {
      el.classList.toggle('is-active', Number(el.dataset.pinNum) === pinNum);
    });
    document.querySelectorAll('#pin-pills .pin-pill').forEach((el) => {
      el.classList.toggle('is-active', Number(el.dataset.pinJump) === pinNum);
    });

    const bar = $('pin-caption-bar');
    if (pin) {
      $('pin-caption-badge').textContent = String(pin.number);
      $('pin-caption-title').textContent = pin.label;
      $('pin-caption-desc').textContent = pin.shortCaption;
      bar.hidden = false;
    } else {
      bar.hidden = true;
    }
  }

  function updatePinHighlightForTime(currentSec, force) {
    const station = getStation(appState.currentStationId);
    if (!station) return;
    if (!force && Date.now() < appState.manualPinHoldUntil) return;

    // Synchronisierte Blickführung während der ersten 90 Sekunden
    const activePin = currentSec <= 90
      ? station.pins.find((p) => currentSec >= p.startSec && currentSec <= p.endSec) || null
      : null;

    activatePinUI(activePin);
  }

  function renderExkurs(station) {
    const exkursEl = $('station-exkurs');
    if (!station.exkurs) {
      exkursEl.hidden = true;
      exkursEl.innerHTML = '';
      return;
    }

    const ex = station.exkurs;
    exkursEl.hidden = false;
    exkursEl.innerHTML = `
      <p class="eyebrow">${escapeHtml(ex.kicker)}</p>
      <h2 class="section-title" id="exkurs-title">${escapeHtml(ex.title)}</h2>
      <p class="exkurs-intro">${escapeHtml(ex.intro)}</p>
      <div class="exkurs-cards">
        ${ex.items.map((item, idx) => `
          <article class="exkurs-item">
            <div class="exkurs-img-wrap" data-zoom-exkurs="${idx}">
              <img id="exkurs-img-${idx}" src="" alt="">
              <div class="artwork-fallback" id="exkurs-fb-${idx}" hidden></div>
            </div>
            <div class="exkurs-item-body">
              <h3 class="exkurs-item-title">${escapeHtml(item.title)}</h3>
              <p class="exkurs-item-sub">${escapeHtml(item.subtitle)}</p>
              <p class="exkurs-item-text">${escapeHtml(item.text)}</p>
            </div>
          </article>
        `).join('')}
      </div>
      <p class="exkurs-conclusion">${escapeHtml(ex.conclusion)}</p>
    `;

    ex.items.forEach((item, idx) => {
      bindImageWithFallback(
        $(`exkurs-img-${idx}`),
        $(`exkurs-fb-${idx}`),
        item.image,
        item.imageCaption,
        item.title,
        item.subtitle
      );
      const wrap = exkursEl.querySelector(`[data-zoom-exkurs="${idx}"]`);
      if (wrap) {
        wrap.addEventListener('click', () => {
          openZoomModal(item.image, item.imageCaption, item.title, item.subtitle);
        });
      }
    });
  }

  /* ==========================================================================
     SPRECHER-UMSCHALTER (ORIGINAL VS. KI-STIMME)
     ========================================================================== */

  function syncVoiceButtonsUI(scope) {
    (scope || document).querySelectorAll('[data-voice]').forEach((btn) => {
      const active = btn.dataset.voice === appState.voice;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    });
  }

  function handleVoiceChange(newVoice) {
    if (newVoice !== 'original' && newVoice !== 'ki') return;
    appState.voice = newVoice;
    saveState();
    syncVoiceButtonsUI(document);
    if (mainPlayer) mainPlayer.switchVoice(newVoice);
    if (subPlayer && !$('modal-deepdive').hidden) {
      subPlayer.switchVoice(newVoice);
    }
  }

  /* ==========================================================================
     VIER VERTIEFUNGS-ANSICHTEN (DEEP-DIVE MODAL)
     ========================================================================== */

  function buildSubPlayerHtml(label) {
    return `
      <div class="sub-player-card" id="sub-player-card">
        <div class="sub-player-top">
          <span class="sub-player-label">${escapeHtml(label)}</span>
          <span class="player-demo-badge" id="sub-demo-badge" hidden>Demo-Takt</span>
        </div>

        <div class="voice-switch-wrap" style="margin-bottom: 0;">
          <span class="voice-switch-label">Sprecher:</span>
          <div class="segmented-control" role="radiogroup" aria-label="Sprecher für Vertiefung">
            <button type="button" class="seg-btn ${appState.voice === 'original' ? 'is-active' : ''}" data-voice="original" role="radio" aria-checked="${appState.voice === 'original'}">
              Original (Paul &amp; Billy)
            </button>
            <button type="button" class="seg-btn ${appState.voice === 'ki' ? 'is-active' : ''}" data-voice="ki" role="radio" aria-checked="${appState.voice === 'ki'}">
              KI-Stimme
            </button>
          </div>
        </div>

        <div class="sub-player-controls">
          <button type="button" class="sub-play-btn" id="sub-play-btn" aria-label="Vertiefungs-Audio abspielen">
            <svg class="icon icon-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5z" fill="currentColor"/></svg>
            <svg class="icon icon-pause" viewBox="0 0 24 24" aria-hidden="true" hidden><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>
          </button>
          <div class="sub-seek-wrap">
            <div class="timeline-track-shell">
              <div class="timeline-pin-ranges"></div>
              <input type="range" id="sub-seek" class="timeline-slider" min="0" max="40" step="0.2" value="0" aria-label="Abspielposition Vertiefung">
            </div>
            <div class="time-row">
              <span id="sub-time-current">0:00</span>
              <span id="sub-time-duration">0:40</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function openDeepDive(kind) {
    const station = getStation(appState.currentStationId);
    if (!station || !station.deepDives || !station.deepDives[kind]) return;

    // Haupt-Audio pausieren, damit nichts übereinander läuft
    if (mainPlayer && mainPlayer.isPlaying()) {
      mainPlayer.pause();
    }

    const dd = station.deepDives[kind];
    $('modal-dd-eyebrow').textContent = `Station ${station.id} · ${station.title}`;
    $('modal-dd-title').textContent = dd.title;

    const body = $('modal-dd-body');
    let html = '';

    if (kind === 'reference') {
      html = `
        <div class="earcatcher-box">
          <p class="earcatcher-label">Earcatcher · Kernsatz</p>
          <p class="earcatcher-quote">${escapeHtml(dd.earcatcher)}</p>
        </div>

        ${buildSubPlayerHtml('Vertiefungs-Audio · Antike Quelle')}

        <div class="bilingual-controls">
          <p class="bilingual-source">${escapeHtml(dd.sourceTitle)}</p>
          <div class="layout-toggle" role="group" aria-label="Textdarstellung">
            <button type="button" data-bilingual-mode="stack" class="${!appState.bilingualSideBySide ? 'is-active' : ''}">Untereinander</button>
            <button type="button" data-bilingual-mode="side" class="${appState.bilingualSideBySide ? 'is-active' : ''}">Nebeneinander</button>
          </div>
        </div>

        <div class="bilingual-list ${appState.bilingualSideBySide ? 'is-side-by-side' : ''}" id="bilingual-list">
          ${dd.passages.map((p) => `
            <div class="bilingual-passage">
              <div>
                <span class="lang-tag">Latein (Original)</span>
                <p class="latin-text">${escapeHtml(p.latin)}</p>
              </div>
              <div>
                <span class="lang-tag">Deutsch (Übersetzung)</span>
                <p class="german-text">${escapeHtml(p.german)}</p>
              </div>
            </div>
          `).join('')}
        </div>

        <p class="dd-prose">${escapeHtml(dd.commentary)}</p>
      `;
    } else if (kind === 'comparison') {
      html = `
        <p class="bilingual-source" style="margin:0;">${escapeHtml(dd.compareTitle)}</p>

        <div class="compare-mode-tabs" role="tablist" aria-label="Vergleichsansicht wählen">
          <button type="button" class="compare-mode-btn is-active" data-cmp-mode="slider" role="tab" aria-selected="true">Schieberegler</button>
          <button type="button" class="compare-mode-btn" data-cmp-mode="tabs" role="tab" aria-selected="false">Tab-Umschalter</button>
        </div>

        <!-- Modus 1: Interaktiver Schieberegler -->
        <div id="cmp-slider-panel">
          <div class="compare-slider-box">
            <div class="compare-layer">
              <img id="cmp-img-b" src="" alt="">
              <div class="artwork-fallback" id="cmp-fb-b" hidden></div>
            </div>
            <div class="compare-layer compare-layer-top" id="cmp-layer-top">
              <img id="cmp-img-a" src="" alt="">
              <div class="artwork-fallback" id="cmp-fb-a" hidden></div>
            </div>
            <span class="compare-badge compare-badge-left">${escapeHtml(dd.primaryLabel)}</span>
            <span class="compare-badge compare-badge-right">${escapeHtml(dd.secondaryLabel)}</span>
            <div class="compare-divider" id="cmp-divider">
              <span class="compare-handle" aria-hidden="true">⇄</span>
            </div>
            <input type="range" class="compare-range-input" id="cmp-range" min="0" max="100" value="50" aria-label="Bildvergleich verschieben">
          </div>
          <p class="compare-caption" style="margin-top:6px;">Schieben Sie den Regler nach links oder rechts, um beide Werke direkt zu überblenden.</p>
        </div>

        <!-- Modus 2: Tab-Umschalter zwischen Werk A und Werk B -->
        <div id="cmp-tabs-panel" class="compare-tab-view" hidden>
          <div class="compare-work-switcher">
            <button type="button" class="compare-work-btn is-active" data-cmp-work="a">${escapeHtml(dd.primaryLabel)}</button>
            <button type="button" class="compare-work-btn" data-cmp-work="b">${escapeHtml(dd.secondaryLabel)}</button>
          </div>
          <div class="compare-single-frame" id="cmp-single-frame">
            <img id="cmp-single-img" src="" alt="">
            <div class="artwork-fallback" id="cmp-single-fb" hidden></div>
          </div>
          <p class="compare-caption" id="cmp-single-caption"></p>
        </div>

        ${buildSubPlayerHtml('Vertiefungs-Audio · Bildvergleich')}

        <p class="dd-prose">${escapeHtml(dd.text)}</p>
      `;
    } else if (kind === 'artist') {
      html = `
        ${buildSubPlayerHtml('Vertiefungs-Audio · Künstler & Entstehung')}

        <div class="facts-grid">
          ${dd.facts.map((f) => `
            <div class="fact-row">
              <span class="fact-label">${escapeHtml(f.label)}</span>
              <span class="fact-value">${escapeHtml(f.value)}</span>
            </div>
          `).join('')}
        </div>

        <p class="dd-prose">${escapeHtml(dd.text)}</p>
      `;
    } else if (kind === 'arthistory') {
      html = `
        ${buildSubPlayerHtml('Vertiefungs-Audio · Kunstgeschichte')}

        <p class="dd-prose">${escapeHtml(dd.text)}</p>

        ${Array.isArray(dd.highlights) ? `
          <ul class="highlights-list">
            ${dd.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
          </ul>
        ` : ''}
      `;
    }

    body.innerHTML = html;

    // Interaktionen im Deep-Dive verbinden
    body.querySelectorAll('[data-voice]').forEach((btn) => {
      btn.addEventListener('click', () => handleVoiceChange(btn.dataset.voice));
    });

    if (kind === 'reference') {
      body.querySelectorAll('[data-bilingual-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          appState.bilingualSideBySide = btn.dataset.bilingualMode === 'side';
          $('bilingual-list').classList.toggle('is-side-by-side', appState.bilingualSideBySide);
          body.querySelectorAll('[data-bilingual-mode]').forEach((b) => {
            b.classList.toggle('is-active', (b.dataset.bilingualMode === 'side') === appState.bilingualSideBySide);
          });
        });
      });
    }

    if (kind === 'comparison') {
      bindComparisonModule(station, dd);
    }

    // Sub-Audio-Player binden
    bindSubAudioPlayer(dd.audio);

    openModal('modal-deepdive');
  }

  function bindComparisonModule(station, dd) {
    bindImageWithFallback($('cmp-img-a'), $('cmp-fb-a'), station.image, station.imageCaption, dd.primaryLabel, station.artist);
    bindImageWithFallback($('cmp-img-b'), $('cmp-fb-b'), dd.secondaryImage, dd.secondaryCaption, dd.secondaryLabel, 'Vergleichswerk');

    const range = $('cmp-range');
    const topLayer = $('cmp-layer-top');
    const divider = $('cmp-divider');
    const updateSplit = (val) => {
      const pct = Math.max(0, Math.min(100, Number(val)));
      topLayer.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
      divider.style.left = `${pct}%`;
    };
    range.addEventListener('input', () => updateSplit(range.value));
    updateSplit(50);

    // Tab-Umschalter Werk A / Werk B
    let activeSingle = 'a';
    const renderSingle = () => {
      const isA = activeSingle === 'a';
      const src = isA ? station.image : dd.secondaryImage;
      const cap = isA ? station.imageCaption : dd.secondaryCaption;
      const title = isA ? dd.primaryLabel : dd.secondaryLabel;
      bindImageWithFallback($('cmp-single-img'), $('cmp-single-fb'), src, cap, title, isA ? station.artist : 'Vergleichswerk');
      $('cmp-single-caption').textContent = cap;
      $('cmp-single-frame').onclick = () => openZoomModal(src, cap, title, '');
    };
    renderSingle();

    document.querySelectorAll('[data-cmp-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.cmpMode;
        document.querySelectorAll('[data-cmp-mode]').forEach((b) => {
          const active = b.dataset.cmpMode === mode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
        });
        $('cmp-slider-panel').hidden = mode !== 'slider';
        $('cmp-tabs-panel').hidden = mode !== 'tabs';
      });
    });

    document.querySelectorAll('[data-cmp-work]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSingle = btn.dataset.cmpWork;
        document.querySelectorAll('[data-cmp-work]').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.cmpWork === activeSingle);
        });
        renderSingle();
      });
    });
  }

  function bindSubAudioPlayer(audioCfg) {
    const playBtn = $('sub-play-btn');
    const seekEl = $('sub-seek');
    const curEl = $('sub-time-current');
    const durEl = $('sub-time-duration');
    const demoBadge = $('sub-demo-badge');

    if (!playBtn || !seekEl || !audioCfg) return;

    const dur = audioCfg.durationSec || 40;
    seekEl.max = String(dur);
    seekEl.value = '0';
    curEl.textContent = '0:00';
    durEl.textContent = formatTime(dur);

    subPlayer.setCallbacks({
      onTimeUpdate: (cur, total, demoMode) => {
        if ($('modal-deepdive').hidden) return;
        seekEl.max = String(total);
        seekEl.value = String(cur);
        curEl.textContent = formatTime(cur);
        durEl.textContent = formatTime(total);
        demoBadge.hidden = !demoMode;
      },
      onStateChange: (playing, demoMode) => {
        if ($('modal-deepdive').hidden) return;
        const iconPlay = playBtn.querySelector('.icon-play');
        const iconPause = playBtn.querySelector('.icon-pause');
        if (iconPlay) iconPlay.hidden = playing;
        if (iconPause) iconPause.hidden = !playing;
        playBtn.setAttribute('aria-label', playing ? 'Pausieren' : 'Abspielen');
        demoBadge.hidden = !demoMode;
      }
    });

    subPlayer.load(audioCfg, dur, appState.voice, appState.playbackRate);

    playBtn.addEventListener('click', () => subPlayer.togglePlay());
    seekEl.addEventListener('input', () => subPlayer.seek(Number(seekEl.value)));
  }

  /* ==========================================================================
     FULLSCREEN IMAGE ZOOM (PINCH, PAN, DOUBLE-TAP & BUTTONS)
     ========================================================================== */

  const zoomState = {
    scale: 1,
    x: 0,
    y: 0,
    pointers: new Map(),
    startDist: 0,
    startScale: 1,
    lastPanX: 0,
    lastPanY: 0,
    lastTap: 0
  };

  function applyZoomTransform() {
    const canvas = $('zoom-canvas');
    canvas.style.transform = `translate3d(${zoomState.x}px, ${zoomState.y}px, 0) scale(${zoomState.scale})`;
    $('btn-zoom-reset').textContent = `${Math.round(zoomState.scale * 100)}%`;
  }

  function resetZoom() {
    zoomState.scale = 1;
    zoomState.x = 0;
    zoomState.y = 0;
    applyZoomTransform();
  }

  function openZoomModal(src, caption, title, subtitle) {
    resetZoom();
    $('zoom-caption').textContent = caption || title || '';
    bindImageWithFallback($('zoom-image'), $('zoom-fallback'), src, caption, title, subtitle);
    $('modal-zoom').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function initZoomGestures() {
    const vp = $('zoom-viewport');

    $('btn-zoom-in').addEventListener('click', () => {
      zoomState.scale = Math.min(4, +(zoomState.scale + 0.5).toFixed(2));
      applyZoomTransform();
    });

    $('btn-zoom-out').addEventListener('click', () => {
      zoomState.scale = Math.max(1, +(zoomState.scale - 0.5).toFixed(2));
      if (zoomState.scale === 1) {
        zoomState.x = 0;
        zoomState.y = 0;
      }
      applyZoomTransform();
    });

    $('btn-zoom-reset').addEventListener('click', resetZoom);

    vp.addEventListener('pointerdown', (e) => {
      vp.setPointerCapture(e.pointerId);
      zoomState.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (zoomState.pointers.size === 1) {
        const now = Date.now();
        if (now - zoomState.lastTap < 300) {
          if (zoomState.scale > 1.1) {
            resetZoom();
          } else {
            zoomState.scale = 2.2;
            applyZoomTransform();
          }
        }
        zoomState.lastTap = now;
        zoomState.lastPanX = e.clientX;
        zoomState.lastPanY = e.clientY;
      } else if (zoomState.pointers.size === 2) {
        const pts = Array.from(zoomState.pointers.values());
        zoomState.startDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        zoomState.startScale = zoomState.scale;
      }
    });

    vp.addEventListener('pointermove', (e) => {
      if (!zoomState.pointers.has(e.pointerId)) return;
      zoomState.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (zoomState.pointers.size === 2 && zoomState.startDist > 0) {
        const pts = Array.from(zoomState.pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        zoomState.scale = Math.min(4, Math.max(1, zoomState.startScale * (dist / zoomState.startDist)));
        if (zoomState.scale === 1) {
          zoomState.x = 0;
          zoomState.y = 0;
        }
        applyZoomTransform();
      } else if (zoomState.pointers.size === 1 && zoomState.scale > 1) {
        zoomState.x += e.clientX - zoomState.lastPanX;
        zoomState.y += e.clientY - zoomState.lastPanY;
        zoomState.lastPanX = e.clientX;
        zoomState.lastPanY = e.clientY;
        applyZoomTransform();
      }
    });

    const releasePointer = (e) => {
      zoomState.pointers.delete(e.pointerId);
      if (zoomState.pointers.size === 1) {
        const remaining = Array.from(zoomState.pointers.values())[0];
        zoomState.lastPanX = remaining.x;
        zoomState.lastPanY = remaining.y;
      }
    };

    vp.addEventListener('pointerup', releasePointer);
    vp.addEventListener('pointercancel', releasePointer);
  }

  /* ==========================================================================
     MODALS
     ========================================================================== */

  function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = true;
    if (id === 'modal-deepdive' && subPlayer) {
      subPlayer.pause();
    }
    if ($('modal-map').hidden && $('modal-deepdive').hidden && $('modal-zoom').hidden) {
      document.body.style.overflow = '';
    }
  }

  /* ==========================================================================
     SERVICE WORKER & OFFLINE-DOWNLOAD-STEUERUNG
     ========================================================================== */

  function setOfflineUi(text, pct, done) {
    const box = $('offline-status');
    box.hidden = false;
    $('offline-status-text').textContent = text;
    $('offline-status-pct').textContent = typeof pct === 'number' ? `${pct}%` : '';
    $('offline-progress-fill').style.width = `${typeof pct === 'number' ? pct : 0}%`;
    if (done) {
      $('btn-offline-label').textContent = 'Offline-Inhalte aktualisieren';
    }
  }

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.register('./sw.js');
      appState.swRegistration = reg;

      navigator.serviceWorker.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg) return;
        if (msg.type === 'OFFLINE_PROGRESS') {
          const pct = msg.total > 0 ? Math.round((msg.processed / msg.total) * 100) : 0;
          setOfflineUi(`Lade Inhalte lokal (${msg.processed}/${msg.total})…`, pct, false);
        } else if (msg.type === 'OFFLINE_DONE') {
          const note = msg.missing > 0
            ? `App-Dateien offline bereit (${msg.cached} gespeichert; ${msg.missing} Medien-Platzhalter noch offen).`
            : `Alle ${msg.cached} Dateien vollständig offline gespeichert!`;
          setOfflineUi(note, 100, true);
        }
      });
    } catch (_) {
      // z. B. bei file://-Aufruf ohne lokalen Webserver
    }
  }

  async function triggerOfflineCacheDownload() {
    setOfflineUi('Speichere App, Bilder und Audios lokal…', 8, false);

    // 1. Über aktiven Service Worker anstoßen
    if ('serviceWorker' in navigator) {
      const controller = navigator.serviceWorker.controller
        || (appState.swRegistration && (appState.swRegistration.active || appState.swRegistration.waiting));
      if (controller) {
        controller.postMessage({ type: 'CACHE_ALL_ASSETS' });
        return;
      }
    }

    // 2. Direkter Cache-API-Fallback (falls SW noch nicht aktiv oder file://)
    if ('caches' in window && location.protocol.startsWith('http')) {
      try {
        const cache = await caches.open('skd-audioguide-v1');
        const urls = ['./', './index.html', './style.css', './app.js', './stations.json', './manifest.json'];
        appState.data.stations.forEach((s) => {
          if (s.image) urls.push('./' + s.image);
          if (s.basisAudio.original) urls.push('./' + s.basisAudio.original);
          if (s.basisAudio.ki) urls.push('./' + s.basisAudio.ki);
        });
        let cached = 0;
        let missing = 0;
        for (let i = 0; i < urls.length; i += 1) {
          try {
            const res = await fetch(urls[i]);
            if (res.ok) {
              await cache.put(urls[i], res.clone());
              cached += 1;
            } else {
              missing += 1;
            }
          } catch (_) {
            missing += 1;
          }
          setOfflineUi(`Speichere Dateien (${i + 1}/${urls.length})…`, Math.round(((i + 1) / urls.length) * 100), false);
        }
        const msg = missing > 0
          ? `Offline bereit (${cached} gespeichert; ${missing} Medien noch nicht hinterlegt).`
          : `Alle ${cached} Dateien lokal gespeichert!`;
        setOfflineUi(msg, 100, true);
        return;
      } catch (_) {}
    }

    setOfflineUi('Hinweis: Für vollständiges PWA-Offline-Caching bitte über HTTPS oder localhost öffnen.', 100, false);
  }

  /* ==========================================================================
     INITIALISIERUNG & EVENT-BINDINGS
     ========================================================================== */

  function bindMainEvents() {
    // Haupt-Audio-Controller erstellen
    mainPlayer = new DualVoiceAudioController($('audio-main'), {
      onTimeUpdate: (cur, total, demoMode) => {
        $('main-seek').max = String(total);
        $('main-seek').value = String(cur);
        $('main-time-current').textContent = formatTime(cur);
        $('main-time-duration').textContent = formatTime(total);
        $('main-demo-badge').hidden = !demoMode;
        updatePinHighlightForTime(cur, false);
      },
      onStateChange: (playing, demoMode, rate) => {
        const btn = $('btn-play-pause');
        btn.querySelector('.icon-play').hidden = playing;
        btn.querySelector('.icon-pause').hidden = !playing;
        btn.setAttribute('aria-label', playing ? 'Pausieren' : 'Abspielen');
        $('main-demo-badge').hidden = !demoMode;
        $('speed-label').textContent = rate === 1.25 ? '1.25x' : '1.0x';
        $('btn-speed').classList.toggle('is-fast', rate === 1.25);
      },
      onEnded: () => {
        markCompleted(appState.currentStationId);
      }
    });

    // Sub-Audio-Controller einmalig erstellen (Callbacks werden pro Vertiefung gesetzt)
    subPlayer = new DualVoiceAudioController($('audio-sub'), {});

    // Start-Screen Buttons
    $('btn-start-tour').addEventListener('click', () => {
      openStation(appState.currentStationId || 1);
    });

    $('btn-offline-cache').addEventListener('click', triggerOfflineCacheDownload);

    $('btn-reset-progress').addEventListener('click', () => {
      appState.completedIds = [];
      appState.currentStationId = 1;
      appState.activeFloor = 'eg';
      saveState();
      renderHome();
    });

    // Station Topbar
    $('btn-back-home').addEventListener('click', () => {
      mainPlayer.pause();
      renderHome();
      showView('home');
      history.replaceState(null, '', '#home');
    });

    $('btn-open-map').addEventListener('click', () => {
      const station = getStation(appState.currentStationId);
      if (station) appState.activeFloor = station.floorId || 'eg';
      renderMapWidget($('modal-map-mount'));
      openModal('modal-map');
    });

    // Artwork Zoom Trigger (Tippen auf Bild oder Zoom-Button)
    const openMainZoom = () => {
      const station = getStation(appState.currentStationId);
      if (!station) return;
      openZoomModal(station.image, station.imageCaption, station.title, `${station.artist} (${station.date})`);
    };
    $('btn-zoom-main').addEventListener('click', (e) => {
      e.stopPropagation();
      openMainZoom();
    });
    $('artwork-stage').addEventListener('click', (e) => {
      if (e.target.closest('.artwork-pin') || e.target.closest('.zoom-fab') || e.target.closest('.pin-caption-bar')) return;
      openMainZoom();
    });

    // Sprecher-Umschalter im Hauptplayer
    document.querySelectorAll('#player-dock [data-voice]').forEach((btn) => {
      btn.addEventListener('click', () => handleVoiceChange(btn.dataset.voice));
    });

    // Hauptplayer Controls
    $('btn-play-pause').addEventListener('click', () => mainPlayer.togglePlay());
    $('btn-rewind').addEventListener('click', () => mainPlayer.rewind(10));
    $('main-seek').addEventListener('input', (e) => {
      const val = Number(e.target.value);
      mainPlayer.seek(val);
      updatePinHighlightForTime(val, true);
    });
    $('btn-speed').addEventListener('click', () => {
      appState.playbackRate = appState.playbackRate === 1.0 ? 1.25 : 1.0;
      saveState();
      mainPlayer.setRate(appState.playbackRate);
      if (subPlayer) subPlayer.setRate(appState.playbackRate);
    });

    // Stationswechsel
    const goNext = () => {
      mainPlayer.pause();
      markCompleted(appState.currentStationId);
      if (appState.currentStationId < appState.data.stations.length) {
        openStation(appState.currentStationId + 1);
      } else {
        showView('complete');
        history.replaceState(null, '', '#complete');
      }
    };

    $('btn-next-station').addEventListener('click', goNext);
    $('btn-next-station-footer').addEventListener('click', goNext);

    $('btn-prev-station').addEventListener('click', () => {
      if (appState.currentStationId > 1) {
        mainPlayer.pause();
        openStation(appState.currentStationId - 1);
      }
    });

    // 4 Vertiefungs-Buttons
    document.querySelectorAll('[data-deepdive]').forEach((btn) => {
      btn.addEventListener('click', () => openDeepDive(btn.dataset.deepdive));
    });

    // Abschluss-Screen
    $('btn-complete-home').addEventListener('click', () => {
      renderHome();
      showView('home');
      history.replaceState(null, '', '#home');
    });

    $('btn-complete-restart').addEventListener('click', () => {
      openStation(1);
    });

    // Modals schließen (Button, Backdrop-Klick & Escape)
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    ['modal-map', 'modal-deepdive'].forEach((id) => {
      $(id).addEventListener('click', (e) => {
        if (e.target === $(id)) closeModal(id);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('modal-zoom').hidden) closeModal('modal-zoom');
        else if (!$('modal-deepdive').hidden) closeModal('modal-deepdive');
        else if (!$('modal-map').hidden) closeModal('modal-map');
      }
    });

    initZoomGestures();
  }

  async function init() {
    loadSavedState();
    bindMainEvents();
    registerServiceWorker();

    try {
      const response = await fetch('./stations.json');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      appState.data = await response.json();
    } catch (err) {
      $('home-intro').textContent = 'Die Stationsdaten (stations.json) konnten nicht geladen werden. Bitte öffnen Sie die App über einen lokalen Webserver oder HTTPS.';
      console.error('Fehler beim Laden von stations.json:', err);
      return;
    }

    renderHome();

    // Direktlink per Hash unterstützen (z. B. #station-2)
    const hashMatch = /^#station-(\d)$/.exec(location.hash);
    if (hashMatch) {
      openStation(Number(hashMatch[1]));
    } else {
      showView('home');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
