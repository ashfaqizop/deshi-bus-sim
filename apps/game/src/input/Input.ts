import type { BusControls, SteerDevice } from '@deshi/sim';

export type GameAction =
  | 'shiftUp' | 'shiftDown' | 'toggleGearMode' | 'camera' | 'reset' | 'parkingBrake'
  | 'engine' | 'help' | 'mute' | 'debug' | 'calibrate' | 'fullscreen' | 'map';

const KEY_ACTIONS: Record<string, GameAction> = {
  KeyE: 'shiftUp', KeyQ: 'shiftDown', KeyT: 'toggleGearMode', KeyC: 'camera', KeyR: 'reset',
  KeyP: 'parkingBrake', KeyI: 'engine', F1: 'help', KeyM: 'mute', F3: 'debug', F2: 'calibrate', F11: 'fullscreen', KeyN: 'map',
};

/** Standard-mapping gamepad buttons. */
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9 };

export interface AxisCal { axis: number; rest: number; full: number }
export interface WheelProfile {
  id: string;
  steer: { axis: number; left: number; right: number };
  throttle: AxisCal;
  brake: AxisCal;
  shiftUp: number;
  shiftDown: number;
  horn: number;
}

const PROFILE_KEY = 'deshi.wheelProfiles';

function loadProfiles(): Record<string, WheelProfile> {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}'); } catch { return {}; }
}

export function saveWheelProfile(p: WheelProfile) {
  try {
    const all = loadProfiles();
    all[p.id] = p;
    localStorage.setItem(PROFILE_KEY, JSON.stringify(all));
  } catch { /* storage unavailable: profile lives for this session only */ }
}

const dead = (v: number, d = 0.08) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
const norm01 = (v: number, c: AxisCal) => {
  const t = (v - c.rest) / (c.full - c.rest || 1);
  return t < 0.03 ? 0 : t > 1 ? 1 : t;
};

/**
 * Merges keyboard, gamepad and steering wheel into one control state.
 * The device that last produced meaningful input decides how steering is filtered.
 */
export class Input {
  readonly controls: BusControls = { throttle: 0, brake: 0, steer: 0, device: 'keyboard', handbrake: false };
  horn = false;
  /** Disable gameplay input while a menu/wizard is capturing keys. */
  captured = false;
  private keys = new Set<string>();
  private actions: GameAction[] = [];
  private padPrev = new Map<number, boolean[]>();
  private profiles = loadProfiles();
  private extraListeners: ((e: KeyboardEvent) => void)[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      // Never steal keys from text fields (login form, chat later).
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
      for (const l of this.extraListeners) l(e);
      if (/^F(1|2|3|11)$/.test(e.code) || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (this.captured) return;
      if (!e.repeat && KEY_ACTIONS[e.code]) this.actions.push(KEY_ACTIONS[e.code]);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  onKey(fn: (e: KeyboardEvent) => void) { this.extraListeners.push(fn); }
  reloadProfiles() { this.profiles = loadProfiles(); }
  connectedPads(): Gamepad[] { return (navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => !!g); }

  /** Poll devices; returns the one-shot actions since the last call. */
  poll(): GameAction[] {
    const k = this.keys;
    const c = this.controls;
    const kbThrottle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    const kbBrake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    const kbSteer = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let throttle = kbThrottle, brake = kbBrake, steer = kbSteer;
    let device: SteerDevice = kbSteer !== 0 || kbThrottle || kbBrake ? 'keyboard' : c.device;
    let handbrake = k.has('Space');
    let horn = k.has('KeyH');

    if (!this.captured) {
      for (const pad of this.connectedPads()) {
        const prev = this.padPrev.get(pad.index) ?? [];
        const pressed = pad.buttons.map((b) => b.pressed);
        const edge = (i: number) => i >= 0 && pressed[i] && !prev[i];
        const profile = this.profiles[pad.id];
        if (profile) {
          // Calibrated steering wheel + pedals.
          const raw = pad.axes[profile.steer.axis] ?? 0;
          const mid = (profile.steer.left + profile.steer.right) / 2;
          const halfRange = (profile.steer.right - profile.steer.left) / 2 || 1;
          const s = (raw - mid) / halfRange;
          const t = norm01(pad.axes[profile.throttle.axis] ?? profile.throttle.rest, profile.throttle);
          const b = norm01(pad.axes[profile.brake.axis] ?? profile.brake.rest, profile.brake);
          if (Math.abs(s) > 0.02 || t > 0 || b > 0) {
            steer = s; throttle = Math.max(throttle, t); brake = Math.max(brake, b); device = 'wheel';
          }
          if (edge(profile.shiftUp)) this.actions.push('shiftUp');
          if (edge(profile.shiftDown)) this.actions.push('shiftDown');
          if (profile.horn >= 0 && pressed[profile.horn]) horn = true;
        } else if (pad.mapping === 'standard') {
          const s = dead(pad.axes[0] ?? 0, 0.12);
          const t = pad.buttons[PAD.RT]?.value ?? 0;
          const b = pad.buttons[PAD.LT]?.value ?? 0;
          if (Math.abs(s) > 0 || t > 0.02 || b > 0.02) {
            steer = Math.sign(s) * Math.pow(Math.abs(s), 1.6); throttle = Math.max(throttle, t); brake = Math.max(brake, b); device = 'gamepad';
          }
          if (pressed[PAD.B]) handbrake = true;
          if (pressed[PAD.A]) horn = true;
          if (edge(PAD.RB)) this.actions.push('shiftUp');
          if (edge(PAD.LB)) this.actions.push('shiftDown');
          if (edge(PAD.Y)) this.actions.push('camera');
          if (edge(PAD.X)) this.actions.push('parkingBrake');
          if (edge(PAD.BACK)) this.actions.push('reset');
          if (edge(PAD.START)) this.actions.push('help');
          if (edge(12)) this.actions.push('map'); // d-pad up
        }
        this.padPrev.set(pad.index, pressed);
      }
    }

    if (this.captured) { throttle = brake = steer = 0; handbrake = horn = false; }
    c.throttle = throttle;
    c.brake = brake;
    c.steer = Math.max(-1, Math.min(1, steer));
    c.device = device;
    c.handbrake = handbrake;
    this.horn = horn;
    const out = this.actions;
    this.actions = [];
    return out;
  }
}
