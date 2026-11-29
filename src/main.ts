import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import './style.css';
import { WATER_LEVEL, smoothstep } from './terrain';
import { createIslandTerrain } from './world-layout';
import {
  createSky, createTerrainMesh, createWater, createVegetation, createClouds,
  createAurora, createKarstCloudSea, BirdFlocks,
  DynamicGrassField, Tower, TOWER_DEFS, REVEAL_RADIUS, START_POS, COLORS,
} from './world';
import {
  Player,
  AERO_SWEET_MIN,
  AERO_SWEET_MAX,
  AERO_STALL_THRESHOLD,
  type WorldQuery,
} from './player';
import { Input } from './input';
import { GameMap, type MapPin } from './map';
import { NatureAudio } from './audio';
import { Particles, AmbientMotes } from './fx';
import { createWilds, RingCourse, type CourseEvent, type OrbsPlayerContext } from './collectibles';
import { updateCelTime, updateDayNight, updateBiomeAtmosphere, celUniforms, DAY_PRESETS } from './cel';
import { BIOMES, BIOME_COUNT, sampleBiomeWeights, sampleDominantBiome } from './biomes';
import { WONDER_DEFS, Wonder } from './landmarks';
import { EchoButterfly, EchoForge } from './echo-flight';
import { WorldResonance } from './world-resonance';
import { DiscoveryDirector, MOMENT_DEFS } from './discovery';
import { CameraRig } from './camera-rig';
import { UltraQualityPipeline, type QualityMode } from './ultra-quality';
import type { DevGame, GameState } from './dev-harness';

// ------------------------------------------------------------ DOM
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('scene');
const hud = $('hud');
const hudLeft = $('hud-left');
const titleScreen = $('title-screen');
const titleProgress = $('title-progress');
const mapOverlay = $('map-overlay');
const mapCanvas = $<HTMLCanvasElement>('map-canvas');
const btnInteract = $('btn-interact');
const iconResonate = $('icon-resonate');
const iconVista = $('icon-vista');
const iconReturn = $('icon-return');
const btnJump = $('btn-jump');
const iconJump = $('icon-jump');
const iconGlide = $('icon-glide');
const iconLeap = $('icon-leap');
const btnSprint = $('btn-sprint');
const iconSprint = $('icon-sprint');
const iconDive = $('icon-dive');
const btnQuality = $('btn-quality');
const iconQualityStd = $('icon-quality-std');
const iconQualityUltra = $('icon-quality-ultra');
const btnTime = $('btn-time');
const timeIcons = {
  morning: $('icon-time-morning'),
  sunset: $('icon-time-sunset'),
  night: $('icon-time-night'),
  dawn: $('icon-time-dawn'),
};
const btnAudio = $('btn-audio');
const iconAudioOn = $('icon-audio-on');
const iconAudioOff = $('icon-audio-off');
const btnMap = $('btn-map');
const btnMapLocate = $<HTMLButtonElement>('btn-map-locate');
const btnMapZoomIn = $<HTMLButtonElement>('btn-map-zoom-in');
const btnMapZoomOut = $<HTMLButtonElement>('btn-map-zoom-out');
const towerPill = $('tower-count');
const towerNum = $('tower-count-num');
const orbNum = $('orb-count-num');
const orbTotal = $('orb-count-total');
const orbPill = $('orb-count');
const orbRingSegs = document.getElementById('orb-ring-segs') as unknown as SVGGElement;
const compassStrip = $('compass-strip');
const onboardHint = $('onboard-hint');
const staminaEl = $('stamina');
const staminaFg = document.getElementById('stamina-fg') as unknown as SVGCircleElement;
const staminaBg = document.getElementById('stamina-bg') as unknown as SVGCircleElement;
const speedlines = $('speedlines');
const exhaustVignette = $('exhaust-vignette');
const poiFocusEl = $('poi-focus');
const letterboxEl = $('letterbox');
const momentFrameEl = $('moment-frame');
const trialEl = $('trial');
const trialDotsEl = $('trial-dots');
const trialCount = $('trial-count');
const trialBar = $('trial-bar');
const fxLayer = $('fx-layer');
const actionCueEl = $('action-cue');
const cueGlideSvg = $('cue-glide');
const cueUpdraftSvg = $('cue-updraft');

// Build 5 circular arc segments around the orb icon (each 5 orbs = stamina upgrade)
const orbSegEls: SVGPathElement[] = [];
{
  const cx = 16, cy = 16, r = 13.4;
  const gap = 0.24;
  const step = (Math.PI * 2) / 5;
  for (let i = 0; i < 5; i++) {
    const a0 = i * step + gap / 2;
    const a1 = (i + 1) * step - gap / 2;
    const x0 = cx + Math.cos(a0) * r, y0 = cy + Math.sin(a0) * r;
    const x1 = cx + Math.cos(a1) * r, y1 = cy + Math.sin(a1) * r;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`);
    p.setAttribute('class', 'orb-seg');
    orbRingSegs.appendChild(p);
    orbSegEls.push(p);
  }
}

// ------------------------------------------------------------ Save & Settings
const SAVE_KEY = 'triangle-explorer-v2';
const MUTE_KEY = 'triangle-explorer-muted';
const QUALITY_KEY = 'triangle-explorer-quality';
interface SaveData {
  discovered: number[];
  activated: number[];
  pos?: [number, number, number];
  orbs?: number[];
  courses?: number[];
  discoveredCourses?: number[];
  tips?: string[];
  explored?: string;
  visitedBiomes?: number[];
  wonders?: string[];
  moments?: string[];
  pins?: MapPin[];
}
const loadSave = (): SaveData | null => {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch { return null; }
};

const audio = new NatureAudio(localStorage.getItem(MUTE_KEY) === '1');
function syncAudioUI() {
  const m = audio.muted;
  btnAudio.classList.toggle('muted', m);
  iconAudioOn.hidden = m;
  iconAudioOff.hidden = !m;
}
syncAudioUI();

// ------------------------------------------------------------ Renderer / scene / post-processing
const isTouch = matchMedia('(pointer: coarse)').matches;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(COLORS.horizon, 70, 460);
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 1500);

// Selective Soft Bloom (HDR HalfFloat target + half-res bloom + AgX OutputPass)
const composerTarget = new THREE.WebGLRenderTarget(1, 1, {
  type: THREE.HalfFloatType,
});
const composer = new EffectComposer(renderer, composerTarget);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.56, 0.98);
// Sanitize any stray NaN/Inf HDR texels before they enter the 5-mip separable Gaussian blur
// pyramid (where a single non-finite pixel otherwise spreads into a screen-sized white rectangle).
bloomPass.materialHighPassFilter.fragmentShader = bloomPass.materialHighPassFilter.fragmentShader.replace(
  'vec4 texel = texture2D( tDiffuse, vUv );',
  /* glsl */ `
  vec4 texel = texture2D( tDiffuse, vUv );
  texel.rgb = vec3(
    ( texel.r >= 0.0 && texel.r <= 65000.0 ) ? min( texel.r, 12.0 ) : 0.0,
    ( texel.g >= 0.0 && texel.g <= 65000.0 ) ? min( texel.g, 12.0 ) : 0.0,
    ( texel.b >= 0.0 && texel.b <= 65000.0 ) ? min( texel.b, 12.0 ) : 0.0
  );
  `,
);
bloomPass.materialHighPassFilter.needsUpdate = true;
composer.addPass(bloomPass);
const outputPass = new OutputPass();
outputPass.material.fragmentShader = outputPass.material.fragmentShader.replace(
  'gl_FragColor = texture2D( tDiffuse, vUv );',
  /* glsl */ `
  gl_FragColor = texture2D( tDiffuse, vUv );
  gl_FragColor.rgb = vec3(
    ( gl_FragColor.r >= 0.0 && gl_FragColor.r <= 65000.0 ) ? gl_FragColor.r : 0.0,
    ( gl_FragColor.g >= 0.0 && gl_FragColor.g <= 65000.0 ) ? gl_FragColor.g : 0.0,
    ( gl_FragColor.b >= 0.0 && gl_FragColor.b <= 65000.0 ) ? gl_FragColor.b : 0.0
  );
  `,
);
outputPass.material.needsUpdate = true;
composer.addPass(outputPass);

const sunDir = new THREE.Vector3(0.48, 0.58, 0.36).normalize();
const hemi = new THREE.HemisphereLight('#d6eeff', '#7b6d4a', 1.4);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff3db', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
let shadowRange = 62;
let shadowTexel = (shadowRange * 2) / 1024;
sun.shadow.camera.left = -shadowRange;
sun.shadow.camera.right = shadowRange;
sun.shadow.camera.top = shadowRange;
sun.shadow.camera.bottom = -shadowRange;
sun.shadow.camera.near = 10;
sun.shadow.camera.far = 260;
sun.shadow.bias = -0.00045;
sun.shadow.normalBias = 0.08;
sun.position.copy(sunDir).multiplyScalar(120);
scene.add(sun, sun.target);

function setShadowConfig(size: number, range: number, soft: boolean) {
  shadowRange = range;
  shadowTexel = (range * 2) / size;
  sun.shadow.camera.left = -range;
  sun.shadow.camera.right = range;
  sun.shadow.camera.top = range;
  sun.shadow.camera.bottom = -range;
  sun.shadow.camera.far = Math.max(260, range * 2.8);
  sun.shadow.camera.updateProjectionMatrix();
  if (sun.shadow.mapSize.width !== size || sun.shadow.mapSize.height !== size) {
    sun.shadow.mapSize.set(size, size);
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
  }
  const nextType = soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  if (renderer.shadowMap.type !== nextType) {
    renderer.shadowMap.type = nextType;
    renderer.shadowMap.needsUpdate = true;
  }
}

const shadowFocus = new THREE.Vector3();
function updateSunShadow(fx: number, fy: number, fz: number) {
  // Texel-snap to prevent shadow edge shimmer during movement
  const sx = Math.round(fx / shadowTexel) * shadowTexel;
  const sz = Math.round(fz / shadowTexel) * shadowTexel;
  shadowFocus.set(sx, fy, sz);
  sun.target.position.copy(shadowFocus);
  sun.position.copy(shadowFocus).addScaledVector(sunDir, 125);
  sun.target.updateMatrixWorld();
}

// Day / Night cycle (1 full day = 6 minutes; smooth manual glide via T / celestial button)
const DAY_DURATION = 360;
let timeOfDay = 0.39; // bright late-morning start
let timePresetIdx = 0;
let timeGlide: { from: number; delta: number; t: number; dur: number } | null = null;
let lastTimePhase: 'morning' | 'sunset' | 'night' | 'dawn' = 'morning';

function syncTimeIcon(phase: 'morning' | 'sunset' | 'night' | 'dawn') {
  timeIcons.morning.hidden = phase !== 'morning';
  timeIcons.sunset.hidden = phase !== 'sunset';
  timeIcons.night.hidden = phase !== 'night';
  timeIcons.dawn.hidden = phase !== 'dawn';
  if (phase !== lastTimePhase) {
    lastTimePhase = phase;
    btnTime.classList.remove('spin');
    void btnTime.offsetWidth;
    btnTime.classList.add('spin');
  }
}

function applyDayNight(tod: number) {
  const dn = updateDayNight(tod);
  sunDir.copy(dn.lightDir);
  hemi.color.copy(dn.hemiSky);
  hemi.groundColor.copy(dn.hemiGround);
  hemi.intensity = dn.hemiIntensity;
  bloomPass.strength = dn.bloomStrength;
  syncTimeIcon(dn.phase);
}
applyDayNight(timeOfDay);

const terrain = createIslandTerrain();
const sky = createSky(sunDir);
const waterMesh = createWater(terrain);
scene.add(sky, createTerrainMesh(terrain), waterMesh);

const vegAvoid = [
  ...TOWER_DEFS.map((d) => ({ x: d.x, z: d.z, r: 10.5 })),
  { x: START_POS.x, z: START_POS.z, r: 12 },
  ...WONDER_DEFS.map((w) => ({ x: w.x, z: w.z, r: w.avoidR })),
];
scene.add(createVegetation(terrain, vegAvoid));

const grassField = new DynamicGrassField(
  terrain,
  WONDER_DEFS.map((w) => ({ x: w.x, z: w.z, r: w.avoidR * 0.55 })),
);
scene.add(grassField.group);
const clouds = createClouds();
const aurora = createAurora();
const karstCloudSea = createKarstCloudSea();
const birdFlocks = new BirdFlocks();
scene.add(clouds, aurora, karstCloudSea, birdFlocks.mesh);

const towers = TOWER_DEFS.map((d, i) => new Tower(d, i, terrain.height(d.x, d.z)));
towers.forEach((t) => scene.add(t.group));

const wonders = WONDER_DEFS.map((d) => new Wonder(d, terrain));
wonders.forEach((w) => scene.add(w.group));

const wilds = createWilds(terrain, towers.map((t) => ({ x: t.def.x, z: t.def.z, base: t.base })), START_POS);
const { orbs, updrafts, courses } = wilds;
scene.add(orbs.group);
updrafts.forEach((u) => scene.add(u.group));
courses.forEach((c) => scene.add(c.group));

const echoButterfly = new EchoButterfly(terrain);
const echoForge = new EchoForge(terrain);
scene.add(echoButterfly.group, echoForge.group);

const sparkles = new Particles(900, true);
const dust = new Particles(400, false);
const ambientMotes = new AmbientMotes(320);
scene.add(sparkles.points, dust.points, ambientMotes.points);

const FAR_POS = new THREE.Vector3(0, -9999, 0);
const resonanceBurstV = new THREE.Vector3();
const worldResonance = new WorldResonance<THREE.Vector3>({
  terrain,
  shrines: towers,
  wonders,
  updrafts,
  birdFlocks,
  echoButterfly,
  echoForge,
  farPos: FAR_POS,
  effects: {
    playTriangleTriad: (notes, subtle) => audio.playTriangleTriad([...notes], subtle),
    playSlipstreamChime: (step) => audio.playSlipstreamChime(step),
    playCourseDone: () => audio.playCourseDone(),
    playCourseFail: () => audio.playCourseFail(),
    playForgeGate: (gateIndex, reverse) => audio.playForgeGate(gateIndex, reverse),
    playWonderGust: (bright) => audio.playWonderGust(bright),
    playShyStartle: () => audio.playShyStartle(),
    playWonderNote: (noteStep, biomeIndex, completed) => audio.playWonderNote(noteStep, biomeIndex, completed),
    burst: (x, y, z, count, color, speed, size, life, gravity) => {
      sparkles.burst(resonanceBurstV.set(x, y, z), count, color, speed, size, life, gravity);
    },
  },
});
const wonderRewards = worldResonance.wonderRewards;

const player = new Player();
scene.add(player.model, player.shadow);

const gameMap = new GameMap(terrain);

// ------------------------------------------------------------ World physics queries
const world: WorldQuery = {
  ground(x, z) {
    let h = terrain.height(x, z);
    for (const t of towers) {
      const d = Math.hypot(x - t.def.x, z - t.def.z);
      if (d < 6.5) {
        const outer = smoothstep(6.4, 5.5, d) * 0.42;
        const inner = smoothstep(4.3, 3.65, d) * 0.40;
        h = Math.max(h, t.base + outer + inner);
      }
    }
    return h;
  },
  collide(p) {
    for (const t of towers) {
      if (Math.hypot(p.x - t.def.x, p.z - t.def.z) > 8) continue;
      for (const pil of t.pillars) {
        const dx = p.x - pil.x, dz = p.z - pil.z;
        const d = Math.hypot(dx, dz);
        if (d < pil.r && d > 1e-4) {
          p.x = pil.x + (dx / d) * pil.r;
          p.z = pil.z + (dz / d) * pil.r;
        }
      }
    }
    for (const w of wonders) {
      if (Math.hypot(p.x - w.def.x, p.z - w.def.z) > 26) continue;
      for (const col of w.colliders) {
        const dx = p.x - col.x, dz = p.z - col.z;
        const d = Math.hypot(dx, dz);
        if (d < col.r && d > 1e-4) {
          p.x = col.x + (dx / d) * col.r;
          p.z = col.z + (dz / d) * col.r;
        }
      }
    }
  },
  updraft(x, y, z) {
    return worldResonance.sampleUpdraft(x, y, z);
  },
  surface(x, z, fx, fz, out) {
    return terrain.surfaceProfile(x, z, fx, fz, out);
  },
  tailwind(x, y, z, out) {
    return worldResonance.sampleTailwind(x, y, z, out);
  },
};

// ------------------------------------------------------------ Input
const input = new Input($('touch-layer'), $('joystick'), $('joy-knob'));
input.bindButton(btnJump, () => { audio.unlock(); input.jump = true; });
input.bindHold(btnSprint, () => audio.unlock());
input.bindButton(btnInteract, () => { audio.unlock(); input.action = true; });
input.bindButton(btnMap, () => { audio.unlock(); input.map = true; });
input.bindButton($('btn-map-close'), () => closeMap());
input.bindButton(btnMapZoomIn, () => {
  if (state !== 'map') return;
  const cur = gameMap.getTargetView();
  if (!gameMap.isZoomed()) {
    gameMap.focusOn(player.pos.x, player.pos.z, GameMap.REGIONAL_ZOOM);
  } else {
    gameMap.setView(Math.min(GameMap.MAX_ZOOM, cur.zoom * 1.45), cur.centerX, cur.centerZ);
  }
  syncMapControls();
});
input.bindButton(btnMapZoomOut, () => {
  if (state !== 'map') return;
  const cur = gameMap.getTargetView();
  if (cur.zoom <= 2.0) {
    gameMap.resetView(false);
  } else {
    gameMap.setView(cur.zoom / 1.45, cur.centerX, cur.centerZ);
  }
  syncMapControls();
});
input.bindButton(btnMapLocate, () => {
  if (state !== 'map') return;
  const cur = gameMap.getTargetView();
  if (!gameMap.isZoomed()) {
    gameMap.focusOn(player.pos.x, player.pos.z, GameMap.REGIONAL_ZOOM);
  } else if (Math.hypot(cur.centerX - player.pos.x, cur.centerZ - player.pos.z) < 12) {
    gameMap.resetView(false);
  } else {
    gameMap.focusOn(player.pos.x, player.pos.z, cur.zoom);
  }
  syncMapControls();
});
mapOverlay.addEventListener('pointerdown', (e) => {
  if (e.target === mapOverlay) closeMap();
});

// Direct touch & mouse gestures on the parchment map: pinch-to-zoom, drag-to-pan, double-tap & wheel zoom
{
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let pinchLastMid = { x: 0, y: 0 };
  let panLast = { x: 0, y: 0 };
  let tapStart = { x: 0, y: 0, t: 0, moved: false };
  let lastTap = { x: 0, y: 0, t: 0 };

  const preventMapTouch = (e: Event) => e.preventDefault();
  mapCanvas.addEventListener('touchstart', preventMapTouch, { passive: false });
  mapCanvas.addEventListener('touchmove', preventMapTouch, { passive: false });
  mapCanvas.addEventListener('touchend', preventMapTouch, { passive: false });

  mapCanvas.addEventListener('pointerdown', (e) => {
    if (state !== 'map') return;
    e.preventDefault();
    e.stopPropagation();
    try { mapCanvas.setPointerCapture(e.pointerId); } catch { /* synthetic or ended pointer */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      panLast = { x: e.clientX, y: e.clientY };
      tapStart = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
      if (gameMap.isZoomed()) mapCanvas.classList.add('panning');
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinchStartDist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchStartZoom = gameMap.getView().zoom;
      pinchLastMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      tapStart.moved = true;
      mapCanvas.classList.add('panning');
    }
  });

  mapCanvas.addEventListener('pointermove', (e) => {
    if (state !== 'map' || !pointers.has(e.pointerId)) return;
    e.preventDefault();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      const dx = e.clientX - panLast.x;
      const dy = e.clientY - panLast.y;
      panLast = { x: e.clientX, y: e.clientY };
      if (Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) > 8) {
        tapStart.moved = true;
      }
      if (gameMap.getView().zoom > 1.01) {
        gameMap.panByCanvasDelta(mapCanvas, dx, dy);
      }
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      gameMap.panByCanvasDelta(mapCanvas, midX - pinchLastMid.x, midY - pinchLastMid.y);
      pinchLastMid = { x: midX, y: midY };
      const nextZoom = pinchStartZoom * (dist / pinchStartDist);
      gameMap.zoomAroundClientPoint(mapCanvas, midX, midY, nextZoom, true);
      syncMapControls();
    }
  });

  let singleTapTimer = 0;

  const dropPinAt = (clientX: number, clientY: number) => {
    if (state !== 'map') return;
    audio.unlock();
    const res = gameMap.togglePinAtClient(mapCanvas, clientX, clientY);
    audio.playPinDrop(res.placed);
    gameMap.draw(mapCanvas, towers, elapsed, visitedBiomes, wonders, playerMapPose());
    updateCompass();
    save();
  };

  const endMapPointer = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const [rem] = pointers.values();
      panLast = { x: rem.x, y: rem.y };
      tapStart.moved = true;
    } else if (pointers.size === 0) {
      mapCanvas.classList.remove('panning');
      const now = performance.now();
      if (wasSingle && !tapStart.moved && now - tapStart.t < 280 && state === 'map') {
        if (now - lastTap.t < 360 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 36) {
          if (singleTapTimer) { window.clearTimeout(singleTapTimer); singleTapTimer = 0; }
          if (gameMap.isZoomed()) {
            gameMap.resetView(false);
          } else {
            gameMap.zoomAroundClientPoint(mapCanvas, e.clientX, e.clientY, GameMap.REGIONAL_ZOOM, false);
          }
          syncMapControls();
          lastTap.t = 0;
        } else {
          lastTap = { x: e.clientX, y: e.clientY, t: now };
          const cx = e.clientX;
          const cy = e.clientY;
          if (singleTapTimer) window.clearTimeout(singleTapTimer);
          singleTapTimer = window.setTimeout(() => {
            singleTapTimer = 0;
            dropPinAt(cx, cy);
          }, 270);
        }
      }
    }
  };
  mapCanvas.addEventListener('pointerup', endMapPointer);
  mapCanvas.addEventListener('pointercancel', endMapPointer);
  mapCanvas.addEventListener('contextmenu', (e) => {
    if (state !== 'map') return;
    e.preventDefault();
    if (singleTapTimer) { window.clearTimeout(singleTapTimer); singleTapTimer = 0; }
    dropPinAt(e.clientX, e.clientY);
  });

  mapCanvas.addEventListener('wheel', (e) => {
    if (state !== 'map') return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.25 : 1 / 1.25;
    gameMap.zoomAroundClientPoint(mapCanvas, e.clientX, e.clientY, gameMap.getTargetView().zoom * factor, false);
    syncMapControls();
  }, { passive: false });
}

hudLeft.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  wakeHud(4500);
});

function cycleTimeOfDay() {
  timePresetIdx = (timePresetIdx + 1) % DAY_PRESETS.length;
  const preset = DAY_PRESETS[timePresetIdx];
  const delta = ((preset.t - timeOfDay) % 1 + 1) % 1;
  timeGlide = { from: timeOfDay, delta: delta < 0.02 ? delta + 1 : delta, t: 0, dur: 1.5 };
  syncTimeIcon(preset.phase);
  audio.playTimeShift(preset.phase);
}
input.bindButton(btnQuality, () => {
  audio.unlock();
  toggleQualityMode();
});
input.bindButton(btnTime, () => {
  audio.unlock();
  if (state === 'play' || state === 'vista') cycleTimeOfDay();
});
input.bindButton(btnAudio, () => {
  const m = audio.toggleMute();
  localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  syncAudioUI();
});
input.onFirstMove = () => {
  audio.unlock();
  dismissOnboardHint();
};
document.body.classList.toggle('touch', isTouch);

// ------------------------------------------------------------ State
let state: GameState = 'title';
let nearTower: Tower | null = null;
let lastNearShrineIdx = -1;
let mapAnimating = false;
let elapsed = 0;
let allDoneShown = false;
let everythingShown = false;
const tipsShown = new Set<string>();
const curBiomeWeights = new Float32Array(BIOME_COUNT);
let hudQuietTimer = 0;
let letterboxTimer = 0;
let onboardShowTimer = 0;
let staminaForceT = 0;
let staminaUpgradeT = 0;
let glideCuePlayed = false;

// ------------------------------------------------------------ Wordless UI & FX helpers
function wakeHud(ms = 4800) {
  hudLeft.classList.remove('quiet');
  clearTimeout(hudQuietTimer);
  hudQuietTimer = window.setTimeout(() => {
    if (state === 'play') hudLeft.classList.add('quiet');
  }, ms);
}

function dismissOnboardHint() {
  clearTimeout(onboardShowTimer);
  onboardHint.classList.remove('show');
  onboardHint.classList.add('gone');
}

function triggerLetterbox(ms = 2400) {
  clearTimeout(letterboxTimer);
  letterboxEl.classList.add('show');
  letterboxTimer = window.setTimeout(() => {
    letterboxEl.classList.remove('show');
  }, ms);
}

const projV = new THREE.Vector3();
function toScreen(p: THREE.Vector3): { x: number; y: number; ok: boolean } {
  projV.copy(p).project(camera);
  return {
    x: (projV.x * 0.5 + 0.5) * window.innerWidth,
    y: (-projV.y * 0.5 + 0.5) * window.innerHeight,
    ok: projV.z < 1 && Math.abs(projV.x) < 1.2 && Math.abs(projV.y) < 1.2,
  };
}

function spawnPickupRipple(p: THREE.Vector3, color: string, scale = 3.2) {
  const s = toScreen(p);
  if (!s.ok) return;
  const el = document.createElement('div');
  el.className = 'pickup-ripple';
  el.style.left = `${s.x}px`;
  el.style.top = `${s.y}px`;
  el.style.color = color;
  el.style.setProperty('--s', String(scale));
  fxLayer.appendChild(el);
  window.setTimeout(() => el.remove(), 700);
}

/** Smoothly flies glowing screen-space light-motes along a curved arc to a HUD element. */
function spawnFlyMotes(
  fromX: number, fromY: number,
  targetEl: HTMLElement,
  color: string,
  opts: { count?: number; star?: boolean; dur?: number; onArrive?: () => void } = {},
) {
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
    fxLayer.appendChild(el);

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

function pingEl(el: HTMLElement, cls: string) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

function updateOrbRing(justUpgraded = false) {
  const rem = orbs.count % 5;
  const lit = justUpgraded ? 5 : rem;
  for (let i = 0; i < 5; i++) {
    orbSegEls[i].classList.toggle('lit', i < lit);
  }
}

function updateCounter() {
  const n = towers.filter((t) => t.activated).length;
  towerNum.textContent = String(n);
  towerPill.classList.toggle('complete', n >= towers.length);
  orbNum.textContent = String(orbs.count);
  orbTotal.textContent = `/ ${orbs.total}`;
  updateOrbRing();
}

function triggerStaminaUpgradeVisual(fromOrbPill = false) {
  staminaForceT = 2.9;
  staminaUpgradeT = 1.3;
  staminaEl.classList.remove('upgraded');
  void staminaEl.offsetWidth;
  staminaEl.classList.add('upgraded');
  if (fromOrbPill) {
    const r = orbPill.getBoundingClientRect();
    spawnFlyMotes(r.left + r.width * 0.5, r.top + r.height * 0.5, staminaEl, '#8dff9a', {
      count: 3,
      dur: 560,
    });
  }
}

// ------------------------------------------------------------ Progress & Save
function staminaMaxFor() {
  const act = towers.filter((t) => t.activated).length;
  return 100 + act * 15 + Math.floor(orbs.count / 5) * 10;
}

function resetPlayer() {
  player.staminaMax = staminaMaxFor();
  player.place(START_POS.x, terrain.height(START_POS.x, START_POS.z), START_POS.z);
  player.facing = Math.PI;
  cameraRig.reset(0); // face north across the valley toward breadcrumb orb trail
}

function applySave() {
  const s = loadSave();
  gameMap.reset();
  worldResonance.reset();
  towers.forEach((t) => { t.discovered = false; t.setActivated(false); });
  wonders.forEach((w) => { w.discovered = false; });
  updrafts.forEach((u) => { if (u.towerIndex >= 0 || u.nexusTag) u.active = false; });
  orbs.defs.forEach((d, i) => { orbs.setCollected(i, false); if (d.kind === 'reward') orbs.hide(i); });
  courses.forEach((c) => { c.discovered = false; c.setDone(false); });
  courseDoneAt.clear();
  tipsShown.clear();
  if (s) {
    s.discovered.forEach((i) => towers[i] && (towers[i].discovered = true));
    s.activated.forEach((i) => {
      const t = towers[i];
      if (!t) return;
      t.setActivated(true);
      t.discovered = true;
      gameMap.addReveal(t.def.x, t.def.z, REVEAL_RADIUS, 1);
      const u = updrafts.find((u) => u.towerIndex === i);
      if (u) u.active = true;
    });
    (s.orbs ?? []).forEach((i) => i < orbs.total && orbs.setCollected(i, true));
    (s.discoveredCourses ?? []).forEach((i) => { if (courses[i]) courses[i].discovered = true; });
    (s.courses ?? []).forEach((i) => courses[i]?.setDone(true));
    (s.tips ?? []).forEach((t) => tipsShown.add(t));
    (s.wonders ?? []).forEach((id) => {
      const w = wonders.find((x) => x.def.id === id);
      if (w) w.discovered = true;
    });
    gameMap.loadTrail(s.explored);
    gameMap.setPins(s.pins ?? []);
    worldResonance.syncNexuses(false);
  }
  resetPlayer();
  if (s?.pos) {
    const gx = s.pos[0], gz = s.pos[2];
    const gy = Math.max(world.ground(gx, gz, 0), WATER_LEVEL - 1.1);
    player.place(gx, gy, gz);
  }
  const startBio = sampleDominantBiome(player.pos.x, player.pos.z).index;
  discovery.reset(startBio, s ? { visitedBiomes: s.visitedBiomes, moments: s.moments } : undefined);
  sampleBiomeWeights(player.pos.x, player.pos.z, curBiomeWeights);
  updateBiomeAtmosphere(curBiomeWeights, 1, true);
  gameMap.explore(player.pos.x, player.pos.z);
}

function save() {
  const data: SaveData = {
    discovered: towers.filter((t) => t.discovered).map((t) => t.index),
    activated: towers.filter((t) => t.activated).map((t) => t.index),
    pos: [player.pos.x, player.pos.y, player.pos.z],
    orbs: orbs.collected.flatMap((c, i) => (c ? [i] : [])),
    courses: courses.filter((c) => c.done || c.everDone).map((c) => c.id),
    discoveredCourses: courses.filter((c) => c.discovered).map((c) => c.id),
    tips: [...tipsShown],
    explored: gameMap.serializeTrail(),
    visitedBiomes: [...visitedBiomes],
    wonders: wonders.filter((w) => w.discovered).map((w) => w.def.id),
    moments: [...capturedMoments],
    pins: [...gameMap.getPins()],
  };
  localStorage.setItem(SAVE_KEY, JSON.stringify(data));
}

// ------------------------------------------------------------ Compass (Wordless Geometric)
const compassItems: { el: HTMLElement; bearing: () => number; alpha: () => number }[] = [];
const towerCompassEls: HTMLElement[] = [];

// Cardinal markers: coral North triangle, tall E/W ticks, diamond South
for (let i = 0; i < 4; i++) {
  const el = document.createElement('span');
  el.className = i === 0 ? 'c-north' : i === 2 ? 'c-south' : 'c-cardinal';
  compassStrip.appendChild(el);
  compassItems.push({ el, bearing: () => (i * Math.PI) / 2, alpha: () => 1 });
}
for (let i = 0; i < 8; i++) {
  if (i % 2 === 0) continue;
  const el = document.createElement('span');
  el.className = 'c-tick';
  compassStrip.appendChild(el);
  compassItems.push({ el, bearing: () => (i * Math.PI) / 4, alpha: () => 1 });
}
towers.forEach((t) => {
  const el = document.createElement('span');
  el.className = 'c-tower';
  compassStrip.appendChild(el);
  towerCompassEls.push(el);
  compassItems.push({
    el,
    bearing: () => Math.atan2(t.def.x - player.pos.x, -(t.def.z - player.pos.z)),
    alpha: () => {
      el.classList.toggle('active', t.activated);
      if (!t.discovered) return 0;
      if (!t.activated) return 1;
      const d = Math.hypot(t.def.x - player.pos.x, t.def.z - player.pos.z);
      return smoothstep(200, 90, d) * 0.55;
    },
  });
});
// Unfinished wind trials appear on the compass only after approaching their summit starting cue
courses.forEach((c) => {
  const el = document.createElement('span');
  el.className = 'c-trial';
  compassStrip.appendChild(el);
  compassItems.push({
    el,
    bearing: () => Math.atan2(c.anchor.x - player.pos.x, -(c.anchor.z - player.pos.z)),
    alpha: () => {
      if (c.done || c.everDone || !c.discovered) return 0;
      const d = Math.hypot(c.anchor.x - player.pos.x, c.anchor.z - player.pos.z);
      return smoothstep(260, 120, d) * 0.9;
    },
  });
});
// Player-placed Origami Map Pins project as vermilion chevron ticks on the wordless compass
for (let i = 0; i < GameMap.MAX_PINS; i++) {
  const el = document.createElement('span');
  el.className = 'c-pin';
  compassStrip.appendChild(el);
  compassItems.push({
    el,
    bearing: () => {
      const p = gameMap.getPins()[i];
      return p ? Math.atan2(p.x - player.pos.x, -(p.z - player.pos.z)) : 0;
    },
    alpha: () => {
      const p = gameMap.getPins()[i];
      if (!p) return 0;
      const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
      return d < 6 ? 0.25 : 0.96;
    },
  });
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
function updateCompass() {
  const heading = -cameraRig.yaw;
  const span = Math.PI * 0.55;
  for (const it of compassItems) {
    const rel = wrap(it.bearing() - heading);
    const baseAlpha = it.alpha();
    const show = baseAlpha > 0.01 && Math.abs(rel) < span;
    it.el.style.opacity = show ? String(baseAlpha * (1 - Math.pow(Math.abs(rel) / span, 3))) : '0';
    it.el.style.left = `${50 + (rel / span) * 50}%`;
  }
}

// ------------------------------------------------------------ Stamina wheel
const headPos = new THREE.Vector3();
let staminaShowT = 0;
function updateStamina(dt: number) {
  if (staminaForceT > 0) staminaForceT = Math.max(0, staminaForceT - dt);
  if (staminaUpgradeT > 0) {
    staminaUpgradeT = Math.max(0, staminaUpgradeT - dt);
    if (staminaUpgradeT === 0) staminaEl.classList.remove('upgraded');
  }
  const full = player.stamina >= player.staminaMax - 0.01 && !player.exhausted;
  const busy = player.climbing || player.gliding || player.sprinting;
  staminaShowT = full && !busy ? Math.max(0, staminaShowT - dt) : 1.0;
  const visible = (state === 'play' || state === 'cinematic') && (staminaShowT > 0 || staminaForceT > 0);
  staminaEl.classList.toggle('show', visible);
  exhaustVignette.classList.toggle('show', state === 'play' && player.exhausted);
  if (!visible) return;
  headPos.set(player.pos.x, player.pos.y + 1.6, player.pos.z);
  const s = toScreen(headPos);
  const r = 15 + Math.min(14, (player.staminaMax - 100) * 0.07);
  const C = 2 * Math.PI * r;
  const size = (r + 6) * 2;
  staminaEl.style.width = staminaEl.style.height = `${size}px`;
  staminaEl.style.transform = `translate(${s.x + 46}px, ${s.y - size / 2 - 6}px)`;
  for (const c of [staminaFg, staminaBg]) {
    c.setAttribute('r', String(r));
    c.setAttribute('cx', String(size / 2));
    c.setAttribute('cy', String(size / 2));
  }
  const f = player.stamina / player.staminaMax;
  staminaFg.style.strokeDasharray = `${C * f} ${C}`;
  staminaEl.classList.toggle('low', f < 0.3 && !player.exhausted);
  staminaEl.classList.toggle('exhausted', player.exhausted);
}

// ------------------------------------------------------------ Map overlay
let mapHideTimer = 0;
function playerMapPose() {
  return {
    x: player.pos.x,
    z: player.pos.z,
    facing: player.facing,
    camYaw: cameraRig.yaw,
  };
}

function syncMapControls() {
  const tv = gameMap.getTargetView();
  btnMapZoomIn.disabled = tv.zoom >= GameMap.MAX_ZOOM - 0.05;
  btnMapZoomOut.disabled = tv.zoom <= GameMap.MIN_ZOOM + 0.05;
  btnMapLocate.classList.toggle('active', gameMap.isZoomed());
}

function updateMapStats() {
  const n = towers.filter((t) => t.activated).length;
  const w = wonders.filter((x) => x.discovered).length;
  const m = capturedMoments.size;
  const c = courses.filter((c) => c.done || c.everDone).length;
  $('ms-tower').textContent = `${n}/${towers.length}`;
  $('ms-orb').textContent = `${orbs.count}/${orbs.total}`;
  $('ms-wonder').textContent = `${w}/${wonders.length}`;
  $('ms-moment').textContent = `${m}/${MOMENT_DEFS.length}`;
  $('ms-trial').textContent = `${c}/${courses.length}`;
}

function openMap(animate = false) {
  clearTimeout(mapHideTimer);
  state = 'map';
  mapAnimating = animate;
  gameMap.resetView(true);
  syncMapControls();
  discovery.suspendFocus();
  audio.playMap(true);
  updateMapStats();
  mapOverlay.hidden = false;
  gameMap.draw(mapCanvas, towers, elapsed, visitedBiomes, wonders, playerMapPose());
  void mapOverlay.offsetWidth;
  mapOverlay.classList.add('open');
}

function closeMap() {
  if (state !== 'map') return;
  if (mapAnimating) {
    gameMap.finishReveals();
    mapAnimating = false;
  }
  audio.playMap(false);
  mapOverlay.classList.remove('open');
  clearTimeout(mapHideTimer);
  mapHideTimer = window.setTimeout(() => { mapOverlay.hidden = true; }, 250);
  state = 'play';
  cameraRig.resetFollowTargets();
  wakeHud(4200);
  if (towers.every((t) => t.activated) && !allDoneShown) {
    allDoneShown = true;
    audio.playAllDone();
    pingEl(towerPill, 'bump');
    const p = new THREE.Vector3(player.pos.x, player.pos.y + 1.8, player.pos.z);
    sparkles.burst(p, 90, '#ffe27a', 12, 0.75, 2.2, 0.5);
    sparkles.burst(p, 55, '#7ff0ff', 10, 0.65, 2.0, 0.2);
  }
}

// ------------------------------------------------------------ Exploration & Discovery
const ndcV = new THREE.Vector3();
const lookDirV = new THREE.Vector3();
const discoveryPtV = new THREE.Vector3();
const discovery = new DiscoveryDirector({
  terrain,
  shrines: towers,
  wonders,
  projectToNdc: (x, y, z) => ndcV.set(x, y, z).project(camera),
  effects: {
    onRegionEntered: (biomeIndex, isFirst) => {
      audio.playRegionEnter(biomeIndex, isFirst);
      if (isFirst) save();
    },
    onShrineDiscovered: (shrineIndex, x, y, z) => {
      audio.playDiscover();
      discoveryPtV.set(x, y, z);
      sparkles.burst(discoveryPtV, 32, '#ffc966', 6, 0.55, 1.2, 0.5);
      spawnPickupRipple(discoveryPtV, '#ffc966', 4.0);
      const marker = towerCompassEls[shrineIndex];
      if (marker) pingEl(marker, 'ping');
      wakeHud(4200);
      save();
    },
    onWonderDiscovered: (_wonderId, x, y, z) => {
      audio.playWonderDiscover();
      triggerLetterbox(3900);
      discoveryPtV.set(x, y, z);
      sparkles.burst(discoveryPtV, 65, '#ffe27a', 11, 0.8, 1.8, 0.4);
      spawnPickupRipple(discoveryPtV, '#ff7d63', 5.2);
      const sc = toScreen(discoveryPtV);
      if (sc.ok) {
        spawnFlyMotes(sc.x, sc.y, btnMap, '#ef6a52', {
          count: 1,
          star: true,
          dur: 860,
          onArrive: () => pingEl(btnMap, 'ping-red'),
        });
      } else {
        pingEl(btnMap, 'ping-red');
      }
      save();
    },
    onMomentCaptured: (_momentId, x, y, z) => {
      audio.playMomentCapture();
      momentFrameEl.classList.remove('flash');
      void momentFrameEl.offsetWidth;
      momentFrameEl.classList.add('flash');
      discoveryPtV.set(x, y, z);
      sparkles.burst(discoveryPtV, 55, '#ffe8a3', 8, 0.65, 1.8, -0.4);
      spawnFlyMotes(window.innerWidth * 0.5, window.innerHeight * 0.44, btnMap, '#ffe27a', {
        count: 3,
        star: true,
        dur: 820,
        onArrive: () => pingEl(btnMap, 'ping-gold'),
      });
      save();
    },
    setPoiVisual: (focus, color) => {
      if (color) poiFocusEl.style.setProperty('--poi-color', color);
      poiFocusEl.style.setProperty('--poi', focus.toFixed(3));
    },
    setMomentDwell: (progress, alignment) => {
      momentFrameEl.style.setProperty('--dwell', progress.toFixed(3));
      audio.updateMomentDwell(progress, alignment);
    },
    spawnSparkle: (x, y, z, vx, vy, vz, color, size, life, gravity, drag) => {
      sparkles.spawn(x, y, z, vx, vy, vz, color, size, life, gravity, drag);
    },
  },
});
const visitedBiomes = discovery.visitedBiomes;
const capturedMoments = discovery.capturedMoments;

function runSightlineDiscovery(dt: number, force = false) {
  discovery.checkSightlines(
    dt,
    { state, introSwoop: cameraRig.isIntroSwooping, cameraPos: camera.position, playerPos: player.pos },
    force,
  );
}

function stepDiscoverySystems(dt: number) {
  camera.getWorldDirection(lookDirV);
  discovery.step(dt, elapsed, {
    state,
    introSwoop: cameraRig.isIntroSwooping,
    playerPos: player.pos,
    playerSpeedXZ: player.speedXZ,
    lookDir: lookDirV,
    sunDir,
    moonDir: celUniforms.uMoonDir.value,
    timeOfDay,
    nightFactor: celUniforms.uNightFactor.value,
    sunsetFactor: celUniforms.uSunsetFactor.value,
  });
}

// ------------------------------------------------------------ Resonance & Aerial Vista
function faceShrine(t: Tower) {
  const dx = t.def.x - player.pos.x, dz = t.def.z - player.pos.z;
  if (Math.hypot(dx, dz) > 0.2) player.facing = Math.atan2(dx, dz);
  player.vel.set(0, 0, 0);
  player.syncModel(0, world.ground(player.pos.x, player.pos.z, player.pos.y));
}

function setInteractIcon(mode: 'resonate' | 'vista' | 'return') {
  iconResonate.hidden = mode !== 'resonate';
  iconVista.hidden = mode !== 'vista';
  iconReturn.hidden = mode !== 'return';
}

function activate(t: Tower) {
  faceShrine(t);
  t.discovered = true;
  t.setActivated(true);
  t.pulse();
  audio.playActivate();
  gameMap.addReveal(t.def.x, t.def.z, REVEAL_RADIUS, 0);
  const u = updrafts.find((u) => u.towerIndex === t.index);
  if (u) u.active = true;
  worldResonance.syncNexuses(true);
  player.staminaMax = staminaMaxFor();
  player.stamina = player.staminaMax;
  player.exhausted = false;
  updateCounter();
  wakeHud(6000);
  pingEl(towerPill, 'bump');
  save();
  btnInteract.hidden = true;
  sparkles.burst(new THREE.Vector3(t.def.x, t.base + 3.6, t.def.z), 85, '#7ff0ff', 12, 0.8, 1.9, 2);
  cameraRig.startShrineCinematic(u ?? null);
  state = 'cinematic';
}

function startVista(t: Tower) {
  faceShrine(t);
  t.pulse();
  audio.playVista();
  state = 'vista';
  cameraRig.enterVista();
  setInteractIcon('return');
  btnInteract.classList.add('revisit');
  btnInteract.hidden = false;
}

function exitVista() {
  state = 'play';
  cameraRig.exitVista();
}

// ------------------------------------------------------------ Player feedback (juice)
const tmpV = new THREE.Vector3();
const feet = () => tmpV.set(player.pos.x, player.pos.y, player.pos.z);
player.events = {
  jump: () => { audio.playJump(); dust.dust(feet(), 5, 2.2); },
  land: (impact) => {
    audio.playLand(impact);
    if (impact > 9) {
      dust.dust(feet(), Math.min(26, Math.round(impact * 0.8)), 2 + impact * 0.12);
      cameraRig.addShake(Math.min(0.5, (impact - 9) / 40));
    }
  },
  splash: (impact) => {
    audio.playSplash(impact);
    sparkles.splash(tmpV.set(player.pos.x, WATER_LEVEL + 0.1, player.pos.z), 14 + Math.round(impact), 3 + impact * 0.25);
  },
  glideOpen: () => {
    audio.playGlideOpen();
    if (!tipsShown.has('glide')) {
      tipsShown.add('glide');
      save();
    }
    actionCueEl.classList.remove('show');
  },
  glideClose: () => audio.playGlideClose(),
  climbStart: () => {
    audio.playGrab();
  },
  climbLeap: () => audio.playLeap(),
  mantle: () => { audio.playGrab(); dust.dust(feet(), 6, 1.6); },
  exhausted: () => {
    audio.playExhausted();
  },
  recovered: () => {
    audio.playRecovered();
    staminaForceT = 0.85;
    sparkles.burst(new THREE.Vector3(player.pos.x, player.pos.y + 1.4, player.pos.z), 18, '#8dff9a', 4.5, 0.4, 0.8, 0.2);
  },
  sonicSnap: (isSweet) => {
    audio.playSonicSnap(isSweet);
    cameraRig.addFovKick(isSweet ? 8.5 : 4.5);
    if (isSweet) cameraRig.addShake(0.14);
    sparkles.burst(
      tmpV.set(player.pos.x, player.pos.y + 1.8, player.pos.z),
      isSweet ? 32 : 16,
      isSweet ? '#ffd86b' : '#aef6ff',
      isSweet ? 9.5 : 6.0,
      isSweet ? 0.55 : 0.38,
      0.85,
      0.4,
    );
  },
  wingStall: () => {
    audio.playWingStall();
    cameraRig.addFovKick(-6);
    cameraRig.addShake(0.28);
    sparkles.burst(tmpV.set(player.pos.x, player.pos.y + 2.2, player.pos.z), 26, '#ff6d3a', 8, 0.45, 0.75, 4);
  },
  hydroSkip: (count) => {
    audio.playHydroSkip(count);
    cameraRig.addFovKick(3.2 + count * 0.8);
    cameraRig.addShake(0.05);
    const wp = tmpV.set(player.pos.x, WATER_LEVEL + 0.15, player.pos.z);
    sparkles.splash(wp, 16 + count * 3, 4.5 + count * 0.7);
    sparkles.burst(wp, 10, '#8ff7ff', 4.5, 0.35, 0.55, 4);
  },
  vault: () => {
    audio.playVault();
    cameraRig.addFovKick(5.0);
    cameraRig.addShake(0.06);
    sparkles.burst(feet(), 18, '#ffd86b', 6.5, 0.45, 0.7, 2);
    dust.dust(feet(), 10, 2.8);
  },
  surfTick: (kind, intensity) => {
    audio.playSurfGrain(kind === 'snow', intensity);
  },
};

let orbCombo = 0;
let orbComboT = 0;
function onOrbs(got: number[]) {
  for (const i of got) {
    const d = orbs.defs[i];
    const p = new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
    orbCombo = orbComboT > 0 ? orbCombo + 1 : 0;
    orbComboT = 3;
    audio.playOrb(orbCombo);
    sparkles.burst(p, 26, '#ffd760', 6, 0.55, 1.0, 2);
    sparkles.burst(p, 10, '#ffffff', 3, 0.4, 0.7, 0);
    spawnPickupRipple(p, '#ffe27a', 2.8 + Math.min(2.2, orbCombo * 0.45));

    wakeHud(5000);
    const n = orbs.count;
    const upgraded = n % 5 === 0;
    const sc = toScreen(p);
    if (sc.ok) {
      spawnFlyMotes(sc.x, sc.y, orbPill, '#ffe27a', {
        count: Math.min(4, 1 + Math.floor(orbCombo / 2)),
        dur: 540,
        onArrive: () => pingEl(orbPill, upgraded ? 'upgraded' : 'bump'),
      });
    } else {
      pingEl(orbPill, upgraded ? 'upgraded' : 'bump');
    }

    updateCounter();
    if (upgraded) {
      updateOrbRing(true);
      player.staminaMax = staminaMaxFor();
      player.stamina = player.staminaMax;
      player.exhausted = false;
      window.setTimeout(() => {
        audio.playUpgrade();
        triggerStaminaUpgradeVisual(true);
        sparkles.burst(new THREE.Vector3(player.pos.x, player.pos.y + 1.3, player.pos.z), 54, '#8dff9a', 9, 0.6, 1.4, 1);
      }, 260);
      window.setTimeout(() => updateOrbRing(false), 1200);
    } else if (d.kind === 'peak') {
      // Summit orb: soft vista camera breath + downhill breeze ribbons inviting a glide
      cameraRig.triggerVistaBreath();
      audio.playPeakVista();
      const fx = Math.sin(player.facing), fz = Math.cos(player.facing);
      for (let k = 0; k < 22; k++) {
        sparkles.spawn(
          p.x + (Math.random() - 0.5) * 4,
          p.y + Math.random() * 2,
          p.z + (Math.random() - 0.5) * 4,
          fx * (6 + Math.random() * 6),
          -0.6 + Math.random() * 1.4,
          fz * (6 + Math.random() * 6),
          '#e8fbff',
          0.35 + Math.random() * 0.3,
          1.4,
          0,
          0.2,
        );
      }
    }
    checkEverything();
  }
  if (got.length) save();
}

// ------------------------------------------------------------ Wind Trials
let activeCourse: RingCourse | null = null;
let trialDotCourseId = -1;
let trialTickAcc = 0;

/** Shoots a luminous wind stream from the ring just passed toward the next ring. */
function spawnRingGuideTrail(from: THREE.Vector3, to: THREE.Vector3) {
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 0.5) return;
  dir.divideScalar(len);
  for (let k = 0; k < 18; k++) {
    const f = k / 18;
    const speed = 10 + f * 12;
    sparkles.spawn(
      from.x + dir.x * (f * 3) + (Math.random() - 0.5) * 0.9,
      from.y + dir.y * (f * 3) + (Math.random() - 0.5) * 0.9,
      from.z + dir.z * (f * 3) + (Math.random() - 0.5) * 0.9,
      dir.x * speed,
      dir.y * speed,
      dir.z * speed,
      k % 3 === 0 ? '#ffe27a' : '#bff8ff',
      0.42 + Math.random() * 0.28,
      0.85 + f * 0.35,
      0,
      0.4,
    );
  }
}

const courseDoneAt = new Map<number, number>();

function onCourse(c: RingCourse, ev: CourseEvent) {
  if (!ev) return;
  if (ev.type === 'reveal') {
    audio.playTrialReveal();
    const lift = c.anchor.clone();
    lift.y += 0.65;
    sparkles.burst(lift, 22, '#bff8ff', 4.6, 0.55, 1.15, 0.35);
    spawnRingGuideTrail(lift, c.start);
    save();
  } else if (ev.type === 'start' || ev.type === 'pass') {
    activeCourse = c;
    trialTickAcc = 0;
    audio.playRing(ev.index - 1);
    const passed = c.rings[ev.index - 1];
    const boosted = player.applyRingBoost(player.diving);
    if (boosted) {
      audio.playRingBoost(true);
      cameraRig.addFovKick(8.5);
      cameraRig.addShake(0.1);
      sparkles.burst(passed.p, 42, '#ffe27a', 11, 0.55, 1.0, 0.2);
    } else {
      sparkles.burst(passed.p, 26, '#bff8ff', 7, 0.6, 0.9, 0);
    }
    const nextRing = c.rings[ev.index];
    if (nextRing) spawnRingGuideTrail(passed.p, nextRing.p);
  } else if (ev.type === 'fail') {
    if (activeCourse === c) activeCourse = null;
    audio.playCourseFail();
    sparkles.burst(c.start, 28, '#ffd36a', 5, 0.6, 1.4, -0.5);
  } else if (ev.type === 'complete') {
    activeCourse = null;
    courseDoneAt.set(c.id, elapsed);
    const boosted = player.applyRingBoost(player.diving);
    audio.playRing(ev.index - 1);
    if (boosted) {
      audio.playRingBoost(true);
      cameraRig.addFovKick(8.5);
    }
    window.setTimeout(() => audio.playCourseDone(), 180);
    sparkles.burst(c.end, 95, '#ffe27a', 14, 0.8, 1.8, 1);
    // Vertical golden beacon shimmer highlighting the revealed reward orb
    for (let k = 0; k < 24; k++) {
      sparkles.spawn(
        c.end.x + (Math.random() - 0.5) * 1.4,
        c.end.y + k * 0.5,
        c.end.z + (Math.random() - 0.5) * 1.4,
        0, 5 + Math.random() * 4, 0,
        '#fff0a6', 0.55, 1.6, 0, 0.2,
      );
    }
    if (!orbs.collected[c.rewardOrb]) orbs.reveal(c.rewardOrb);
    wakeHud(5000);
    save();
  }
}

/** Re-arms completed wind trials when revisiting their summit wind-glyph for endless replay. */
function tickReplayableCourses() {
  for (const c of courses) {
    if (!c.done) continue;
    const doneAt = courseDoneAt.get(c.id) ?? -999;
    if (elapsed - doneAt < 3.5) continue;
    if (player.pos.distanceTo(c.anchor) < 22) c.rearmReplay();
  }
}

function updateTrialHud(dt: number) {
  const c = activeCourse;
  const show = !!c && state === 'play';
  trialEl.classList.toggle('show', show);
  if (!c) return;
  if (trialDotCourseId !== c.id || trialDotsEl.childElementCount !== c.rings.length) {
    trialDotCourseId = c.id;
    trialDotsEl.innerHTML = '';
    for (let i = 0; i < c.rings.length; i++) {
      const dot = document.createElement('span');
      dot.className = 't-dot';
      trialDotsEl.appendChild(dot);
    }
  }
  const dots = trialDotsEl.children;
  for (let i = 0; i < dots.length; i++) {
    dots[i].classList.toggle('done', i < c.next);
    dots[i].classList.toggle('next', i === c.next);
  }
  trialCount.textContent = `${c.next} / ${c.rings.length}`;
  trialBar.style.transform = `scaleX(${Math.max(0, c.timer / RingCourse.WINDOW)})`;
  const urgent = c.timer < 2.2 && c.timer > 0;
  trialEl.classList.toggle('urgent', urgent);
  if (show && urgent) {
    trialTickAcc += dt;
    const interval = c.timer < 1.1 ? 0.34 : 0.52;
    if (trialTickAcc >= interval) {
      trialTickAcc = 0;
      audio.playTrialTick(c.timer < 1.1);
    }
  } else {
    trialTickAcc = 0;
  }
}

function checkEverything() {
  if (everythingShown) return;
  if (orbs.count === orbs.total && courses.every((c) => c.done || c.everDone) && towers.every((t) => t.activated)) {
    everythingShown = true;
    window.setTimeout(() => {
      audio.playAllDone();
      wakeHud(7000);
      const p = new THREE.Vector3(player.pos.x, player.pos.y + 2, player.pos.z);
      sparkles.burst(p, 120, '#ffe27a', 14, 0.85, 2.4, 0.4);
      sparkles.burst(p, 70, '#7ff0ff', 11, 0.7, 2.2, -0.2);
    }, 900);
  }
}

// Continuous effects: wind trails, skim spray, slope surf debris, swim ripples, morphing buttons & wordless cues
const tipL = new THREE.Vector3(), tipR = new THREE.Vector3();
let dustAcc = 0;
let kineticFxAcc = 0;
let inUpdraft = false;
function updatePlayerFx(dt: number) {
  const sp = player.speedXZ;
  if (player.gliding && sp > 5) {
    player.model.updateMatrixWorld();
    tipL.set(1.88, 2.35, -0.6); tipR.set(-1.88, 2.35, -0.6);
    player.model.localToWorld(tipL); player.model.localToWorld(tipR);
    const isNearStall = player.aeroLoad > AERO_STALL_THRESHOLD - 0.16;
    const isSweet = player.aeroLoad >= AERO_SWEET_MIN && player.aeroLoad <= AERO_SWEET_MAX;
    const isChord = player.chordTailwind > 0.18;
    const c = isNearStall
      ? '#ff6a33'
      : (isSweet || player.ringBoostT > 0 || player.chordTailwind > 1.05)
        ? '#ffe27a'
        : (player.skimFactor > 0.18 || isChord)
          ? '#98f8ff'
          : player.diving
            ? '#ffffff'
            : '#e8fbff';
    const sz = 0.22 + player.skimFactor * 0.18 + (isSweet || player.ringBoostT > 0 || isChord ? 0.12 : 0);
    const life = player.skimFactor > 0.18 || isSweet || isChord ? 0.65 : 0.55;
    sparkles.spawn(tipL.x, tipL.y, tipL.z, 0, 0.15, 0, c, sz, life);
    sparkles.spawn(tipR.x, tipR.y, tipR.z, 0, 0.15, 0, c, sz, life);
  }

  // Ground-effect ploughing spray directly beneath low-altitude skimming glider
  if (player.gliding && player.skimFactor > 0.2) {
    const g = world.ground(player.pos.x, player.pos.z, player.pos.y);
    const overWater = g < WATER_LEVEL;
    const sy = Math.max(g, WATER_LEVEL) + 0.14;
    const rx = Math.cos(player.facing), rz = -Math.sin(player.facing);
    kineticFxAcc += dt * (18 * player.skimFactor);
    while (kineticFxAcc >= 1) {
      kineticFxAcc -= 1;
      const side = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 1.1);
      if (overWater) {
        sparkles.spawn(
          player.pos.x + rx * side, sy, player.pos.z + rz * side,
          rx * side * 2.6, 1.4 + Math.random() * 1.4, rz * side * 2.6,
          '#d6f7ff', 0.42, 0.55, 7, 1.2,
        );
      } else {
        const col = curBiomeWeights[5] > 0.4 ? '#f0f7ff' : curBiomeWeights[2] > 0.4 ? '#d97b4c' : '#cde6a8';
        dust.spawn(
          player.pos.x + rx * side, sy, player.pos.z + rz * side,
          rx * side * 2.2, 0.9 + Math.random() * 1.0, rz * side * 2.2,
          col, 0.48, 0.5, 0.4, 2.2, 1.1,
        );
      }
    }
  } else if (player.surfKind !== 'none' && player.grounded) {
    // Snow powder plumes or rolling canyon red-sandstone scree while surfing steep slopes
    const isSnow = player.surfKind === 'snow';
    const col = isSnow ? '#f2f9ff' : '#d47146';
    kineticFxAcc += dt * (14 + sp * 0.9);
    while (kineticFxAcc >= 1) {
      kineticFxAcc -= 1;
      dust.spawn(
        player.pos.x + (Math.random() - 0.5) * 0.9,
        player.pos.y + 0.18,
        player.pos.z + (Math.random() - 0.5) * 0.9,
        -player.vel.x * 0.22 + (Math.random() - 0.5) * 2.2,
        1.1 + Math.random() * 1.6,
        -player.vel.z * 0.22 + (Math.random() - 0.5) * 2.2,
        col,
        isSnow ? 0.58 : 0.44,
        0.55 + Math.random() * 0.35,
        isSnow ? 1.8 : 11.5,
        1.8,
        isSnow ? 1.3 : 0.3,
      );
    }
  } else if (player.areteActive && player.grounded) {
    // Crisp wind wisps along triangular knife-edge ridges
    kineticFxAcc += dt * 16;
    while (kineticFxAcc >= 1) {
      kineticFxAcc -= 1;
      sparkles.spawn(
        player.pos.x, player.pos.y + 0.3, player.pos.z,
        (Math.random() - 0.5) * 1.4, 0.9, (Math.random() - 0.5) * 1.4,
        '#e6fbff', 0.28, 0.45,
      );
    }
  } else {
    kineticFxAcc = 0;
  }

  dustAcc += dt;
  if (player.sprinting && player.grounded && dustAcc > 0.09) {
    dustAcc = 0;
    dust.dust(feet(), 2, 1.2);
  } else if (player.swimming && sp > 1 && dustAcc > 0.18) {
    dustAcc = 0;
    sparkles.splash(tmpV.set(player.pos.x, WATER_LEVEL + 0.1, player.pos.z), 2, 1.5);
  }

  // Updraft cues
  const up = world.updraft(player.pos.x, player.pos.y + 1, player.pos.z);
  if (up > 0.05 && !inUpdraft) {
    inUpdraft = true;
    audio.playUpdraft();
    if (player.gliding && !tipsShown.has('updraft')) {
      tipsShown.add('updraft');
      save();
    }
  } else if (up <= 0.01) {
    inUpdraft = false;
  }

  // Morph touch jump / sprint buttons contextually so actions are self-evident
  const canOpenGlide = player.mode === 'air' && !player.stalled && player.airHeight > 2.0 && !player.exhausted && state === 'play';
  const isClimb = player.climbing && state === 'play';
  const isGlide = player.gliding && state === 'play';
  iconJump.hidden = canOpenGlide || isClimb;
  iconGlide.hidden = !canOpenGlide;
  iconLeap.hidden = !isClimb;
  btnJump.classList.toggle('glide-ready', canOpenGlide && player.airHeight > 5.0 && player.vel.y < -2);

  iconSprint.hidden = isGlide;
  iconDive.hidden = !isGlide;

  // Wordless floating action silhouette cue (first-time high fall or standing in updraft on foot)
  const fallingHigh = player.mode === 'air' && player.airHeight > 6 && player.vel.y < -3 && state === 'play';
  const showGlideCue = fallingHigh && !tipsShown.has('glide');
  const showUpdraftCue = !showGlideCue && inUpdraft && !player.gliding && !tipsShown.has('updraft') && state === 'play';
  if (showGlideCue && !glideCuePlayed) {
    glideCuePlayed = true;
    audio.playGlideCue();
  }
  if (!fallingHigh) glideCuePlayed = false;

  cueGlideSvg.hidden = !showGlideCue;
  cueUpdraftSvg.hidden = !showUpdraftCue;
  actionCueEl.classList.toggle('updraft', showUpdraftCue);
  actionCueEl.classList.toggle('show', showGlideCue || showUpdraftCue);
}

// ------------------------------------------------------------ Camera
const cameraRig = new CameraRig({
  terrain,
  camera: {
    setPosition: (x, y, z) => { camera.position.set(x, y, z); },
    lookAt: (x, y, z) => { camera.lookAt(x, y, z); },
    getFov: () => camera.fov,
    setFov: (fov) => { camera.fov = fov; camera.updateProjectionMatrix(); },
  },
  effects: {
    setSpeedlines: (opacity) => { speedlines.style.opacity = String(opacity); },
    onFirstLook: () => dismissOnboardHint(),
    onCinematicUpgrade: () => {
      audio.playUpgrade();
      triggerStaminaUpgradeVisual(false);
      sparkles.burst(new THREE.Vector3(player.pos.x, player.pos.y + 1.4, player.pos.z), 46, '#8dff9a', 7.5, 0.55, 1.4, 0.5);
    },
    onCinematicUpdraft: (u) => {
      audio.playUpdraft();
      for (let k = 0; k < 48; k++) {
        const a = Math.random() * Math.PI * 2;
        const rr = Math.random() * u.r * 0.9;
        sparkles.spawn(
          u.x + Math.cos(a) * rr,
          u.base + Math.random() * 14,
          u.z + Math.sin(a) * rr,
          -Math.sin(a) * 2.5,
          12 + Math.random() * 10,
          Math.cos(a) * 2.5,
          '#c6fbff',
          0.55 + Math.random() * 0.4,
          2.1,
          0,
          0.15,
        );
      }
    },
    onCinematicDone: () => openMap(true),
  },
});

const focusOverrideV = new THREE.Vector3();
function getFocusVec(): THREE.Vector3 {
  const ov = cameraRig.getOverridePos();
  return ov ? focusOverrideV.set(ov.x, ov.y, ov.z) : player.pos;
}

function stepCameraRig(dt: number) {
  const look = input.consumeLook();
  cameraRig.update(dt, {
    state,
    lookX: look.x,
    lookY: look.y,
    activeMoveInput: Math.hypot(input.move.x, input.move.y) > 0.12 || input.jump,
    player: {
      pos: player.pos,
      velY: player.vel.y,
      facing: player.facing,
      speedXZ: player.speedXZ,
      gliding: player.gliding,
      diving: player.diving,
      climbing: player.climbing,
      sprinting: player.sprinting,
    },
    emphasis: discovery.getCameraEmphasis(),
  });
}

// ------------------------------------------------------------ Audio environment query
function sampleWaterProximity(x: number, z: number): number {
  let minH = terrain.height(x, z);
  const R = 16;
  minH = Math.min(minH, terrain.height(x + R, z), terrain.height(x - R, z), terrain.height(x, z + R), terrain.height(x, z - R));
  return smoothstep(WATER_LEVEL + 9, WATER_LEVEL - 0.5, minH);
}

// ------------------------------------------------------------ Loop
let lastT = performance.now();
let saveTimer = 0;
const chest = new THREE.Vector3();
const titleBiomeWeights = new Float32Array([1, 0, 0, 0, 0, 0]);

const camFwdV = new THREE.Vector3();
const camRightV = new THREE.Vector3();
const orbsCtx: OrbsPlayerContext = {
  sprinting: false,
  gliding: false,
  diving: false,
  speedXZ: 0,
  camForward: camFwdV,
  camRight: camRightV,
  terrain,
  onShyStartle: (x, y, z) => {
    audio.playShyStartle();
    const p = tmpV.set(x, y, z);
    sparkles.burst(p, 18, '#ffb878', 5.5, 0.42, 0.7, 1.5);
    spawnPickupRipple(p, '#ffb878', 3.0);
  },
  onEchoPing: (pan, proximity, x, y, z) => {
    audio.playEchoPing(pan, proximity, discovery.currentBiome);
    // Subtle acoustic air shimmer without giving away a stared-at orb
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + elapsed;
      sparkles.spawn(
        x + Math.cos(a) * 0.8, y, z + Math.sin(a) * 0.8,
        Math.cos(a) * 1.4, 0.35, Math.sin(a) * 1.4,
        '#78ffe8', 0.28, 0.6, 0, 0.8,
      );
    }
  },
};

function getOrbsContext(): OrbsPlayerContext {
  camera.getWorldDirection(camFwdV);
  camRightV.crossVectors(camFwdV, camera.up).normalize();
  orbsCtx.sprinting = player.sprinting;
  orbsCtx.gliding = player.gliding;
  orbsCtx.diving = player.diving;
  orbsCtx.speedXZ = player.speedXZ;
  return orbsCtx;
}

function stepWorldResonance(dt: number, t: number, interactive: boolean) {
  const swooping = cameraRig.isIntroSwooping;
  if (interactive && !swooping) camera.getWorldDirection(camFwdV);
  worldResonance.step(dt, t, {
    player,
    interactive,
    introSwoop: swooping,
    lookDirX: camFwdV.x,
    lookDirZ: camFwdV.z,
  });
}

function frame() {
  const now = performance.now();
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  elapsed += dt;
  input.update();

  let moveSpeed = 0;
  let onStone = false;

  if (state === 'title') {
    cameraRig.updateTitle(elapsed);
  } else {
    if (state === 'play') {
      player.update(dt, input, cameraRig.yaw, world);
      gameMap.explore(player.pos.x, player.pos.z);
      moveSpeed = player.climbing
        ? Math.min(1, Math.hypot(input.move.x, input.move.y))
        : Math.min(1, player.speedXZ / 8.5);

      nearTower = null;
      if (player.grounded) {
        for (const t of towers) {
          const d = Math.hypot(player.pos.x - t.def.x, player.pos.z - t.def.z);
          if (d < 6.2) onStone = true;
          if (d < 6.0) { nearTower = t; break; }
        }
      }
      if (nearTower) {
        if (!nearTower.activated && lastNearShrineIdx !== nearTower.index) {
          audio.playShrineProximity();
        }
        lastNearShrineIdx = nearTower.index;
        setInteractIcon(nearTower.activated ? 'vista' : 'resonate');
        btnInteract.classList.toggle('revisit', nearTower.activated);
      } else {
        lastNearShrineIdx = -1;
      }
      btnInteract.hidden = !nearTower;
      if (input.action && nearTower) {
        if (!nearTower.activated) activate(nearTower);
        else startVista(nearTower);
      }
      if (input.map) openMap();
      runSightlineDiscovery(dt);
      stepDiscoverySystems(dt);

      chest.set(player.pos.x, player.pos.y + 1.0, player.pos.z);
      onOrbs(orbs.update(elapsed, dt, chest, true, getOrbsContext()));
      const courseProbe = cameraRig.isIntroSwooping ? FAR_POS : chest;
      for (const c of courses) onCourse(c, c.update(elapsed, dt, courseProbe, sparkles));
      tickReplayableCourses();
      stepWorldResonance(dt, elapsed, true);
      orbComboT -= dt;
      updatePlayerFx(dt);

      saveTimer += dt;
      if (saveTimer > 5) { saveTimer = 0; save(); }
    } else {
      chest.set(player.pos.x, player.pos.y + 1.0, player.pos.z);
      orbs.update(elapsed, dt, chest, false);
      for (const c of courses) c.update(elapsed, dt, FAR_POS);
      stepWorldResonance(dt, elapsed, false);
      actionCueEl.classList.remove('show');
      if (state === 'vista') {
        runSightlineDiscovery(dt);
        stepDiscoverySystems(dt);
        if (input.action || input.jump || Math.hypot(input.move.x, input.move.y) > 0.18) {
          exitVista();
        } else if (input.map) {
          openMap();
        }
      } else if (state === 'cinematic') {
        discovery.suspendFocus();
        cameraRig.stepCinematic(dt);
      } else if (state === 'map') {
        stepDiscoverySystems(dt);
        if (input.map) {
          closeMap();
        } else {
          if (mapAnimating) mapAnimating = gameMap.advance(dt);
          gameMap.stepView(dt);
          syncMapControls();
          gameMap.draw(mapCanvas, towers, elapsed, visitedBiomes, wonders, playerMapPose());
        }
      } else {
        stepDiscoverySystems(dt);
      }
    }
    stepCameraRig(dt);
    updateCompass();
    updateStamina(dt);
    updateTrialHud(dt);
  }

  // Smooth regional atmosphere blending (clear meadow baseline on title overview)
  const focusPos = getFocusVec();
  if (state === 'title') {
    updateBiomeAtmosphere(titleBiomeWeights, dt, false);
  } else {
    sampleBiomeWeights(focusPos.x, focusPos.z, curBiomeWeights);
    updateBiomeAtmosphere(curBiomeWeights, dt, false);
  }

  audio.update(dt, {
    altitude: state === 'title' ? 22 : player.pos.y,
    waterProximity: state === 'title' ? 0.25 : sampleWaterProximity(player.pos.x, player.pos.z),
    swimming: player.swimming,
    speed: moveSpeed,
    grounded: player.grounded,
    onStone,
    aerial: state === 'cinematic' || state === 'vista' || player.gliding,
    glide: player.gliding ? Math.max(0.08, Math.min(1, (player.speedXZ + Math.abs(player.vel.y)) / 22)) : 0,
    climbing: player.climbing,
    biomeIndex: state === 'title' ? 0 : discovery.currentBiome,
    nightFactor: celUniforms.uNightFactor.value,
  });

  updateCelTime(elapsed);

  // Advance day/night cycle naturally during gameplay (or glide smoothly on manual skip)
  if (timeGlide) {
    timeGlide.t += dt;
    const p = Math.min(1, timeGlide.t / timeGlide.dur);
    const e = p * p * (3 - 2 * p);
    timeOfDay = (timeGlide.from + timeGlide.delta * e) % 1;
    if (p >= 1) timeGlide = null;
    applyDayNight(timeOfDay);
  } else if (state !== 'title' && state !== 'map') {
    timeOfDay = (timeOfDay + dt / DAY_DURATION) % 1;
    applyDayNight(timeOfDay);
  }

  if (state === 'title') {
    updateSunShadow(0, 20, 0);
    grassField.group.visible = false;
    ambientMotes.points.visible = false;
  } else {
    updateSunShadow(focusPos.x, focusPos.y, focusPos.z);
    grassField.group.visible = true;
    grassField.update(focusPos);
    ambientMotes.points.visible = true;
    ambientMotes.update(focusPos, dt, curBiomeWeights);
  }

  towers.forEach((t) => t.update(elapsed, dt, focusPos, state === 'title'));
  wonders.forEach((w) => w.update(elapsed));
  updrafts.forEach((u) => u.update(elapsed, dt, sparkles, state === 'title' ? camera.position : player.pos));
  birdFlocks.update(elapsed);
  sparkles.update(dt);
  dust.update(dt);
  clouds.children.forEach((c) => {
    c.position.x += c.userData.speed * dt;
    if (c.position.x > 480) c.position.x = -480;
  });
  sky.position.copy(camera.position);
  input.clearPresses();
  ultraQuality.render(state === 'title' ? camera.position : focusPos);
  requestAnimationFrame(frame);
}

const ultraQuality = new UltraQualityPipeline({
  renderer,
  scene,
  camera,
  composer,
  bloomPass,
  terrain,
  waterMesh,
  grassField,
  ambientMotes,
  sky,
  clouds,
  aurora,
  karstCloudSea,
  setShadowConfig,
  isTitleState: () => state === 'title',
  getBiomeWeights: () => (state === 'title' ? titleBiomeWeights : curBiomeWeights),
});

function syncQualityUI(animate = false) {
  const isUltra = ultraQuality.isUltra();
  btnQuality.classList.toggle('ultra-on', isUltra);
  btnQuality.setAttribute('aria-pressed', isUltra ? 'true' : 'false');
  iconQualityStd.toggleAttribute('hidden', isUltra);
  iconQualityUltra.toggleAttribute('hidden', !isUltra);
  if (animate) {
    btnQuality.classList.remove('spin');
    void btnQuality.offsetWidth;
    btnQuality.classList.add('spin');
  }
}

function setQualityMode(mode: QualityMode, persist = true, animate = false) {
  ultraQuality.setMode(mode);
  if (persist) {
    try { localStorage.setItem(QUALITY_KEY, mode); } catch { /* ignore storage restrictions */ }
  }
  syncQualityUI(animate);
  resize();
}

function toggleQualityMode() {
  const next: QualityMode = ultraQuality.isUltra() ? 'standard' : 'ultra';
  setQualityMode(next, true, true);
}

function resolveInitialQuality(): QualityMode {
  const qParam = new URLSearchParams(window.location.search).get('quality');
  if (qParam === 'ultra' || qParam === 'standard') return qParam;
  try {
    return localStorage.getItem(QUALITY_KEY) === 'ultra' ? 'ultra' : 'standard';
  } catch {
    return 'standard';
  }
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  const pr = Math.min(window.devicePixelRatio || 1, ultraQuality.getDprCap());
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(pr);
  composer.setSize(w, h);
  bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
  camera.aspect = w / h;
  const fovBase = cameraRig.onResize(w, h);
  const ph = h * pr;
  sparkles.setViewport(ph, fovBase);
  dust.setViewport(ph, fovBase);
  ambientMotes.setViewport(ph, fovBase);
  ultraQuality.resize(w, h, pr, fovBase);
}
window.addEventListener('resize', resize);
setQualityMode(resolveInitialQuality(), false, false);

// ------------------------------------------------------------ Title
const existingSave = loadSave();
const btnReset = $('btn-reset');
const resetIdleIcon = btnReset.querySelector('.icon-reset-idle') as HTMLElement;
const resetConfirmIcon = btnReset.querySelector('.icon-reset-confirm') as HTMLElement;
btnReset.hidden = !existingSave;

// Subtle 6-crystal progress bar under the title emblem when returning with a save
if (existingSave) {
  const actSet = new Set(existingSave.activated ?? []);
  titleProgress.innerHTML = '';
  for (let i = 0; i < TOWER_DEFS.length; i++) {
    const pip = document.createElement('span');
    pip.className = actSet.has(i) ? 'tp-pip on' : 'tp-pip';
    titleProgress.appendChild(pip);
  }
  titleProgress.hidden = false;
}

function startGame() {
  const hadSave = !!loadSave();
  audio.unlock();
  applySave();
  updateCounter();

  // Capture title orbit camera for a smooth swoop down behind the player
  cameraRig.beginIntroSwoop(camera.position, player.pos);

  titleScreen.classList.add('leaving');
  window.setTimeout(() => { titleScreen.hidden = true; }, 650);
  hud.hidden = false;
  state = 'play';
  wakeHud(5000);

  if (!hadSave) {
    onboardShowTimer = window.setTimeout(() => {
      if (state === 'play' && !onboardHint.classList.contains('gone')) {
        onboardHint.classList.add('show');
      }
    }, 900);
  } else {
    onboardHint.classList.add('gone');
  }
}

$('btn-start').addEventListener('click', startGame);

// 2-step safe wordless reset (1st tap arms red checkmark for 3.5s; 2nd tap clears save)
let resetArmed = false;
let resetArmTimer = 0;
function disarmReset() {
  resetArmed = false;
  clearTimeout(resetArmTimer);
  btnReset.classList.remove('armed');
  resetIdleIcon.hidden = false;
  resetConfirmIcon.hidden = true;
}
btnReset.addEventListener('click', () => {
  if (!resetArmed) {
    resetArmed = true;
    btnReset.classList.add('armed');
    resetIdleIcon.hidden = true;
    resetConfirmIcon.hidden = false;
    resetArmTimer = window.setTimeout(disarmReset, 3500);
    return;
  }
  disarmReset();
  localStorage.removeItem(SAVE_KEY);
  allDoneShown = false;
  everythingShown = false;
  startGame();
});

window.addEventListener('keydown', (e) => {
  if (state !== 'title') audio.unlock();
  if (e.code === 'KeyT' && !e.repeat && (state === 'play' || state === 'vista')) {
    cycleTimeOfDay();
  } else if (e.code === 'KeyQ' && !e.repeat && (state === 'play' || state === 'vista')) {
    toggleQualityMode();
  } else if (e.code === 'Escape' && state === 'map') {
    closeMap();
  }
}, { passive: true });

frame();

if (import.meta.env.DEV) {
  const devGame: DevGame = {
    player, towers, wonders, terrain, gameMap, activate, startVista, openMap, closeMap, audio, orbs, updrafts, courses,
    birdFlocks, echoButterfly, echoForge, wonderRewards, world,
    camera, BIOMES, visitedBiomes, capturedMoments,
    getPoiFocus: () => {
      const e = discovery.getCameraEmphasis();
      return { focus: e.poiFocus, kind: e.poiKind };
    },
    getFov: () => camera.fov,
    getBaseFov: () => cameraRig.baseFov,
    getQuality: () => ultraQuality.getMode(),
    setQuality: (mode: QualityMode) => setQualityMode(mode, false, false),
    setYaw: (y: number) => { cameraRig.setYaw(y); },
    setPitch: (p: number) => { cameraRig.setPitch(p); },
    setTime: (tod: number) => { timeGlide = null; timeOfDay = ((tod % 1) + 1) % 1; applyDayNight(timeOfDay); },
    setCamOverride: (pos: [number, number, number] | null, look?: [number, number, number]) => {
      cameraRig.setOverride(pos, look);
      if (pos && look) {
        sampleBiomeWeights(pos[0], pos[2], curBiomeWeights);
        updateBiomeAtmosphere(curBiomeWeights, 1, true);
      }
    },
    snapAt: (x: number, z: number, yaw: number, pitch: number, tod: number) => {
      const h = Math.max(world.ground(x, z, 0), WATER_LEVEL);
      player.place(x, h, z);
      cameraRig.snap(x, h, z, yaw, pitch);
      stepCameraRig(1 / 60);
      camera.updateMatrixWorld();
      timeGlide = null;
      timeOfDay = ((tod % 1) + 1) % 1;
      applyDayNight(timeOfDay);
      sampleBiomeWeights(x, z, curBiomeWeights);
      updateBiomeAtmosphere(curBiomeWeights, 1, true);
    },
    /** Deterministically run sightline discovery (dev testing only). */
    stepDiscovery: (dt = 0.3) => {
      if (state === 'play' || state === 'vista') {
        stepCameraRig(1 / 60);
        camera.updateMatrixWorld();
        runSightlineDiscovery(dt, true);
      }
      return towers.map((t) => t.discovered);
    },
    getState: () => state,
    /** Deterministically step the player (dev testing only). */
    sim: (n: number, mx: number, my: number, jumpAt = -1, sprint = false) => {
      const log: string[] = [];
      for (let i = 0; i < n; i++) {
        elapsed += 1 / 60;
        player.update(1 / 60, { move: { x: mx, y: my }, jump: i === jumpAt, sprint }, cameraRig.yaw, world);
        gameMap.explore(player.pos.x, player.pos.z);
        chest.set(player.pos.x, player.pos.y + 1.0, player.pos.z);
        for (const c of courses) { const ev = c.update(elapsed, 1 / 60, chest, sparkles); if (ev) log.push(`${c.name}:${ev.type}${ev.index}`); }
        const got = orbs.update(elapsed, 1 / 60, chest, true, getOrbsContext());
        if (got.length) log.push(`orb${got.join(',')}`);
        birdFlocks.update(elapsed);
        stepWorldResonance(1 / 60, elapsed, true);
        runSightlineDiscovery(1 / 60);
      }
      return { mode: player.mode, pos: player.pos.toArray().map((v) => +v.toFixed(2)), st: +player.stamina.toFixed(1), ex: player.exhausted, log };
    },
    /** Deterministically step region tracking, POI focus, moments, collectibles, compass, camera, and map view (dev testing only). */
    stepSystems: (n: number, dt = 1 / 60) => {
      for (let i = 0; i < n; i++) {
        elapsed += dt;
        if (state === 'play') {
          chest.set(player.pos.x, player.pos.y + 1.0, player.pos.z);
          orbs.update(elapsed, dt, chest, false, getOrbsContext());
          const courseProbe = cameraRig.isIntroSwooping ? FAR_POS : chest;
          for (const c of courses) onCourse(c, c.update(elapsed, dt, courseProbe, sparkles));
          birdFlocks.update(elapsed);
          stepWorldResonance(dt, elapsed, true);
          stepDiscoverySystems(dt);
          stepCameraRig(dt);
          updateCompass();
        } else if (state === 'map') {
          gameMap.stepView(dt);
          syncMapControls();
          gameMap.draw(mapCanvas, towers, elapsed, visitedBiomes, wonders, playerMapPose());
        }
      }
    },
  };
  window.__game = devGame;
}
