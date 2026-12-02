import { type Input, type WheelProfile, saveWheelProfile } from './Input';
import { bnNum } from '../ui/bn';

interface Step { text: string; kind: 'axis' | 'button' }

const STEPS: Step[] = [
  { text: 'স্টিয়ারিং মাঝখানে রাখুন, সব প্যাডেল ছেড়ে দিন। তারপর Enter চাপুন।', kind: 'axis' },
  { text: 'স্টিয়ারিং পুরো বাম দিকে ঘুরিয়ে ধরে রাখুন, তারপর Enter।', kind: 'axis' },
  { text: 'স্টিয়ারিং পুরো ডান দিকে ঘুরিয়ে ধরে রাখুন, তারপর Enter।', kind: 'axis' },
  { text: 'এক্সিলারেটর প্যাডেল পুরো চেপে ধরুন, তারপর Enter।', kind: 'axis' },
  { text: 'ব্রেক প্যাডেল পুরো চেপে ধরুন, তারপর Enter।', kind: 'axis' },
  { text: 'গিয়ার বাড়ানোর বাটন (প্যাডেল শিফটার) চাপুন। না থাকলে Enter।', kind: 'button' },
  { text: 'গিয়ার কমানোর বাটন চাপুন। না থাকলে Enter।', kind: 'button' },
  { text: 'হর্নের জন্য একটি বাটন চাপুন। না থাকলে Enter।', kind: 'button' },
];

/** Step-by-step steering wheel / pedal calibration. Works with any wheel the browser exposes. */
export class WheelCalibration {
  active = false;
  private step = 0;
  private snaps: Map<number, number[]>[] = [];
  private padIndex = -1;
  private profile: Partial<WheelProfile> = {};
  private prevButtons = new Map<number, boolean[]>();
  private el: HTMLDivElement;

  constructor(private input: Input, parent: HTMLElement, private onDone: (msg: string) => void) {
    this.el = document.createElement('div');
    this.el.className = 'panel calib hidden';
    parent.appendChild(this.el);
    input.onKey((e) => {
      if (!this.active) return;
      if (e.code === 'Escape') this.finish('ক্যালিব্রেশন বাতিল হয়েছে');
      else if (e.code === 'Enter') this.confirm();
    });
  }

  start() {
    if (this.input.connectedPads().length === 0) {
      this.onDone('কোনো স্টিয়ারিং হুইল/গেমপ্যাড পাওয়া যায়নি — একটি বাটন চেপে আবার চেষ্টা করুন');
      return;
    }
    this.active = true;
    this.input.captured = true;
    this.step = 0;
    this.snaps = [];
    this.profile = {};
    this.padIndex = -1;
    this.render();
  }

  private snapshot() {
    const m = new Map<number, number[]>();
    for (const p of this.input.connectedPads()) m.set(p.index, [...p.axes]);
    return m;
  }

  private confirm() {
    const s = STEPS[this.step];
    if (s.kind === 'axis') {
      this.snaps[this.step] = this.snapshot();
      if (this.step === 2) {
        // The pad + axis that moved most between full-left and full-right is the steering axis.
        let best = { pad: -1, axis: -1, d: 0 };
        for (const [pad, right] of this.snaps[2]) {
          const left = this.snaps[1].get(pad) ?? [];
          right.forEach((v, a) => { const d = Math.abs(v - (left[a] ?? 0)); if (d > best.d) best = { pad, axis: a, d }; });
        }
        if (best.d < 0.3) return this.finish('স্টিয়ারিং নড়াচড়া বোঝা যায়নি, আবার চেষ্টা করুন (F2)');
        this.padIndex = best.pad;
        this.profile.steer = { axis: best.axis, left: this.snaps[1].get(best.pad)![best.axis], right: this.snaps[2].get(best.pad)![best.axis] };
      }
      if (this.step === 3 || this.step === 4) {
        const base = this.snaps[0].get(this.padIndex) ?? [];
        const now = this.snaps[this.step].get(this.padIndex) ?? [];
        let best = { axis: -1, d: 0 };
        now.forEach((v, a) => {
          if (a === this.profile.steer!.axis) return;
          const d = Math.abs(v - (base[a] ?? 0));
          if (d > best.d) best = { axis: a, d };
        });
        if (best.d < 0.2) return this.finish('প্যাডেল বোঝা যায়নি, আবার চেষ্টা করুন (F2)');
        const cal = { axis: best.axis, rest: base[best.axis], full: now[best.axis] };
        if (this.step === 3) this.profile.throttle = cal; else this.profile.brake = cal;
      }
    } else {
      this.setButton(-1); // skipped
      return;
    }
    this.advance();
  }

  private setButton(btn: number) {
    if (this.step === 5) this.profile.shiftUp = btn;
    if (this.step === 6) this.profile.shiftDown = btn;
    if (this.step === 7) this.profile.horn = btn;
    this.advance();
  }

  private advance() {
    this.step++;
    if (this.step >= STEPS.length) {
      const pad = this.input.connectedPads().find((p) => p.index === this.padIndex);
      if (pad) saveWheelProfile({ ...(this.profile as WheelProfile), id: pad.id });
      this.input.reloadProfiles();
      this.finish('স্টিয়ারিং হুইল সেট হয়েছে ✔');
      return;
    }
    // Ignore buttons already held when a button step begins.
    for (const p of this.input.connectedPads()) this.prevButtons.set(p.index, p.buttons.map((b) => b.pressed));
    this.render();
  }

  private finish(msg: string) {
    this.active = false;
    this.input.captured = false;
    this.el.classList.add('hidden');
    this.onDone(msg);
  }

  /** Call every frame while active. */
  update() {
    if (!this.active) return;
    const s = STEPS[this.step];
    if (s.kind !== 'button') return;
    const pad = this.input.connectedPads().find((p) => p.index === this.padIndex);
    if (!pad) return;
    const prev = this.prevButtons.get(pad.index) ?? [];
    const idx = pad.buttons.findIndex((b, i) => b.pressed && !prev[i]);
    this.prevButtons.set(pad.index, pad.buttons.map((b) => b.pressed));
    if (idx >= 0) this.setButton(idx);
  }

  private render() {
    this.el.classList.remove('hidden');
    this.el.innerHTML = `
      <h2>স্টিয়ারিং হুইল ক্যালিব্রেশন</h2>
      <div class="calib-step">ধাপ ${bnNum(this.step + 1)} / ${bnNum(STEPS.length)}</div>
      <p>${STEPS[this.step].text}</p>
      <div class="hint">Esc = বাতিল</div>`;
  }
}
