import * as THREE from 'three';
import type { BusVehicle } from '@deshi/sim';
import { DRIVER_EYE } from '../render/BusModel';

export type CameraMode = 'chase' | 'cockpit' | 'orbit';
export const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'orbit'];
export const CAMERA_NAMES: Record<CameraMode, string> = { chase: 'পেছনের ক্যামেরা', cockpit: 'চালকের আসন', orbit: 'ঘোরানো ক্যামেরা' };

/**
 * Chase cam with spring lag, cockpit cam with inertial head movement, free orbit cam.
 * Mouse drag looks around in every mode; wheel zooms.
 */
export class CameraRig {
  mode: CameraMode = 'chase';
  private yawOff = 0;
  private pitchOff = 0;
  private dragging = false;
  private lastDrag = 0;
  private zoom = 1;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private head = new THREE.Vector3();
  private initialised = false;

  constructor(readonly camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    dom.addEventListener('pointerdown', (e) => { this.dragging = true; dom.setPointerCapture(e.pointerId); });
    dom.addEventListener('pointerup', (e) => { this.dragging = false; dom.releasePointerCapture(e.pointerId); this.lastDrag = performance.now(); });
    dom.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.yawOff -= e.movementX * 0.005;
      this.pitchOff = THREE.MathUtils.clamp(this.pitchOff - e.movementY * 0.004, -0.6, 0.9);
    });
    dom.addEventListener('wheel', (e) => {
      this.zoom = THREE.MathUtils.clamp(this.zoom * (e.deltaY > 0 ? 1.1 : 0.9), 0.45, 2.6);
    }, { passive: true });
  }

  next() {
    this.mode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length];
    this.yawOff = this.pitchOff = 0;
    this.initialised = false;
  }

  /** @param busPos / busRot interpolated render transform of the bus body (COM frame). */
  update(dt: number, busPos: THREE.Vector3, busRot: THREE.Quaternion, bus: BusVehicle) {
    const cam = this.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(busRot);
    const heading = Math.atan2(-fwd.x, -fwd.z);
    const comH = bus.spec.comHeight;

    // Look offsets drift back to centre a moment after the mouse is released (except orbit).
    if (!this.dragging && this.mode !== 'orbit' && performance.now() - this.lastDrag > 1500) {
      const k = 1 - Math.exp(-dt * 2.5);
      this.yawOff -= this.yawOff * k;
      this.pitchOff -= this.pitchOff * k;
    }

    if (this.mode === 'cockpit') {
      // Head is pushed by the bus's acceleration (braking throws you forward, bumps bounce you).
      const a = bus.localAccel;
      const target = new THREE.Vector3(
        THREE.MathUtils.clamp(-a.x * 0.012, -0.08, 0.08),
        THREE.MathUtils.clamp(-(a.y) * 0.01, -0.06, 0.06),
        THREE.MathUtils.clamp(-a.z * 0.012, -0.1, 0.1),
      );
      this.head.lerp(target, 1 - Math.exp(-dt * 6));
      const eye = DRIVER_EYE.clone().add(this.head);
      eye.y -= comH;
      cam.position.copy(eye.applyQuaternion(busRot).add(busPos));
      const lookDir = new THREE.Vector3(0, 0, -1)
        .applyAxisAngle(new THREE.Vector3(1, 0, 0), this.pitchOff - 0.12)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yawOff);
      cam.quaternion.copy(busRot).multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), lookDir));
      cam.fov = 68;
      cam.near = 0.05;
    } else {
      const orbit = this.mode === 'orbit';
      const dist = (orbit ? 16 : 13.5) * this.zoom;
      const height = (orbit ? 5 : 4.4) * this.zoom;
      // Orbit is world-anchored; chase follows the bus heading.
      const baseYaw = orbit ? this.yawOff : heading + this.yawOff;
      const wantPos = new THREE.Vector3(
        busPos.x + Math.sin(baseYaw) * dist * Math.cos(this.pitchOff * 0.6),
        busPos.y + height + Math.sin(this.pitchOff) * dist * 0.6,
        busPos.z + Math.cos(baseYaw) * dist * Math.cos(this.pitchOff * 0.6),
      );
      const wantLook = busPos.clone().add(new THREE.Vector3(0, 1.2, 0)).addScaledVector(fwd, orbit ? 0 : 3);
      if (!this.initialised) { this.pos.copy(wantPos); this.look.copy(wantLook); this.initialised = true; }
      // Chase: stiff on position (keeps up with the bus) but with a little lag for weight.
      const kp = 1 - Math.exp(-dt * (orbit ? 10 : 5));
      const kl = 1 - Math.exp(-dt * 12);
      this.pos.lerp(wantPos, kp);
      this.look.lerp(wantLook, kl);
      if (this.pos.y < 0.5) this.pos.y = 0.5;
      cam.position.copy(this.pos);
      cam.lookAt(this.look);
      cam.fov = 60;
      cam.near = 0.1;
    }
    cam.updateProjectionMatrix();
  }
}
