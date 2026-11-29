import type { GameState } from './dev-harness.ts';

export type TimePhase = 'morning' | 'sunset' | 'night' | 'dawn';
export type InteractMode = 'resonate' | 'vista' | 'return';
export type FlyMoteTarget = 'orb' | 'map' | 'stamina';

export interface ActionControlInput {
  readonly playing: boolean;
  readonly mode: string;
  readonly stalled: boolean;
  readonly airHeight: number;
  readonly velY: number;
  readonly exhausted: boolean;
  readonly climbing: boolean;
  readonly gliding: boolean;
  readonly inUpdraft: boolean;
  readonly glideTipShown: boolean;
  readonly updraftTipShown: boolean;
}

export interface ActionControlState {
  readonly showJump: boolean;
  readonly showGlide: boolean;
  readonly showLeap: boolean;
  readonly glideReady: boolean;
  readonly showSprint: boolean;
  readonly showDive: boolean;
  readonly fallingHigh: boolean;
  readonly showGlideCue: boolean;
  readonly showUpdraftCue: boolean;
}

export interface TrialHudSnapshot {
  readonly id: number;
  readonly ringsCount: number;
  readonly next: number;
  readonly timer: number;
  readonly window: number;
}

export interface TrialUrgencyStep {
  readonly urgent: boolean;
  readonly emitTick: boolean;
  readonly fast: boolean;
  readonly nextAcc: number;
}

export interface StaminaHudSnapshot {
  readonly stamina: number;
  readonly staminaMax: number;
  readonly exhausted: boolean;
  readonly climbing: boolean;
  readonly gliding: boolean;
  readonly sprinting: boolean;
}

export interface FlyMoteOptions {
  readonly count?: number;
  readonly star?: boolean;
  readonly dur?: number;
  readonly onArrive?: () => void;
}

/** Number of lit segments (0–5) in the 5-segment orb stamina-upgrade ring. */
export function computeOrbRingLitCount(orbCount: number, justUpgraded = false): number {
  return justUpgraded ? 5 : (orbCount % 5);
}

/** Radius in pixels for the circular stamina wheel, scaling smoothly with upgraded max stamina. */
export function computeStaminaRadius(staminaMax: number): number {
  return 15 + Math.min(14, (staminaMax - 100) * 0.07);
}

/** Computes contextual touch-button icon morphing and first-time floating action silhouette cues. */
export function computeActionControlState(input: ActionControlInput): ActionControlState {
  const canOpenGlide =
    input.mode === 'air' && !input.stalled && input.airHeight > 2.0 && !input.exhausted && input.playing;
  const isClimb = input.climbing && input.playing;
  const isGlide = input.gliding && input.playing;
  const fallingHigh = input.mode === 'air' && input.airHeight > 6 && input.velY < -3 && input.playing;
  const showGlideCue = fallingHigh && !input.glideTipShown;
  const showUpdraftCue =
    !showGlideCue && input.inUpdraft && !input.gliding && !input.updraftTipShown && input.playing;

  return {
    showJump: !(canOpenGlide || isClimb),
    showGlide: canOpenGlide,
    showLeap: isClimb,
    glideReady: canOpenGlide && input.airHeight > 5.0 && input.velY < -2,
    showSprint: !isGlide,
    showDive: isGlide,
    fallingHigh,
    showGlideCue,
    showUpdraftCue,
  };
}

/** Steps the urgent wind-trial countdown audio tick cadence (`< 2.2s` urgent, `< 1.1s` fast). */
export function stepTrialUrgency(
  show: boolean,
  timer: number,
  acc: number,
  dt: number,
): TrialUrgencyStep {
  const urgent = timer < 2.2 && timer > 0;
  if (!show || !urgent) {
    return { urgent, emitTick: false, fast: false, nextAcc: 0 };
  }
  const fast = timer < 1.1;
  const interval = fast ? 0.34 : 0.52;
  const next = acc + dt;
  if (next >= interval) {
    return { urgent, emitTick: true, fast, nextAcc: 0 };
  }
  return { urgent, emitTick: false, fast, nextAcc: next };
}

function getEl<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function pingEl(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/**
 * Wordless in-game HUD and Screen-FX adapter.
 * Owns HUD DOM lookups, 5-segment orb ring, stamina wheel, trial timer bar,
 * contextual touch-button morphing, floating action cues, screen-space FX
 * (ripples, fly motes, letterbox, speedlines, POI focus, moment frame),
 * and top-right audio/time/quality icon synchronization.
 */
export class WordlessHud {
  readonly btnJump: HTMLElement;
  readonly btnSprint: HTMLElement;
  readonly btnInteract: HTMLElement;
  readonly btnMap: HTMLElement;
  readonly btnQuality: HTMLElement;
  readonly btnTime: HTMLElement;
  readonly btnAudio: HTMLElement;
  readonly compassStrip: HTMLElement;

  private readonly isPlaying: () => boolean;
  private readonly hud: HTMLElement;
  private readonly hudLeft: HTMLElement;
  private readonly iconResonate: HTMLElement;
  private readonly iconVista: HTMLElement;
  private readonly iconReturn: HTMLElement;
  private readonly iconJump: HTMLElement;
  private readonly iconGlide: HTMLElement;
  private readonly iconLeap: HTMLElement;
  private readonly iconSprint: HTMLElement;
  private readonly iconDive: HTMLElement;
  private readonly iconQualityStd: HTMLElement;
  private readonly iconQualityUltra: HTMLElement;
  private readonly timeIcons: Record<TimePhase, HTMLElement>;
  private readonly iconAudioOn: HTMLElement;
  private readonly iconAudioOff: HTMLElement;
  private readonly towerPill: HTMLElement;
  private readonly towerNum: HTMLElement;
  private readonly orbNum: HTMLElement;
  private readonly orbTotal: HTMLElement;
  private readonly orbPill: HTMLElement;
  private readonly orbSegEls: SVGPathElement[] = [];
  private readonly onboardHint: HTMLElement;
  private readonly staminaEl: HTMLElement;
  private readonly staminaFg: SVGCircleElement;
  private readonly staminaBg: SVGCircleElement;
  private readonly speedlines: HTMLElement;
  private readonly exhaustVignette: HTMLElement;
  private readonly poiFocusEl: HTMLElement;
  private readonly letterboxEl: HTMLElement;
  private readonly momentFrameEl: HTMLElement;
  private readonly trialEl: HTMLElement;
  private readonly trialDotsEl: HTMLElement;
  private readonly trialCount: HTMLElement;
  private readonly trialBar: HTMLElement;
  private readonly fxLayer: HTMLElement;
  private readonly actionCueEl: HTMLElement;
  private readonly cueGlideSvg: HTMLElement;
  private readonly cueUpdraftSvg: HTMLElement;

  private hudQuietTimer = 0;
  private letterboxTimer = 0;
  private onboardShowTimer = 0;
  private staminaShowT = 0;
  private staminaForceT = 0;
  private staminaUpgradeT = 0;
  private trialDotCourseId = -1;
  private trialTickAcc = 0;
  private glideCuePlayed = false;
  private lastTimePhase: TimePhase = 'morning';

  constructor(options: { readonly isPlaying: () => boolean }) {
    this.isPlaying = options.isPlaying;
    this.hud = getEl('hud');
    this.hudLeft = getEl('hud-left');
    this.btnInteract = getEl('btn-interact');
    this.iconResonate = getEl('icon-resonate');
    this.iconVista = getEl('icon-vista');
    this.iconReturn = getEl('icon-return');
    this.btnJump = getEl('btn-jump');
    this.iconJump = getEl('icon-jump');
    this.iconGlide = getEl('icon-glide');
    this.iconLeap = getEl('icon-leap');
    this.btnSprint = getEl('btn-sprint');
    this.iconSprint = getEl('icon-sprint');
    this.iconDive = getEl('icon-dive');
    this.btnQuality = getEl('btn-quality');
    this.iconQualityStd = getEl('icon-quality-std');
    this.iconQualityUltra = getEl('icon-quality-ultra');
    this.btnTime = getEl('btn-time');
    this.timeIcons = {
      morning: getEl('icon-time-morning'),
      sunset: getEl('icon-time-sunset'),
      night: getEl('icon-time-night'),
      dawn: getEl('icon-time-dawn'),
    };
    this.btnAudio = getEl('btn-audio');
    this.iconAudioOn = getEl('icon-audio-on');
    this.iconAudioOff = getEl('icon-audio-off');
    this.btnMap = getEl('btn-map');
    this.towerPill = getEl('tower-count');
    this.towerNum = getEl('tower-count-num');
    this.orbNum = getEl('orb-count-num');
    this.orbTotal = getEl('orb-count-total');
    this.orbPill = getEl('orb-count');
    this.compassStrip = getEl('compass-strip');
    this.onboardHint = getEl('onboard-hint');
    this.staminaEl = getEl('stamina');
    this.staminaFg = document.getElementById('stamina-fg') as unknown as SVGCircleElement;
    this.staminaBg = document.getElementById('stamina-bg') as unknown as SVGCircleElement;
    this.speedlines = getEl('speedlines');
    this.exhaustVignette = getEl('exhaust-vignette');
    this.poiFocusEl = getEl('poi-focus');
    this.letterboxEl = getEl('letterbox');
    this.momentFrameEl = getEl('moment-frame');
    this.trialEl = getEl('trial');
    this.trialDotsEl = getEl('trial-dots');
    this.trialCount = getEl('trial-count');
    this.trialBar = getEl('trial-bar');
    this.fxLayer = getEl('fx-layer');
    this.actionCueEl = getEl('action-cue');
    this.cueGlideSvg = getEl('cue-glide');
    this.cueUpdraftSvg = getEl('cue-updraft');

    // Build 5 circular arc segments around the orb icon (each 5 orbs = stamina upgrade)
    const orbRingSegs = document.getElementById('orb-ring-segs') as unknown as SVGGElement;
    const cx = 16;
    const cy = 16;
    const r = 13.4;
    const gap = 0.24;
    const step = (Math.PI * 2) / 5;
    for (let i = 0; i < 5; i++) {
      const a0 = i * step + gap / 2;
      const a1 = (i + 1) * step - gap / 2;
      const x0 = cx + Math.cos(a0) * r;
      const y0 = cy + Math.sin(a0) * r;
      const x1 = cx + Math.cos(a1) * r;
      const y1 = cy + Math.sin(a1) * r;
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`);
      p.setAttribute('class', 'orb-seg');
      orbRingSegs.appendChild(p);
      this.orbSegEls.push(p);
    }

    this.hudLeft.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.wake(4500);
    });
  }

  show(): void {
    this.hud.hidden = false;
  }

  wake(ms = 4800): void {
    this.hudLeft.classList.remove('quiet');
    clearTimeout(this.hudQuietTimer);
    this.hudQuietTimer = window.setTimeout(() => {
      if (this.isPlaying()) this.hudLeft.classList.add('quiet');
    }, ms);
  }

  dismissOnboardHint(): void {
    clearTimeout(this.onboardShowTimer);
    this.onboardHint.classList.remove('show');
    this.onboardHint.classList.add('gone');
  }

  scheduleOnboardHint(hadSave: boolean): void {
    if (!hadSave) {
      this.onboardShowTimer = window.setTimeout(() => {
        if (this.isPlaying() && !this.onboardHint.classList.contains('gone')) {
          this.onboardHint.classList.add('show');
        }
      }, 900);
    } else {
      this.onboardHint.classList.add('gone');
    }
  }

  triggerLetterbox(ms = 2400): void {
    clearTimeout(this.letterboxTimer);
    this.letterboxEl.classList.add('show');
    this.letterboxTimer = window.setTimeout(() => {
      this.letterboxEl.classList.remove('show');
    }, ms);
  }

  spawnPickupRipple(screenX: number, screenY: number, color: string, scale = 3.2): void {
    const el = document.createElement('div');
    el.className = 'pickup-ripple';
    el.style.left = `${screenX}px`;
    el.style.top = `${screenY}px`;
    el.style.color = color;
    el.style.setProperty('--s', String(scale));
    this.fxLayer.appendChild(el);
    window.setTimeout(() => el.remove(), 700);
  }

  /** Smoothly flies glowing screen-space light-motes along a curved arc to a HUD element. */
  spawnFlyMotes(
    fromX: number,
    fromY: number,
    target: FlyMoteTarget,
    color: string,
    opts: FlyMoteOptions = {},
  ): void {
    const targetEl = target === 'orb' ? this.orbPill : target === 'map' ? this.btnMap : this.staminaEl;
    const rect = targetEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      opts.onArrive?.();
      return;
    }
    const tx = rect.left + rect.width * 0.5;
    const ty = rect.top + rect.height * 0.5;
    const count = opts.count ?? 1;
    const dur = opts.dur ?? 680;
    let arrived = false;

    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = opts.star ? 'fly-mote star' : 'fly-mote';
      el.style.background = color;
      el.style.boxShadow = `0 0 12px ${color}, 0 0 4px #ffffff`;
      this.fxLayer.appendChild(el);

      const delay = i * 65;
      const spread = (i - (count - 1) * 0.5) * 44;
      const mx = (fromX + tx) * 0.5 + spread + (Math.random() - 0.5) * 32;
      const my = Math.min(fromY, ty) - 48 - Math.random() * 44;
      const start = performance.now() + delay;

      const tick = (now: number) => {
        const raw = (now - start) / dur;
        if (raw < 0) {
          el.style.opacity = '0';
          requestAnimationFrame(tick);
          return;
        }
        if (raw >= 1) {
          el.remove();
          if (!arrived) {
            arrived = true;
            opts.onArrive?.();
          }
          return;
        }
        const t = raw * raw * (3 - 2 * raw);
        const u = 1 - t;
        const x = u * u * fromX + 2 * u * t * mx + t * t * tx;
        const y = u * u * fromY + 2 * u * t * my + t * t * ty;
        const sc = 0.7 + Math.sin(t * Math.PI) * 0.65;
        el.style.opacity = String(Math.min(1, (1 - raw) * 3.5));
        el.style.transform = `translate(${x}px, ${y}px) scale(${sc})`;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  pingTowerPill(): void {
    pingEl(this.towerPill, 'bump');
  }

  pingOrbPill(upgraded: boolean): void {
    pingEl(this.orbPill, upgraded ? 'upgraded' : 'bump');
  }

  pingMapButton(cls: 'ping-red' | 'ping-gold'): void {
    pingEl(this.btnMap, cls);
  }

  updateOrbRing(orbCount: number, justUpgraded = false): void {
    const lit = computeOrbRingLitCount(orbCount, justUpgraded);
    for (let i = 0; i < 5; i++) {
      this.orbSegEls[i].classList.toggle('lit', i < lit);
    }
  }

  updateCounters(activatedTowers: number, totalTowers: number, orbCount: number, orbTotal: number): void {
    this.towerNum.textContent = String(activatedTowers);
    this.towerPill.classList.toggle('complete', activatedTowers >= totalTowers);
    this.orbNum.textContent = String(orbCount);
    this.orbTotal.textContent = `/ ${orbTotal}`;
    this.updateOrbRing(orbCount);
  }

  forceShowStamina(seconds: number): void {
    this.staminaForceT = seconds;
  }

  triggerStaminaUpgrade(fromOrbPill = false): void {
    this.staminaForceT = 2.9;
    this.staminaUpgradeT = 1.3;
    pingEl(this.staminaEl, 'upgraded');
    if (fromOrbPill) {
      const r = this.orbPill.getBoundingClientRect();
      this.spawnFlyMotes(r.left + r.width * 0.5, r.top + r.height * 0.5, 'stamina', '#8dff9a', {
        count: 3,
        dur: 560,
      });
    }
  }

  updateStamina(
    dt: number,
    state: GameState,
    snap: StaminaHudSnapshot,
    getHeadScreenPos: () => { x: number; y: number },
  ): void {
    if (this.staminaForceT > 0) this.staminaForceT = Math.max(0, this.staminaForceT - dt);
    if (this.staminaUpgradeT > 0) {
      this.staminaUpgradeT = Math.max(0, this.staminaUpgradeT - dt);
      if (this.staminaUpgradeT === 0) this.staminaEl.classList.remove('upgraded');
    }
    const full = snap.stamina >= snap.staminaMax - 0.01 && !snap.exhausted;
    const busy = snap.climbing || snap.gliding || snap.sprinting;
    this.staminaShowT = full && !busy ? Math.max(0, this.staminaShowT - dt) : 1.0;
    const visible = (state === 'play' || state === 'cinematic') && (this.staminaShowT > 0 || this.staminaForceT > 0);
    this.staminaEl.classList.toggle('show', visible);
    this.exhaustVignette.classList.toggle('show', state === 'play' && snap.exhausted);
    if (!visible) return;

    const s = getHeadScreenPos();
    const r = computeStaminaRadius(snap.staminaMax);
    const C = 2 * Math.PI * r;
    const size = (r + 6) * 2;
    this.staminaEl.style.width = this.staminaEl.style.height = `${size}px`;
    this.staminaEl.style.transform = `translate(${s.x + 46}px, ${s.y - size / 2 - 6}px)`;
    for (const c of [this.staminaFg, this.staminaBg]) {
      c.setAttribute('r', String(r));
      c.setAttribute('cx', String(size / 2));
      c.setAttribute('cy', String(size / 2));
    }
    const f = snap.stamina / snap.staminaMax;
    this.staminaFg.style.strokeDasharray = `${C * f} ${C}`;
    this.staminaEl.classList.toggle('low', f < 0.3 && !snap.exhausted);
    this.staminaEl.classList.toggle('exhausted', snap.exhausted);
  }

  resetTrialTick(): void {
    this.trialTickAcc = 0;
  }

  updateTrial(
    dt: number,
    playing: boolean,
    course: TrialHudSnapshot | null,
    onUrgentTick: (fast: boolean) => void,
  ): void {
    const show = Boolean(course) && playing;
    this.trialEl.classList.toggle('show', show);
    if (!course) return;
    if (this.trialDotCourseId !== course.id || this.trialDotsEl.childElementCount !== course.ringsCount) {
      this.trialDotCourseId = course.id;
      this.trialDotsEl.innerHTML = '';
      for (let i = 0; i < course.ringsCount; i++) {
        const dot = document.createElement('span');
        dot.className = 't-dot';
        this.trialDotsEl.appendChild(dot);
      }
    }
    const dots = this.trialDotsEl.children;
    for (let i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('done', i < course.next);
      dots[i].classList.toggle('next', i === course.next);
    }
    this.trialCount.textContent = `${course.next} / ${course.ringsCount}`;
    this.trialBar.style.transform = `scaleX(${Math.max(0, course.timer / course.window)})`;

    const tick = stepTrialUrgency(show, course.timer, this.trialTickAcc, dt);
    this.trialTickAcc = tick.nextAcc;
    this.trialEl.classList.toggle('urgent', tick.urgent);
    if (tick.emitTick) onUrgentTick(tick.fast);
  }

  setInteractButton(visible: boolean, mode?: InteractMode, revisit = false): void {
    if (mode) {
      this.iconResonate.hidden = mode !== 'resonate';
      this.iconVista.hidden = mode !== 'vista';
      this.iconReturn.hidden = mode !== 'return';
    }
    if (visible) {
      this.btnInteract.classList.toggle('revisit', revisit);
    }
    this.btnInteract.hidden = !visible;
  }

  updateActionControls(input: ActionControlInput, onGlideCueAudio: () => void): void {
    const next = computeActionControlState(input);
    this.iconJump.hidden = !next.showJump;
    this.iconGlide.hidden = !next.showGlide;
    this.iconLeap.hidden = !next.showLeap;
    this.btnJump.classList.toggle('glide-ready', next.glideReady);

    this.iconSprint.hidden = !next.showSprint;
    this.iconDive.hidden = !next.showDive;

    if (next.showGlideCue && !this.glideCuePlayed) {
      this.glideCuePlayed = true;
      onGlideCueAudio();
    }
    if (!next.fallingHigh) this.glideCuePlayed = false;

    this.cueGlideSvg.hidden = !next.showGlideCue;
    this.cueUpdraftSvg.hidden = !next.showUpdraftCue;
    this.actionCueEl.classList.toggle('updraft', next.showUpdraftCue);
    this.actionCueEl.classList.toggle('show', next.showGlideCue || next.showUpdraftCue);
  }

  hideActionCue(): void {
    this.actionCueEl.classList.remove('show');
  }

  setSpeedlines(opacity: number): void {
    this.speedlines.style.opacity = String(opacity);
  }

  setPoiVisual(focus: number, color?: string): void {
    if (color) this.poiFocusEl.style.setProperty('--poi-color', color);
    this.poiFocusEl.style.setProperty('--poi', focus.toFixed(3));
  }

  setMomentDwell(progress: number): void {
    this.momentFrameEl.style.setProperty('--dwell', progress.toFixed(3));
  }

  flashMoment(): void {
    pingEl(this.momentFrameEl, 'flash');
  }

  syncAudio(muted: boolean): void {
    this.btnAudio.classList.toggle('muted', muted);
    this.iconAudioOn.hidden = muted;
    this.iconAudioOff.hidden = !muted;
  }

  syncTimePhase(phase: TimePhase): void {
    this.timeIcons.morning.hidden = phase !== 'morning';
    this.timeIcons.sunset.hidden = phase !== 'sunset';
    this.timeIcons.night.hidden = phase !== 'night';
    this.timeIcons.dawn.hidden = phase !== 'dawn';
    if (phase !== this.lastTimePhase) {
      this.lastTimePhase = phase;
      pingEl(this.btnTime, 'spin');
    }
  }

  syncQuality(isUltra: boolean, animate = false): void {
    this.btnQuality.classList.toggle('ultra-on', isUltra);
    this.btnQuality.setAttribute('aria-pressed', isUltra ? 'true' : 'false');
    this.iconQualityStd.toggleAttribute('hidden', isUltra);
    this.iconQualityUltra.toggleAttribute('hidden', !isUltra);
    if (animate) pingEl(this.btnQuality, 'spin');
  }
}
