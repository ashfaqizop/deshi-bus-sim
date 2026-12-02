import { bnFixed, bnGear, bnMoney } from './bn';
import type { Profile } from '../net/supabase';
import { Minimap3D } from './Minimap3D';

export interface HudState {
  speedKmh: number;
  rpm: number;
  redline: number;
  gear: number;
  shifting: boolean;
  auto: boolean;
  parkingBrake: boolean;
  handbrake: boolean;
  engineOn: boolean;
  starting: boolean;
  camera: string;
  device: string;
}

const SEGMENTS = 24;
const DEVICE_NAMES: Record<string, string> = { keyboard: 'কিবোর্ড', gamepad: 'গেমপ্যাড', wheel: 'স্টিয়ারিং হুইল' };

export class Hud {
  private speedEl: HTMLElement;
  private gearEl: HTMLElement;
  private modeEl: HTMLElement;
  private segs: HTMLElement[] = [];
  private lamps: Record<string, HTMLElement> = {};
  private camEl: HTMLElement;
  private toastEl: HTMLElement;
  private helpEl: HTMLElement;
  private debugEl: HTMLElement;
  private toastTimer = 0;
  private roadEl: HTMLElement;
  private creditEl: HTMLElement;
  readonly minimap: Minimap3D;
  private roadShown = '';
  private roadTimer = 0;
  private startCb?: () => void;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div class="title-badge"><span class="logo">দেশী বাস সিম</span><span class="sub" id="worldname">পরীক্ষা মাঠ</span></div>
      <div class="top-right">
        <div class="profile panel hidden" id="profile"><span class="avatar">👤</span><b id="pname"></b><span class="money" id="pmoney"></span><button type="button" id="logout" title="লগআউট">লগআউট</button></div>
        <div class="panel status"><span id="cam"></span><span class="sep">•</span><span class="key">F1</span> সাহায্য <span class="sep">•</span><span class="key">F11</span> ফুলস্ক্রিন</div>
      </div>
      <div class="cluster panel">
        <div class="rpm">${Array.from({ length: SEGMENTS }, () => '<i></i>').join('')}</div>
        <div class="row">
          <div class="speed"><b id="speed">০</b><small>কিমি/ঘণ্টা</small></div>
          <div class="gearbox"><b id="gear">১</b><small id="mode">স্বয়ংক্রিয়</small></div>
        </div>
        <div class="lamps">
          <span data-l="park">পার্কিং ব্রেক</span>
          <span data-l="hand">হ্যান্ডব্রেক</span>
          <span data-l="engine">ইঞ্জিন বন্ধ</span>
        </div>
      </div>
      <div class="map-corner" id="mapcorner"><div class="roadname" id="roadname"></div></div>
      <div class="credit" id="credit"></div>
      <div class="toast hidden" id="toast"></div>
      <div class="debug panel hidden" id="debug"></div>
      <div class="help-wrap hidden" id="help">
        <div class="help panel">
          <div class="art-strip"></div>
          <h1>দেশী বাস সিম</h1>
          <p class="lead">পরীক্ষা মাঠে আপনার প্রথম বাস। ঢাকার রাস্তায় নামার আগে হাত পাকিয়ে নিন!</p>
          <div class="cols">
            <table>
              <tr><th colspan="2">কিবোর্ড</th></tr>
              <tr><td>W / ↑</td><td>এক্সিলারেটর</td></tr>
              <tr><td>S / ↓</td><td>ব্রেক — থেমে থাকা অবস্থায় চেপে ধরলে রিভার্স</td></tr>
              <tr><td>A D / ← →</td><td>স্টিয়ারিং</td></tr>
              <tr><td>Space</td><td>হ্যান্ডব্রেক</td></tr>
              <tr><td>P</td><td>পার্কিং ব্রেক চালু/বন্ধ</td></tr>
              <tr><td>H</td><td>হর্ন</td></tr>
              <tr><td>E / Q</td><td>গিয়ার বাড়ান / কমান</td></tr>
              <tr><td>T</td><td>স্বয়ংক্রিয় ↔ ম্যানুয়াল গিয়ার</td></tr>
              <tr><td>C</td><td>ক্যামেরা বদলান (মাউস টেনে চারপাশ দেখুন)</td></tr>
              <tr><td>I</td><td>ইঞ্জিন চালু/বন্ধ</td></tr>
              <tr><td>R</td><td>বাস রাস্তায় ফেরান</td></tr>
              <tr><td>N</td><td>পুরো মানচিত্র</td></tr>
              <tr><td>M</td><td>শব্দ বন্ধ/চালু</td></tr>
            </table>
            <table>
              <tr><th colspan="2">গেমপ্যাড</th></tr>
              <tr><td>RT / LT</td><td>এক্সিলারেটর / ব্রেক</td></tr>
              <tr><td>বাম স্টিক</td><td>স্টিয়ারিং</td></tr>
              <tr><td>A / B</td><td>হর্ন / হ্যান্ডব্রেক</td></tr>
              <tr><td>X</td><td>পার্কিং ব্রেক</td></tr>
              <tr><td>RB / LB</td><td>গিয়ার</td></tr>
              <tr><td>Y</td><td>ক্যামেরা</td></tr>
              <tr><td>D-pad ↑</td><td>পুরো মানচিত্র</td></tr>
              <tr><th colspan="2">স্টিয়ারিং হুইল</th></tr>
              <tr><td>F2</td><td>হুইল ও প্যাডেল ক্যালিব্রেশন</td></tr>
              <tr><th colspan="2">অন্যান্য</th></tr>
              <tr><td>F1</td><td>এই সাহায্য</td></tr>
              <tr><td>F3</td><td>ফিজিক্স তথ্য</td></tr>
            </table>
          </div>
          <p class="tip">টিপস: বাস পার্কিং ব্রেক দিয়ে দাঁড়ানো আছে। চলার আগে <b>P</b> চাপুন।</p>
          <button id="start">চলো যাই! ▶</button>
        </div>
      </div>`;
    const $ = (id: string) => root.querySelector<HTMLElement>('#' + id)!;
    this.speedEl = $('speed');
    this.gearEl = $('gear');
    this.modeEl = $('mode');
    this.camEl = $('cam');
    this.toastEl = $('toast');
    this.helpEl = $('help');
    this.debugEl = $('debug');
    this.roadEl = $('roadname');
    this.creditEl = $('credit');
    this.minimap = new Minimap3D($('mapcorner'));
    this.segs = [...root.querySelectorAll<HTMLElement>('.rpm i')];
    root.querySelectorAll<HTMLElement>('.lamps span').forEach((el) => (this.lamps[el.dataset.l!] = el));
    $('start').addEventListener('click', () => { this.setHelp(false); this.startCb?.(); });
  }

  onStart(cb: () => void) { this.startCb = cb; }

  setProfile(p: Profile | null, onLogout?: () => void) {
    const box = this.helpEl.ownerDocument.getElementById('profile')!;
    box.classList.toggle('hidden', !p);
    if (!p) return;
    box.querySelector('#pname')!.textContent = p.username;
    box.querySelector('#pmoney')!.textContent = bnMoney(p.money);
    const btn = box.querySelector<HTMLButtonElement>('#logout')!;
    btn.classList.toggle('hidden', !onLogout);
    btn.onclick = () => onLogout?.();
  }
  get helpVisible() { return !this.helpEl.classList.contains('hidden'); }
  setHelp(v: boolean) { this.helpEl.classList.toggle('hidden', !v); }

  toast(msg: string, seconds = 2.5) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = seconds;
  }

  /** Show the current road tag again (e.g. when driving starts). */
  flashRoadName() { const n = this.roadShown; this.roadShown = ''; this.setRoadName(n || null); }

  /** Road-name tag above the minimap: slides in only when the road changes, fades after a few seconds. */
  setRoadName(name: string | null) {
    if (!name || name === this.roadShown) return;
    this.roadShown = name;
    this.roadEl.textContent = name;
    this.roadEl.classList.remove('show');
    void this.roadEl.offsetWidth; // restart the transition
    this.roadEl.classList.add('show');
    this.roadTimer = 4.5;
  }

  setCredit(text: string) { this.creditEl.textContent = text; }
  setWorldName(text: string) { this.helpEl.ownerDocument.getElementById('worldname')!.textContent = text; }
  setMinimapVisible(v: boolean) { this.minimap.setVisible(v); }

  setDebug(text: string | null) {
    this.debugEl.classList.toggle('hidden', text === null);
    if (text !== null) this.debugEl.textContent = text;
  }

  update(dt: number, s: HudState) {
    this.speedEl.textContent = bnFixed(Math.abs(s.speedKmh));
    this.gearEl.textContent = bnGear(s.gear);
    this.gearEl.classList.toggle('shifting', s.shifting);
    this.modeEl.textContent = s.auto ? 'স্বয়ংক্রিয়' : 'ম্যানুয়াল';
    const lit = Math.round((s.rpm / (s.redline * 1.08)) * SEGMENTS);
    this.segs.forEach((el, i) => el.classList.toggle('on', i < lit));
    this.lamps.park.classList.toggle('on', s.parkingBrake);
    this.lamps.hand.classList.toggle('on', s.handbrake);
    this.lamps.engine.classList.toggle('on', !s.engineOn);
    this.lamps.engine.textContent = s.starting ? 'ইঞ্জিন চালু হচ্ছে…' : 'ইঞ্জিন বন্ধ';
    if (s.starting) this.lamps.engine.classList.add('on');
    this.camEl.textContent = `${s.camera} • ${DEVICE_NAMES[s.device] ?? s.device}`;
    if (this.roadTimer > 0 && (this.roadTimer -= dt) <= 0) this.roadEl.classList.remove('show');
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.add('hidden');
    }
  }
}
