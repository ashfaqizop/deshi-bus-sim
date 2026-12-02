import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

/** Hazy Dhaka afternoon: warm sun, dusty sky, distance fog. */
export class Environment {
  readonly sun: THREE.DirectionalLight;
  private sunDir = new THREE.Vector3();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const sky = new Sky();
    sky.scale.setScalar(10000);
    const u = sky.material.uniforms;
    u.turbidity.value = 5;
    u.rayleigh.value = 2.2;
    u.mieCoefficient.value = 0.006;
    u.mieDirectionalG.value = 0.85;
    const elevation = 38, azimuth = 215;
    const phi = THREE.MathUtils.degToRad(90 - elevation);
    const theta = THREE.MathUtils.degToRad(azimuth);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    u.sunPosition.value.copy(this.sunDir);
    scene.add(sky);

    // Reflections/ambient from the same sky.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(1000);
    Object.assign(envSky.material.uniforms.sunPosition.value, this.sunDir);
    envSky.material.uniforms.turbidity.value = 5;
    envSky.material.uniforms.rayleigh.value = 2.2;
    envScene.add(envSky);
    scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    scene.environmentIntensity = 0.3;
    pmrem.dispose();

    scene.fog = new THREE.Fog(0xb9c2c8, 280, 1600);

    const hemi = new THREE.HemisphereLight(0xcfe0ff, 0x5a4a32, 0.4);
    scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff0d0, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const s = this.sun.shadow.camera;
    s.left = -45; s.right = 45; s.top = 45; s.bottom = -45; s.near = 1; s.far = 300;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    scene.add(this.sun);
    scene.add(this.sun.target);
  }

  /** Keep the shadow frustum centred on the player. */
  follow(p: THREE.Vector3) {
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(this.sunDir, 150);
  }
}
