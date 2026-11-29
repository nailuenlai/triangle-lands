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
import { GameMap } from './map';
import { MapController, bindMapDom } from './map-controller';
import { NatureAudio } from './audio';
import { Particles, AmbientMotes } from './fx';
import { createWilds, RingCourse, type CourseEvent, type OrbsPlayerContext } from './collectibles';
import { updateCelTime, updateDayNight, updateBiomeAtmosphere, celUniforms, DAY_PRESETS } from './cel';
import { BIOMES, BIOME_COUNT, sampleBiomeWeights } from './biomes';
import { WONDER_DEFS, Wonder } from './landmarks';
import { EchoButterfly, EchoForge } from './echo-flight';
import { WorldResonance } from './world-resonance';
import { DiscoveryDirector, MOMENT_DEFS } from './discovery';
import { CameraRig } from './camera-rig';
import { SaveStore, computeStaminaMax, type SaveWorldPorts } from './save-store';
import { CompassHud } from './compass';
import { WordlessHud } from './hud';
import { UltraQualityPipeline, type QualityMode } from './ultra-quality';
import type { DevGame, GameState } from './dev-harness';

// ------------------------------------------------------------ DOM & HUD
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('scene');
const titleScreen = $('title-screen');
const titleProgress = $('title-progress');
const mapOverlay = $('map-overlay');
const mapCanvas = $<HTMLCanvasElement>('map-canvas');
const btnMapLocate = $<HTMLButtonElement>('btn-map-locate');
const btnMapZoomIn = $<HTMLButtonElement>('btn-map-zoom-in');
const btnMapZoomOut = $<HTMLButtonElement>('btn-map-zoom-out');

let state: GameState = 'title';
const hud = new WordlessHud({ isPlaying: () => state === 'play' });

// ------------------------------------------------------------ Save & Settings
const saveStore = new SaveStore();
const audio = new NatureAudio(saveStore.isMuted());
hud.syncAudio(audio.muted);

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

function applyDayNight(tod: number) {
  const dn = updateDayNight(tod);
  sunDir.copy(dn.lightDir);
  hemi.color.copy(dn.hemiSky);
  hemi.groundColor.copy(dn.hemiGround);
  hemi.intensity = dn.hemiIntensity;
  bloomPass.strength = dn.bloomStrength;
  hud.syncTimePhase(dn.phase);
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
input.bindButton(hud.btnJump, () => { audio.unlock(); input.jump = true; });
input.bindHold(hud.btnSprint, () => audio.unlock());
input.bindButton(hud.btnInteract, () => { audio.unlock(); input.action = true; });
input.bindButton(hud.btnMap, () => { audio.unlock(); input.map = true; });

function cycleTimeOfDay() {
  timePresetIdx = (timePresetIdx + 1) % DAY_PRESETS.length;
  const preset = DAY_PRESETS[timePresetIdx];
  const delta = ((preset.t - timeOfDay) % 1 + 1) % 1;
  timeGlide = { from: timeOfDay, delta: delta < 0.02 ? delta + 1 : delta, t: 0, dur: 1.5 };
  hud.syncTimePhase(preset.phase);
  audio.playTimeShift(preset.phase);
}
input.bindButton(hud.btnQuality, () => {
  audio.unlock();
  toggleQualityMode();
});
input.bindButton(hud.btnTime, () => {
  audio.unlock();
  if (state === 'play' || state === 'vista') cycleTimeOfDay();
});
input.bindButton(hud.btnAudio, () => {
  const m = audio.toggleMute();
  saveStore.setMuted(m);
  hud.syncAudio(m);
});
input.onFirstMove = () => {
  audio.unlock();
  hud.dismissOnboardHint();
};
document.body.classList.toggle('touch', isTouch);

// ------------------------------------------------------------ State
let nearTower: Tower | null = null;
let lastNearShrineIdx = -1;
let elapsed = 0;
let allDoneShown = false;
let everythingShown = false;
const tipsShown = new Set<string>();
const curBiomeWeights = new Float32Array(BIOME_COUNT);

// ------------------------------------------------------------ Screen-space projection & counters
const projV = new THREE.Vector3();
const headPos = new THREE.Vector3();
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
  if (s.ok) hud.spawnPickupRipple(s.x, s.y, color, scale);
}

function updateCounter() {
  hud.updateCounters(towers.filter((t) => t.activated).length, towers.length, orbs.count, orbs.total);
}

// ------------------------------------------------------------ Progress & Save
function staminaMaxFor() {
  return computeStaminaMax(towers.filter((t) => t.activated).length, orbs.count);
}

function getSaveWorldPorts(): SaveWorldPorts {
  return {
    terrain,
    sampleGround: (x, z) => world.ground(x, z, 0),
    revealRadius: REVEAL_RADIUS,
    shrines: towers,
    wonders,
    updrafts,
    orbs,
    courses,
    tipsShown,
    map: gameMap,
    player,
    discovery,
    resonance: worldResonance,
    camera: cameraRig,
    onResetTransient: () => {
      courseDoneAt.clear();
      activeCourse = null;
      orbCombo = 0;
      orbComboT = 0;
    },
    onHydrated: (x, z) => {
      sampleBiomeWeights(x, z, curBiomeWeights);
      updateBiomeAtmosphere(curBiomeWeights, 1, true);
    },
  };
}

function applySave() {
  return saveStore.hydrateWorld(getSaveWorldPorts());
}

function save() {
  saveStore.saveWorld(getSaveWorldPorts());
}

// ------------------------------------------------------------ Compass (Wordless Geometric)
const compass = new CompassHud(hud.compassStrip, {
  shrines: towers,
  trials: courses,
  getPins: () => gameMap.getPins(),
  maxPins: GameMap.MAX_PINS,
});
function updateCompass() {
  compass.update(player.pos.x, player.pos.z, cameraRig.yaw);
}

// ------------------------------------------------------------ Map overlay
function playerMapPose() {
  return {
    x: player.pos.x,
    z: player.pos.z,
    facing: player.facing,
    camYaw: cameraRig.yaw,
  };
}

const mapController = new MapController({
  map: {
    minZoom: GameMap.MIN_ZOOM,
    maxZoom: GameMap.MAX_ZOOM,
    regionalZoom: GameMap.REGIONAL_ZOOM,
    getView: () => gameMap.getView(),
    getTargetView: () => gameMap.getTargetView(),
    isZoomed: () => gameMap.isZoomed(),
    resetView: (immediate) => gameMap.resetView(immediate),
    zoomStepIn: (x, z) => gameMap.zoomStepIn(x, z),
    zoomStepOut: () => gameMap.zoomStepOut(),
    toggleLocate: (x, z) => gameMap.toggleLocate(x, z),
    panByCanvasDelta: (dx, dy) => gameMap.panByCanvasDelta(mapCanvas, dx, dy),
    zoomAroundClientPoint: (cx, cy, nextZoom, immediate) =>
      gameMap.zoomAroundClientPoint(mapCanvas, cx, cy, nextZoom, immediate),
    togglePinAtClient: (cx, cy) => gameMap.togglePinAtClient(mapCanvas, cx, cy),
    advance: (dt) => gameMap.advance(dt),
    finishReveals: () => gameMap.finishReveals(),
    stepView: (dt) => gameMap.stepView(dt),
  },
  ui: {
    setControlsState: (zoomInDisabled, zoomOutDisabled, locateActive) => {
      btnMapZoomIn.disabled = zoomInDisabled;
      btnMapZoomOut.disabled = zoomOutDisabled;
      btnMapLocate.classList.toggle('active', locateActive);
    },
    setStats: (s) => {
      $('ms-tower').textContent = `${s.towersActivated}/${s.towersTotal}`;
      $('ms-orb').textContent = `${s.orbsCollected}/${s.orbsTotal}`;
      $('ms-wonder').textContent = `${s.wondersDiscovered}/${s.wondersTotal}`;
      $('ms-moment').textContent = `${s.momentsCaptured}/${s.momentsTotal}`;
      $('ms-trial').textContent = `${s.trialsCompleted}/${s.trialsTotal}`;
    },
    setPanning: (active) => { mapCanvas.classList.toggle('panning', active); },
    showOverlay: () => {
      mapOverlay.hidden = false;
      void mapOverlay.offsetWidth;
      mapOverlay.classList.add('open');
    },
    startCloseOverlay: () => { mapOverlay.classList.remove('open'); },
    hideOverlay: () => { mapOverlay.hidden = true; },
  },
  callbacks: {
    isOpen: () => state === 'map',
    getExplorerXZ: () => ({ x: player.pos.x, z: player.pos.z }),
    getElapsed: () => elapsed,
    getStats: () => ({
      towersActivated: towers.filter((t) => t.activated).length,
      towersTotal: towers.length,
      orbsCollected: orbs.count,
      orbsTotal: orbs.total,
      wondersDiscovered: wonders.filter((x) => x.discovered).length,
      wondersTotal: wonders.length,
      momentsCaptured: capturedMoments.size,
      momentsTotal: MOMENT_DEFS.length,
      trialsCompleted: courses.filter((c) => c.done || c.everDone).length,
      trialsTotal: courses.length,
    }),
    draw: (t) => gameMap.draw(mapCanvas, towers, t, visitedBiomes, wonders, playerMapPose()),
    onOpen: () => {
      state = 'map';
      discovery.suspendFocus();
      audio.playMap(true);
    },
    onClose: () => {
      audio.playMap(false);
      state = 'play';
      cameraRig.resetFollowTargets();
      hud.wake(4200);
      if (towers.every((t) => t.activated) && !allDoneShown) {
        allDoneShown = true;
        audio.playAllDone();
        hud.pingTowerPill();
        const p = new THREE.Vector3(player.pos.x, player.pos.y + 1.8, player.pos.z);
        sparkles.burst(p, 90, '#ffe27a', 12, 0.75, 2.2, 0.5);
        sparkles.burst(p, 55, '#7ff0ff', 10, 0.65, 2.0, 0.2);
      }
    },
    onPinToggled: (placed) => {
      audio.unlock();
      audio.playPinDrop(placed);
      updateCompass();
      save();
    },
  },
});

bindMapDom(
  mapController,
  {
    overlay: mapOverlay,
    canvas: mapCanvas,
    btnClose: $('btn-map-close'),
    btnZoomIn: btnMapZoomIn,
    btnZoomOut: btnMapZoomOut,
    btnLocate: btnMapLocate,
  },
  (el, fn) => input.bindButton(el, fn),
  () => state === 'map',
);

function openMap(animate = false) {
  mapController.open(animate);
}

function closeMap() {
  mapController.close();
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
      compass.pingShrine(shrineIndex);
      hud.wake(4200);
      save();
    },
    onWonderDiscovered: (_wonderId, x, y, z) => {
      audio.playWonderDiscover();
      hud.triggerLetterbox(3900);
      discoveryPtV.set(x, y, z);
      sparkles.burst(discoveryPtV, 65, '#ffe27a', 11, 0.8, 1.8, 0.4);
      spawnPickupRipple(discoveryPtV, '#ff7d63', 5.2);
      const sc = toScreen(discoveryPtV);
      if (sc.ok) {
        hud.spawnFlyMotes(sc.x, sc.y, 'map', '#ef6a52', {
          count: 1,
          star: true,
          dur: 860,
          onArrive: () => hud.pingMapButton('ping-red'),
        });
      } else {
        hud.pingMapButton('ping-red');
      }
      save();
    },
    onMomentCaptured: (_momentId, x, y, z) => {
      audio.playMomentCapture();
      hud.flashMoment();
      discoveryPtV.set(x, y, z);
      sparkles.burst(discoveryPtV, 55, '#ffe8a3', 8, 0.65, 1.8, -0.4);
      hud.spawnFlyMotes(window.innerWidth * 0.5, window.innerHeight * 0.44, 'map', '#ffe27a', {
        count: 3,
        star: true,
        dur: 820,
        onArrive: () => hud.pingMapButton('ping-gold'),
      });
      save();
    },
    setPoiVisual: (focus, color) => hud.setPoiVisual(focus, color),
    setMomentDwell: (progress, alignment) => {
      hud.setMomentDwell(progress);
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
  hud.wake(6000);
  hud.pingTowerPill();
  save();
  hud.setInteractButton(false);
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
  hud.setInteractButton(true, 'return', true);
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
    hud.hideActionCue();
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
    hud.forceShowStamina(0.85);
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

    hud.wake(5000);
    const n = orbs.count;
    const upgraded = n % 5 === 0;
    const sc = toScreen(p);
    if (sc.ok) {
      hud.spawnFlyMotes(sc.x, sc.y, 'orb', '#ffe27a', {
        count: Math.min(4, 1 + Math.floor(orbCombo / 2)),
        dur: 540,
        onArrive: () => hud.pingOrbPill(upgraded),
      });
    } else {
      hud.pingOrbPill(upgraded);
    }

    updateCounter();
    if (upgraded) {
      hud.updateOrbRing(orbs.count, true);
      player.staminaMax = staminaMaxFor();
      player.stamina = player.staminaMax;
      player.exhausted = false;
      window.setTimeout(() => {
        audio.playUpgrade();
        hud.triggerStaminaUpgrade(true);
        sparkles.burst(new THREE.Vector3(player.pos.x, player.pos.y + 1.3, player.pos.z), 54, '#8dff9a', 9, 0.6, 1.4, 1);
      }, 260);
      window.setTimeout(() => hud.updateOrbRing(orbs.count, false), 1200);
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
    hud.resetTrialTick();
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
    hud.wake(5000);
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

function checkEverything() {
  if (everythingShown) return;
  if (orbs.count === orbs.total && courses.every((c) => c.done || c.everDone) && towers.every((t) => t.activated)) {
    everythingShown = true;
    window.setTimeout(() => {
      audio.playAllDone();
      hud.wake(7000);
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

  // Morph touch jump / sprint buttons contextually and surface first-time wordless action silhouettes
  hud.updateActionControls(
    {
      playing: state === 'play',
      mode: player.mode,
      stalled: player.stalled,
      airHeight: player.airHeight,
      velY: player.vel.y,
      exhausted: player.exhausted,
      climbing: player.climbing,
      gliding: player.gliding,
      inUpdraft,
      glideTipShown: tipsShown.has('glide'),
      updraftTipShown: tipsShown.has('updraft'),
    },
    () => audio.playGlideCue(),
  );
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
    setSpeedlines: (opacity) => hud.setSpeedlines(opacity),
    onFirstLook: () => hud.dismissOnboardHint(),
    onCinematicUpgrade: () => {
      audio.playUpgrade();
      hud.triggerStaminaUpgrade(false);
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
        hud.setInteractButton(true, nearTower.activated ? 'vista' : 'resonate', nearTower.activated);
      } else {
        lastNearShrineIdx = -1;
        hud.setInteractButton(false);
      }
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
      hud.hideActionCue();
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
          mapController.step(dt, elapsed);
        }
      } else {
        stepDiscoverySystems(dt);
      }
    }
    stepCameraRig(dt);
    updateCompass();
    hud.updateStamina(dt, state, player, () => toScreen(headPos.set(player.pos.x, player.pos.y + 1.6, player.pos.z)));
    hud.updateTrial(
      dt,
      state === 'play',
      activeCourse
        ? {
            id: activeCourse.id,
            ringsCount: activeCourse.rings.length,
            next: activeCourse.next,
            timer: activeCourse.timer,
            window: RingCourse.WINDOW,
          }
        : null,
      (fast) => audio.playTrialTick(fast),
    );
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

function setQualityMode(mode: QualityMode, persist = true, animate = false) {
  ultraQuality.setMode(mode);
  if (persist) saveStore.setQuality(mode);
  hud.syncQuality(ultraQuality.isUltra(), animate);
  resize();
}

function toggleQualityMode() {
  const next: QualityMode = ultraQuality.isUltra() ? 'standard' : 'ultra';
  setQualityMode(next, true, true);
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
setQualityMode(saveStore.resolveQuality(window.location.search), false, false);

// ------------------------------------------------------------ Title
const existingSave = saveStore.load();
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
  audio.unlock();
  const hadSave = Boolean(applySave());
  updateCounter();

  // Capture title orbit camera for a smooth swoop down behind the player
  cameraRig.beginIntroSwoop(camera.position, player.pos);

  titleScreen.classList.add('leaving');
  window.setTimeout(() => { titleScreen.hidden = true; }, 650);
  hud.show();
  state = 'play';
  hud.wake(5000);
  hud.scheduleOnboardHint(hadSave);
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
  saveStore.clear();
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
          mapController.step(dt, elapsed);
        }
      }
    },
  };
  window.__game = devGame;
}
