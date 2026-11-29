export interface MapViewSnapshot {
  readonly zoom: number;
  readonly centerX: number;
  readonly centerZ: number;
}

export interface MapStatsSnapshot {
  readonly towersActivated: number;
  readonly towersTotal: number;
  readonly orbsCollected: number;
  readonly orbsTotal: number;
  readonly wondersDiscovered: number;
  readonly wondersTotal: number;
  readonly momentsCaptured: number;
  readonly momentsTotal: number;
  readonly trialsCompleted: number;
  readonly trialsTotal: number;
}

export interface MapSurfacePort {
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly regionalZoom: number;
  getView(): MapViewSnapshot;
  getTargetView(): MapViewSnapshot;
  isZoomed(): boolean;
  resetView(immediate?: boolean): void;
  zoomStepIn(focusX: number, focusZ: number): void;
  zoomStepOut(): void;
  toggleLocate(focusX: number, focusZ: number): void;
  panByCanvasDelta(dxCss: number, dyCss: number): void;
  zoomAroundClientPoint(clientX: number, clientY: number, nextZoom: number, immediate?: boolean): void;
  togglePinAtClient(clientX: number, clientY: number): { placed: boolean; count: number };
  advance(dt: number): boolean;
  finishReveals(): void;
  stepView(dt: number): void;
}

export interface MapOverlayUiPort {
  setControlsState(zoomInDisabled: boolean, zoomOutDisabled: boolean, locateActive: boolean): void;
  setStats(stats: MapStatsSnapshot): void;
  setPanning(active: boolean): void;
  showOverlay(): void;
  startCloseOverlay(): void;
  hideOverlay(): void;
}

export interface MapControllerCallbacks {
  isOpen(): boolean;
  getExplorerXZ(): { x: number; z: number };
  getElapsed(): number;
  getStats(): MapStatsSnapshot;
  draw(elapsed: number): void;
  onOpen(): void;
  onClose(): void;
  onPinToggled(placed: boolean): void;
}

export interface MapTimerPort {
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

export interface MapControllerDeps {
  map: MapSurfacePort;
  ui: MapOverlayUiPort;
  callbacks: MapControllerCallbacks;
  timers?: MapTimerPort;
}

export interface MapDomElements {
  overlay: HTMLElement;
  canvas: HTMLCanvasElement;
  btnClose: HTMLElement;
  btnZoomIn: HTMLButtonElement;
  btnZoomOut: HTMLButtonElement;
  btnLocate: HTMLButtonElement;
}

const SINGLE_TAP_MAX_DURATION_MS = 280;
const DOUBLE_TAP_WINDOW_MS = 360;
const DOUBLE_TAP_MAX_DIST_PX = 36;
const SINGLE_TAP_PIN_DELAY_MS = 270;
const TAP_MOVE_THRESHOLD_PX = 8;
const CLOSE_HIDE_DELAY_MS = 250;

const defaultTimers: MapTimerPort = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
};

/**
 * Owns Parchment Map overlay lifecycle, control-button state sync, multi-pointer
 * gestures (pinch-to-zoom, drag-to-pan, double-tap zoom, delayed single-tap &
 * right-click Origami Pin placement, wheel zoom), and unified per-frame stepping.
 */
export class MapController {
  private readonly deps: MapControllerDeps;
  private readonly timers: MapTimerPort;

  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartZoom = 1;
  private pinchLastMid = { x: 0, y: 0 };
  private panLast = { x: 0, y: 0 };
  private tapStart = { x: 0, y: 0, t: 0, moved: false };
  private lastTap = { x: 0, y: 0, t: 0 };
  private singleTapTimer = 0;
  private hideTimer = 0;
  private animating = false;

  constructor(deps: MapControllerDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? defaultTimers;
  }

  get isAnimating(): boolean {
    return this.animating;
  }

  syncControls(): void {
    const { map, ui } = this.deps;
    const tv = map.getTargetView();
    ui.setControlsState(
      tv.zoom >= map.maxZoom - 0.05,
      tv.zoom <= map.minZoom + 0.05,
      map.isZoomed(),
    );
  }

  open(animate = false): void {
    const { map, ui, callbacks } = this.deps;
    if (this.hideTimer) {
      this.timers.clearTimeout(this.hideTimer);
      this.hideTimer = 0;
    }
    this.clearGestures();
    this.animating = animate;
    map.resetView(true);
    this.syncControls();
    callbacks.onOpen();
    ui.setStats(callbacks.getStats());
    ui.showOverlay();
    callbacks.draw(callbacks.getElapsed());
  }

  close(): void {
    const { map, ui, callbacks } = this.deps;
    if (!callbacks.isOpen()) return;
    this.clearGestures();
    if (this.animating) {
      map.finishReveals();
      this.animating = false;
    }
    ui.startCloseOverlay();
    if (this.hideTimer) this.timers.clearTimeout(this.hideTimer);
    this.hideTimer = this.timers.setTimeout(() => {
      this.hideTimer = 0;
      ui.hideOverlay();
    }, CLOSE_HIDE_DELAY_MS);
    callbacks.onClose();
  }

  /** Unified per-frame map update shared by frame() and DevGame.stepSystems(). */
  step(dt: number, elapsed: number): void {
    const { map, callbacks } = this.deps;
    if (this.animating) this.animating = map.advance(dt);
    map.stepView(dt);
    this.syncControls();
    callbacks.draw(elapsed);
  }

  zoomIn(): void {
    if (!this.deps.callbacks.isOpen()) return;
    const p = this.deps.callbacks.getExplorerXZ();
    this.deps.map.zoomStepIn(p.x, p.z);
    this.syncControls();
  }

  zoomOut(): void {
    if (!this.deps.callbacks.isOpen()) return;
    this.deps.map.zoomStepOut();
    this.syncControls();
  }

  toggleLocate(): void {
    if (!this.deps.callbacks.isOpen()) return;
    const p = this.deps.callbacks.getExplorerXZ();
    this.deps.map.toggleLocate(p.x, p.z);
    this.syncControls();
  }

  handlePointerDown(pointerId: number, clientX: number, clientY: number): void {
    const { map, ui, callbacks } = this.deps;
    if (!callbacks.isOpen()) return;
    this.pointers.set(pointerId, { x: clientX, y: clientY });

    if (this.pointers.size === 1) {
      this.panLast = { x: clientX, y: clientY };
      this.tapStart = { x: clientX, y: clientY, t: this.timers.now(), moved: false };
      if (map.isZoomed()) ui.setPanning(true);
    } else if (this.pointers.size === 2) {
      const pts = [...this.pointers.values()];
      this.pinchStartDist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      this.pinchStartZoom = map.getView().zoom;
      this.pinchLastMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      this.tapStart.moved = true;
      ui.setPanning(true);
    }
  }

  handlePointerMove(pointerId: number, clientX: number, clientY: number): void {
    const { map, callbacks } = this.deps;
    if (!callbacks.isOpen() || !this.pointers.has(pointerId)) return;
    this.pointers.set(pointerId, { x: clientX, y: clientY });

    if (this.pointers.size === 1) {
      const dx = clientX - this.panLast.x;
      const dy = clientY - this.panLast.y;
      this.panLast = { x: clientX, y: clientY };
      if (Math.hypot(clientX - this.tapStart.x, clientY - this.tapStart.y) > TAP_MOVE_THRESHOLD_PX) {
        this.tapStart.moved = true;
      }
      if (map.getView().zoom > 1.01) {
        map.panByCanvasDelta(dx, dy);
      }
    } else if (this.pointers.size === 2) {
      const pts = [...this.pointers.values()];
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      map.panByCanvasDelta(midX - this.pinchLastMid.x, midY - this.pinchLastMid.y);
      this.pinchLastMid = { x: midX, y: midY };
      const nextZoom = this.pinchStartZoom * (dist / this.pinchStartDist);
      map.zoomAroundClientPoint(midX, midY, nextZoom, true);
      this.syncControls();
    }
  }

  handlePointerEnd(pointerId: number, clientX: number, clientY: number): void {
    const { map, ui, callbacks } = this.deps;
    if (!this.pointers.has(pointerId)) return;
    const wasSingle = this.pointers.size === 1;
    this.pointers.delete(pointerId);

    if (this.pointers.size === 1) {
      const [rem] = this.pointers.values();
      this.panLast = { x: rem.x, y: rem.y };
      this.tapStart.moved = true;
    } else if (this.pointers.size === 0) {
      ui.setPanning(false);
      const now = this.timers.now();
      if (wasSingle && !this.tapStart.moved && now - this.tapStart.t < SINGLE_TAP_MAX_DURATION_MS && callbacks.isOpen()) {
        if (
          now - this.lastTap.t < DOUBLE_TAP_WINDOW_MS
          && Math.hypot(clientX - this.lastTap.x, clientY - this.lastTap.y) < DOUBLE_TAP_MAX_DIST_PX
        ) {
          this.cancelSingleTap();
          if (map.isZoomed()) {
            map.resetView(false);
          } else {
            map.zoomAroundClientPoint(clientX, clientY, map.regionalZoom, false);
          }
          this.syncControls();
          this.lastTap.t = 0;
        } else {
          this.lastTap = { x: clientX, y: clientY, t: now };
          this.cancelSingleTap();
          this.singleTapTimer = this.timers.setTimeout(() => {
            this.singleTapTimer = 0;
            this.dropPinAt(clientX, clientY);
          }, SINGLE_TAP_PIN_DELAY_MS);
        }
      }
    }
  }

  handleContextMenu(clientX: number, clientY: number): void {
    if (!this.deps.callbacks.isOpen()) return;
    this.cancelSingleTap();
    this.dropPinAt(clientX, clientY);
  }

  handleWheel(clientX: number, clientY: number, deltaY: number): void {
    const { map, callbacks } = this.deps;
    if (!callbacks.isOpen()) return;
    const factor = deltaY < 0 ? 1.25 : 1 / 1.25;
    map.zoomAroundClientPoint(clientX, clientY, map.getTargetView().zoom * factor, false);
    this.syncControls();
  }

  private dropPinAt(clientX: number, clientY: number): void {
    const { map, callbacks } = this.deps;
    if (!callbacks.isOpen()) return;
    const res = map.togglePinAtClient(clientX, clientY);
    callbacks.onPinToggled(res.placed);
    callbacks.draw(callbacks.getElapsed());
  }

  private cancelSingleTap(): void {
    if (this.singleTapTimer) {
      this.timers.clearTimeout(this.singleTapTimer);
      this.singleTapTimer = 0;
    }
  }

  private clearGestures(): void {
    this.cancelSingleTap();
    this.pointers.clear();
    this.lastTap.t = 0;
    this.deps.ui.setPanning(false);
  }
}

/** Attaches DOM button, backdrop, pointer, touch, wheel, and contextmenu events to a MapController. */
export function bindMapDom(
  controller: MapController,
  dom: MapDomElements,
  bindButton: (el: HTMLElement, fn: () => void) => void,
  isOpen: () => boolean,
): void {
  const { overlay, canvas, btnClose, btnZoomIn, btnZoomOut, btnLocate } = dom;

  bindButton(btnClose, () => controller.close());
  bindButton(btnZoomIn, () => controller.zoomIn());
  bindButton(btnZoomOut, () => controller.zoomOut());
  bindButton(btnLocate, () => controller.toggleLocate());

  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) controller.close();
  });

  const preventMapTouch = (e: Event) => e.preventDefault();
  canvas.addEventListener('touchstart', preventMapTouch, { passive: false });
  canvas.addEventListener('touchmove', preventMapTouch, { passive: false });
  canvas.addEventListener('touchend', preventMapTouch, { passive: false });

  canvas.addEventListener('pointerdown', (e) => {
    if (!isOpen()) return;
    e.preventDefault();
    e.stopPropagation();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or ended pointer */ }
    controller.handlePointerDown(e.pointerId, e.clientX, e.clientY);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!isOpen()) return;
    e.preventDefault();
    controller.handlePointerMove(e.pointerId, e.clientX, e.clientY);
  });

  const onEnd = (e: PointerEvent) => controller.handlePointerEnd(e.pointerId, e.clientX, e.clientY);
  canvas.addEventListener('pointerup', onEnd);
  canvas.addEventListener('pointercancel', onEnd);

  canvas.addEventListener('contextmenu', (e) => {
    if (!isOpen()) return;
    e.preventDefault();
    controller.handleContextMenu(e.clientX, e.clientY);
  });

  canvas.addEventListener('wheel', (e) => {
    if (!isOpen()) return;
    e.preventDefault();
    controller.handleWheel(e.clientX, e.clientY, e.deltaY);
  }, { passive: false });
}
