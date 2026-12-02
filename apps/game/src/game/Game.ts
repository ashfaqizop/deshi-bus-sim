import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { BusVehicle, LOCAL_BUS } from '@deshi/sim';
import { BusModel } from '../render/BusModel';
import { Environment } from '../render/Environment';
import { loadLiveryFonts } from '../render/Livery';
import { TestTrack } from '../world/TestTrack';
import { CityWorld } from '../world/city/CityWorld';
import type { GameWorld, Pose } from '../world/World';
import { LoadingOverlay } from '../ui/Menu';
import { BigMap } from '../ui/BigMap';
import { CAMERA_NAMES, CameraRig } from '../camera/CameraRig';
import { Input, type GameAction } from '../input/Input';
import { WheelCalibration } from '../input/WheelCalibration';
import { BusAudio } from '../audio/BusAudio';
import { Hud } from '../ui/Hud';
import { bnFixed } from '../ui/bn';
import type { Profile } from '../net/supabase';
import { isTauri } from '@tauri-apps/api/core';

const STEP = 1 / 120;
const MAX_STEPS = 12;

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.1, 5000);
  private world!: RAPIER.World;
  private bus!: BusVehicle;
  private model!: BusModel;
  private gameWorld: GameWorld | null = null;
  private loading = false;
  private roadTimer = 0;
  private bigMap = new BigMap();
  /** Breadcrumb trail (x, z pairs) of where the bus has driven in this world. */
  private trail: number[] = [];
  private env: Environment;
  private rig: CameraRig;
  private input = new Input();
  private audio = new BusAudio();
  private hud: Hud;
  private calib: WheelCalibration;

  private acc = 0;
  private last = performance.now();
  private paused = true;
  private debug = false;
  private debugTimer = 0;
  private fps = 60;
  private prevPos = new THREE.Vector3();
  private prevRot = new THREE.Quaternion();
  private curPos = new THREE.Vector3();
  private curRot = new THREE.Quaternion();
  private renderPos = new THREE.Vector3();
  private renderRot = new THREE.Quaternion();
  private lastGear = 1;
  private parkWarn = 0;
  private bump = 0;

  private constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    // Logarithmic depth: a city has thin layers (ground, areas, roads) seen from far away — no flicker.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.82;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.env = new Environment(this.scene, this.renderer);
    this.rig = new CameraRig(this.camera, canvas);
    this.hud = new Hud(ui);
    this.calib = new WheelCalibration(this.input, ui, (msg) => this.hud.toast(msg, 3.5));
    this.hud.onStart(() => this.resume());
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  static async create(canvas: HTMLCanvasElement, ui: HTMLElement) {
    await Promise.all([RAPIER.init(), loadLiveryFonts()]);
    const g = new Game(canvas, ui);
    g.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    g.world.timestep = STEP;
    // The bus waits in the air until a world is loaded under it.
    g.bus = new BusVehicle(RAPIER, g.world, LOCAL_BUS, { x: 0, y: 50, z: 0 }, 0);
    g.model = new BusModel(g.bus, 0);
    g.scene.add(g.model.root);
    g.snapshot();
    g.prevPos.copy(g.curPos);
    g.prevRot.copy(g.curRot);
    requestAnimationFrame((t) => g.frame(t));
    return g;
  }

  /** City spawn list (for the menu) — available after loadWorld('city'). */
  get citySpawns() { return this.gameWorld instanceof CityWorld ? this.gameWorld.spawns : []; }
  get cityName() { return this.gameWorld instanceof CityWorld ? this.gameWorld.nameBn : undefined; }

  /**
   * Load a world and place the bus at a start point. 'city' falls back to the proving ground
   * if the map has not been generated.
   */
  async loadWorld(kind: 'city' | 'test', spawnId?: string, showOverlay = true) {
    this.loading = true;
    this.paused = true;
    const overlay = showOverlay ? new LoadingOverlay(kind === 'city' ? 'ঢাকার রাস্তা লোড হচ্ছে…' : 'পরীক্ষা মাঠ তৈরি হচ্ছে…') : null;
    let w: GameWorld | null = this.gameWorld;
    const want = kind === 'city' ? 'dhaka-core' : 'proving-ground';
    if (!w || w.id !== want) {
      this.gameWorld?.dispose();
      this.gameWorld = null;
      w = kind === 'city' ? await CityWorld.load(RAPIER, this.world, this.scene, 'dhaka-core') : null;
      if (!w) w = new TestTrack(RAPIER, this.world, this.scene);
      this.gameWorld = w;
    }
    const pose = w.spawn(spawnId);
    await w.prepare(pose.x, pose.z, (f) => overlay?.progress(f));
    this.scene.fog = new THREE.Fog(0xb9c2c8, w.fog[0], w.fog[1]);
    this.placeBus(pose);
    this.trail = [];
    this.bigMap.reset();
    this.hud.setCredit(w instanceof CityWorld ? w.manifest.credits.join(' • ') : '');
    this.hud.setWorldName(w instanceof CityWorld ? w.nameBn.split('—')[0].trim() : 'পরীক্ষা মাঠ');
    overlay?.close();
    this.loading = false;
  }

  private placeBus(p: Pose) {
    this.bus.reset({ x: p.x, y: p.y, z: p.z }, p.yaw);
    this.bus.parkingBrake = true;
    // Let the bus settle onto its springs before the player sees it.
    for (let i = 0; i < 240; i++) { this.bus.step(STEP, { throttle: 0, brake: 0, steer: 0, device: 'keyboard', handbrake: false }); this.world.step(); }
    this.snapshot();
    this.prevPos.copy(this.curPos);
    this.prevRot.copy(this.curRot);
    this.acc = 0;
  }

  // ---- Dev-only map QA hook (tools/mapqa-shots.mjs). Fixed camera; bus parked out of sight. ----
  private qaCam: { pos: THREE.Vector3; look: THREE.Vector3; fov: number } | null = null;
  /** Load tiles around (x, z) and aim a fixed camera. view: 'top' (aerial ~70°) or 'street' (eye height, from `yaw` side). */
  async qaGoto(x: number, z: number, view: 'top' | 'street' | 'deck', yaw = 0) {
    const w = this.gameWorld;
    if (!w) throw new Error('no world');
    await w.prepare(x, z);
    if (view === 'deck') { // chase-cam height on the highest road here (flyover / expressway deck)
      const p = w.roadPose(x, 60, z);
      if (p) {
        const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
        this.bus.reset({ x, y: -500, z }, 0); this.bus.body.setEnabled(false);
        this.snapshot(); this.prevPos.copy(this.curPos); this.prevRot.copy(this.curRot);
        this.qaCam = { pos: new THREE.Vector3(p.x - fx * 14, p.y + 3, p.z - fz * 14), look: new THREE.Vector3(p.x + fx * 25, p.y - 0.5, p.z + fz * 25), fov: 60 };
        for (let i = 0; i < 20; i++) { w.update(0.05, x, p.y, z); await new Promise((r) => requestAnimationFrame(r)); }
        return;
      }
    }
    const road = w.roadPose(x, 1, z);
    const gy = road ? road.y - this.bus.spec.comHeight : 0;
    this.bus.reset({ x, y: -500, z }, 0); // park the bus far below so it never blocks the view
    this.bus.body.setEnabled(false);
    this.snapshot(); this.prevPos.copy(this.curPos); this.prevRot.copy(this.curRot); // streaming follows renderPos
    const look = new THREE.Vector3(x, gy + 1, z);
    const pos = view === 'top'
      ? new THREE.Vector3(x + Math.sin(yaw) * 35, gy + 95, z + Math.cos(yaw) * 35)
      : new THREE.Vector3(x + Math.sin(yaw) * 28, gy + 2.2, z + Math.cos(yaw) * 28);
    this.qaCam = { pos, look, fov: view === 'top' ? 55 : 70 };
    // Let streaming + the build budget settle for a few frames.
    for (let i = 0; i < 20; i++) { w.update(0.05, x, gy, z); await new Promise((r) => requestAnimationFrame(r)); }
  }

  /** Show the controls/help card (game stays paused until the player starts). */
  showHelp() { this.hud.setHelp(true); this.paused = true; }
  setProfile(p: Profile | null, onLogout?: () => void) { this.hud.setProfile(p, onLogout); }
  toast(msg: string, seconds?: number) { this.hud.toast(msg, seconds); }
  /** Block gameplay keys (e.g. while a login form is open). */
  set inputCaptured(v: boolean) { this.input.captured = v; }

  private async toggleFullscreen() {
    try {
      if (isTauri()) {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const w = getCurrentWindow();
        await w.setFullscreen(!(await w.isFullscreen()));
      } else if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (e) {
      console.warn('fullscreen failed', e);
    }
  }

  private resume() {
    if (this.loading) return;
    this.paused = false;
    this.hud.flashRoadName();
    this.audio.start();
    this.renderer.domElement.focus();
  }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private snapshot() {
    const t = this.bus.body.translation(), q = this.bus.body.rotation();
    this.curPos.set(t.x, t.y, t.z);
    this.curRot.set(q.x, q.y, q.z, q.w);
  }

  private handle(a: GameAction) {
    const bus = this.bus, dtr = bus.drivetrain, hud = this.hud;
    switch (a) {
      case 'help':
        hud.setHelp(!hud.helpVisible);
        if (hud.helpVisible) this.paused = true; else this.resume();
        break;
      case 'shiftUp':
      case 'shiftDown':
        if (dtr.mode === 'auto') { dtr.mode = 'manual'; hud.toast('ম্যানুয়াল গিয়ার (T = স্বয়ংক্রিয়)'); }
        if (a === 'shiftUp') dtr.shiftUp(); else dtr.shiftDown();
        break;
      case 'toggleGearMode':
        dtr.mode = dtr.mode === 'auto' ? 'manual' : 'auto';
        hud.toast(dtr.mode === 'auto' ? 'স্বয়ংক্রিয় গিয়ার' : 'ম্যানুয়াল গিয়ার — E / Q দিয়ে গিয়ার বদলান');
        break;
      case 'camera':
        this.rig.next();
        hud.toast(CAMERA_NAMES[this.rig.mode], 1.5);
        break;
      case 'parkingBrake':
        bus.parkingBrake = !bus.parkingBrake;
        this.audio.airHiss(1);
        hud.toast(bus.parkingBrake ? 'পার্কিং ব্রেক চালু' : 'পার্কিং ব্রেক ছাড়া হয়েছে', 1.5);
        break;
      case 'engine':
        dtr.toggleEngine();
        hud.toast(dtr.engineOn ? 'ইঞ্জিন বন্ধ' : 'ইঞ্জিন চালু হচ্ছে…', 1.5);
        break;
      case 'reset': this.resetBus(); break;
      case 'mute': hud.toast(this.audio.toggleMute() ? 'শব্দ বন্ধ' : 'শব্দ চালু', 1.2); break;
      case 'debug': this.debug = !this.debug; if (!this.debug) hud.setDebug(null); break;
      case 'calibrate': this.calib.start(); break;
      case 'fullscreen': void this.toggleFullscreen(); break;
      case 'map': if (this.gameWorld) { const w = this.gameWorld; void this.bigMap.toggle(() => w.overview()); } break;
    }
  }

  /** Put the bus back on its wheels: on the nearest road lane in the city, in place elsewhere. */
  private resetBus() {
    const p = this.bus.position;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.curRot);
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    if (this.gameWorld instanceof CityWorld) this.gameWorld.lastYaw = yaw;
    let pose = this.gameWorld?.roadPose(p.x, p.y, p.z) ?? null;
    if (!pose) {
      const far = !this.gameWorld || p.y < -20;
      if (far && this.gameWorld) pose = this.gameWorld.spawn();
      else {
        const hit = this.world.castRay(new RAPIER.Ray({ x: p.x, y: 80, z: p.z }, { x: 0, y: -1, z: 0 }), 200, true, undefined, undefined, undefined, this.bus.body);
        const ground = hit ? 80 - hit.timeOfImpact : 0;
        pose = { x: p.x, y: ground + this.bus.spec.comHeight + 0.4, z: p.z, yaw };
      }
    }
    this.bus.reset({ x: pose.x, y: pose.y, z: pose.z }, pose.yaw);
    this.snapshot();
    this.prevPos.copy(this.curPos);
    this.prevRot.copy(this.curRot);
    this.hud.toast('বাস রাস্তায় ফেরানো হয়েছে', 1.5);
  }

  private frame(now: number) {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;

    for (const a of this.input.poll()) this.handle(a);
    this.calib.update();
    const c = this.input.controls;

    if (!this.paused && !this.loading && this.gameWorld) {
      this.acc += dt;
      let steps = 0;
      this.bump = 0;
      while (this.acc >= STEP && steps < MAX_STEPS) {
        this.prevPos.copy(this.curPos);
        this.prevRot.copy(this.curRot);
        this.bus.step(STEP, c);
        this.world.step();
        this.snapshot();
        for (const w of this.bus.wheels) this.bump = Math.max(this.bump, w.impact);
        this.acc -= STEP;
        steps++;
      }
      if (steps === MAX_STEPS) this.acc = 0;
    }

    // Interpolated render transform for smooth motion at any frame rate.
    const alpha = this.paused ? 1 : this.acc / STEP;
    this.renderPos.lerpVectors(this.prevPos, this.curPos, alpha);
    this.renderRot.slerpQuaternions(this.prevRot, this.curRot, alpha);
    this.model.root.position.copy(this.renderPos);
    this.model.root.quaternion.copy(this.renderRot);
    this.model.update();
    if (this.gameWorld && !this.loading) {
      this.gameWorld.update(dt, this.renderPos.x, this.renderPos.y, this.renderPos.z);
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.renderRot);
      const heading = Math.atan2(-fwd.x, -fwd.z);
      if ((this.roadTimer -= dt) <= 0) {
        this.roadTimer = 0.5;
        const info = this.gameWorld.roadAt(this.renderPos.x, this.renderPos.y, this.renderPos.z);
        this.hud.setRoadName(info ? info.nameBn ?? info.name ?? null : null);
      }
      // Breadcrumb trail every ~8 m (capped).
      const n = this.trail.length;
      if (n < 2 || Math.hypot(this.renderPos.x - this.trail[n - 2], this.renderPos.z - this.trail[n - 1]) > 8) {
        this.trail.push(Math.round(this.renderPos.x * 10) / 10, Math.round(this.renderPos.z * 10) / 10);
        if (this.trail.length > 6000) this.trail.splice(0, 2);
      }
      this.hud.minimap.update(dt, this.gameWorld, this.trail, this.renderPos.x, this.renderPos.y, this.renderPos.z, heading, Math.abs(this.bus.forwardSpeed * 3.6));
      this.bigMap.update(this.renderPos.x, this.renderPos.z, heading, this.trail);
    }
    this.rig.update(dt, this.renderPos, this.renderRot, this.bus);
    if (this.qaCam) {
      this.camera.position.copy(this.qaCam.pos);
      this.camera.lookAt(this.qaCam.look);
      this.camera.fov = this.qaCam.fov; this.camera.near = 0.3; this.camera.updateProjectionMatrix();
      this.env.follow(this.qaCam.look);
    } else this.env.follow(this.renderPos);

    const bus = this.bus, dtr = bus.drivetrain;
    if (dtr.displayGear !== this.lastGear) { this.audio.gearClunk(); this.lastGear = dtr.displayGear; }
    if (bus.parkingBrake && c.throttle > 0.5 && dtr.engineOn && !this.paused) {
      this.parkWarn += dt;
      if (this.parkWarn > 1) { this.hud.toast('পার্কিং ব্রেক চালু! চলতে P চাপুন'); this.parkWarn = -3; }
    } else if (this.parkWarn > 0) this.parkWarn = 0;
    else if (this.parkWarn < 0) this.parkWarn = Math.min(0, this.parkWarn + dt);

    const skid = Math.max(0, ...bus.wheels.map((w) => (w.contact ? w.slip - 0.95 : 0))) * 4;
    this.audio.update(dt, {
      rpm: dtr.rpm,
      load: Math.min(1, dtr.load / 700),
      engineOn: dtr.engineOn,
      speed: bus.speed,
      skid: Math.min(1, skid),
      brake: bus.appliedBrake,
      horn: this.input.horn && !this.paused,
      bump: this.paused ? 0 : this.bump,
    });

    this.hud.update(dt, {
      speedKmh: bus.forwardSpeed * 3.6,
      rpm: dtr.rpm,
      redline: bus.spec.engine.redlineRpm,
      gear: dtr.displayGear,
      shifting: dtr.shifting,
      auto: dtr.mode === 'auto',
      parkingBrake: bus.parkingBrake,
      handbrake: c.handbrake,
      engineOn: dtr.engineOn,
      starting: dtr.starting,
      camera: CAMERA_NAMES[this.rig.mode],
      device: c.device,
    });

    if (this.debug && (this.debugTimer -= dt) <= 0) {
      this.debugTimer = 0.2;
      const p = bus.position;
      const lines = [
        `FPS ${this.fps.toFixed(0)}   পজিশন ${p.x.toFixed(1)}, ${p.y.toFixed(2)}, ${p.z.toFixed(1)}`,
        `গতি ${bnFixed(bus.forwardSpeed * 3.6, 1)} কিমি/ঘ   RPM ${dtr.rpm.toFixed(0)}   ক্লাচ ${dtr.clutch.toFixed(2)}`,
        `থ্রটল ${bus.appliedThrottle.toFixed(2)}  ব্রেক ${bus.appliedBrake.toFixed(2)}  স্টিয়ার ${(bus.steerAngle * 57.3).toFixed(1)}°`,
        `ত্বরণ x ${bus.localAccel.x.toFixed(2)}  z ${bus.localAccel.z.toFixed(2)} m/s²`,
        ...bus.wheels.map((w, i) => `চাকা ${i}: ভার ${(w.Fz / 1000).toFixed(1)}kN  সাসপেনশন ${(w.compression * 100).toFixed(0)}cm  গ্রিপ ${(w.slip * 100).toFixed(0)}%${w.locked ? ' লক' : ''}`),
      ];
      this.hud.setDebug(lines.join('\n'));
    }

    this.renderer.render(this.scene, this.camera);
  }
}
