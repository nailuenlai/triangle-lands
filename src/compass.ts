import { smoothstep } from './terrain.ts';

/** Half-field angular span visible across the horizontal compass strip (radians). */
export const COMPASS_SPAN = Math.PI * 0.55;

export interface CompassProjection {
  readonly visible: boolean;
  readonly opacity: number;
  readonly leftPct: number;
}

export interface CompassShrineSource {
  readonly def: { readonly x: number; readonly z: number };
  readonly discovered: boolean;
  readonly activated: boolean;
}

export interface CompassTrialSource {
  readonly anchor: { readonly x: number; readonly z: number };
  readonly discovered: boolean;
  readonly done: boolean;
  readonly everDone: boolean;
}

export interface CompassPinSource {
  readonly x: number;
  readonly z: number;
}

export interface CompassSources {
  readonly shrines: readonly CompassShrineSource[];
  readonly trials: readonly CompassTrialSource[];
  readonly getPins: () => readonly CompassPinSource[];
  readonly maxPins: number;
}

/** Wraps an angle in radians into `(-π, π]`. */
export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * World-space compass bearing from `(fromX, fromZ)` to `(toX, toZ)` where
 * North (`-Z`) is `0`, East (`+X`) is `+π/2`, South (`+Z`) is `±π`, West (`-X`) is `-π/2`.
 */
export function bearingTo(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(toX - fromX, -(toZ - fromZ));
}

/** Projects a marker bearing relative to camera heading onto horizontal strip percentage & opacity. */
export function projectCompassMarker(
  bearing: number,
  heading: number,
  baseAlpha: number,
  span = COMPASS_SPAN,
): CompassProjection {
  const rel = wrapAngle(bearing - heading);
  const absRel = Math.abs(rel);
  const visible = baseAlpha > 0.01 && absRel < span;
  const opacity = visible ? baseAlpha * (1 - Math.pow(absRel / span, 3)) : 0;
  const leftPct = 50 + (rel / span) * 50;
  return { visible, opacity, leftPct };
}

/** Base opacity for a Shrine marker on the compass strip. */
export function shrineMarkerAlpha(discovered: boolean, activated: boolean, dist: number): number {
  if (!discovered) return 0;
  if (!activated) return 1;
  return smoothstep(200, 90, dist) * 0.55;
}

/** Base opacity for an unfinished Wind Trial marker on the compass strip. */
export function trialMarkerAlpha(discovered: boolean, completed: boolean, dist: number): number {
  if (completed || !discovered) return 0;
  return smoothstep(260, 120, dist) * 0.9;
}

/** Base opacity for an Origami Map Pin marker on the compass strip. */
export function pinMarkerAlpha(dist: number): number {
  return dist < 6 ? 0.25 : 0.96;
}

interface CompassItem {
  readonly el: HTMLElement;
  readonly bearing: (px: number, pz: number) => number;
  readonly alpha: (px: number, pz: number) => number;
}

/**
 * Wordless geometric compass strip projecting cardinal/ordinal ticks,
 * discovered Shrines, Wind Trials, and player-placed Origami Pins.
 */
export class CompassHud {
  private readonly items: CompassItem[] = [];
  private readonly shrineEls: HTMLElement[] = [];

  constructor(stripEl: HTMLElement, sources: CompassSources) {
    // Cardinal markers: coral North triangle, tall E/W ticks, diamond South
    for (let i = 0; i < 4; i++) {
      const el = document.createElement('span');
      el.className = i === 0 ? 'c-north' : i === 2 ? 'c-south' : 'c-cardinal';
      stripEl.appendChild(el);
      const b = (i * Math.PI) / 2;
      this.items.push({ el, bearing: () => b, alpha: () => 1 });
    }

    // Ordinal ticks (NE, SE, SW, NW)
    for (let i = 0; i < 8; i++) {
      if (i % 2 === 0) continue;
      const el = document.createElement('span');
      el.className = 'c-tick';
      stripEl.appendChild(el);
      const b = (i * Math.PI) / 4;
      this.items.push({ el, bearing: () => b, alpha: () => 1 });
    }

    // Discovered / activated Shrines
    for (const s of sources.shrines) {
      const el = document.createElement('span');
      el.className = 'c-tower';
      stripEl.appendChild(el);
      this.shrineEls.push(el);
      this.items.push({
        el,
        bearing: (px, pz) => bearingTo(px, pz, s.def.x, s.def.z),
        alpha: (px, pz) => {
          el.classList.toggle('active', s.activated);
          const d = Math.hypot(s.def.x - px, s.def.z - pz);
          return shrineMarkerAlpha(s.discovered, s.activated, d);
        },
      });
    }

    // Unfinished Wind Trials appear only after approaching their summit starting cue
    for (const c of sources.trials) {
      const el = document.createElement('span');
      el.className = 'c-trial';
      stripEl.appendChild(el);
      this.items.push({
        el,
        bearing: (px, pz) => bearingTo(px, pz, c.anchor.x, c.anchor.z),
        alpha: (px, pz) => {
          const d = Math.hypot(c.anchor.x - px, c.anchor.z - pz);
          return trialMarkerAlpha(c.discovered, c.done || c.everDone, d);
        },
      });
    }

    // Player-placed Origami Map Pins project as vermilion chevron ticks
    for (let i = 0; i < sources.maxPins; i++) {
      const el = document.createElement('span');
      el.className = 'c-pin';
      stripEl.appendChild(el);
      this.items.push({
        el,
        bearing: (px, pz) => {
          const p = sources.getPins()[i];
          return p ? bearingTo(px, pz, p.x, p.z) : 0;
        },
        alpha: (px, pz) => {
          const p = sources.getPins()[i];
          if (!p) return 0;
          const d = Math.hypot(p.x - px, p.z - pz);
          return pinMarkerAlpha(d);
        },
      });
    }
  }

  /** Re-projects every compass marker for the current explorer position and camera yaw. */
  update(playerX: number, playerZ: number, camYaw: number): void {
    const heading = -camYaw;
    for (const it of this.items) {
      const proj = projectCompassMarker(it.bearing(playerX, playerZ), heading, it.alpha(playerX, playerZ));
      it.el.style.opacity = String(proj.opacity);
      it.el.style.left = `${proj.leftPct}%`;
    }
  }

  /** Triggers a brief pulse animation on the Shrine marker at `index`. */
  pingShrine(index: number): void {
    const el = this.shrineEls[index];
    if (!el) return;
    el.classList.remove('ping');
    void el.offsetWidth;
    el.classList.add('ping');
  }
}
