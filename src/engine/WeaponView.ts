/**
 * First-person weapon view rendered as a separate scene overlay.
 * Loads actual CS 1.6 MDL weapon models.
 */
import * as THREE from 'three';
import { ModelParser } from '../parsers/ModelParser';
import { MdlToThree } from './MdlToThree';
import { download } from '../util/download';
import { config } from '../config';

export class WeaponView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  private weaponGroup: THREE.Group = null;
  private bobTime = 0;
  private isShooting = false;
  private shootTime = 0;
  private weaponName = '';

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 500);

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.5));

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });
  }

  async loadWeapon(name: string) {
    this.weaponName = name;

    // Remove old weapon
    if (this.weaponGroup) {
      this.scene.remove(this.weaponGroup);
      this.weaponGroup = null;
    }

    try {
      const mdlData = await download(`cstrike/models/v_${name}.mdl`, 'arraybuffer');
      const parsed = ModelParser.parse(null, mdlData);
      const group = MdlToThree.convert(parsed);

      // V-model orientation: modeled for first-person, MDL uses Z-up/Y-forward
      // Convert to Three.js Y-up/-Z-forward and position in bottom-right of view
      group.scale.set(-2.25, 2.25, 2.25); // negative X to mirror left/right
      group.rotation.set(Math.PI / 2, Math.PI, 0);
      group.position.set(12, -24, -6);

      this.camera.position.set(0, 0, 0);
      this.camera.fov = 40;
      this.camera.updateProjectionMatrix();

      this.weaponGroup = group;
      this.scene.add(group);

      // Allow runtime tweaking via console: window.csWeapon
      (window as any).csWeapon = group;
      console.log(`Weapon loaded: v_${name}.mdl`);
    } catch (e) {
      console.warn(`Could not load weapon model: v_${name}.mdl`, e);
      this.createPlaceholder();
    }
  }

  private createPlaceholder() {
    const group = new THREE.Group();

    const barrel = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.04, 0.6),
      new THREE.MeshBasicMaterial({ color: 0x333333 })
    );
    barrel.position.set(0, 0, -0.3);
    group.add(barrel);

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.1, 0.3),
      new THREE.MeshBasicMaterial({ color: 0x444444 })
    );
    body.position.set(0, -0.02, 0);
    group.add(body);

    group.position.set(0.25, -0.2, -0.5);
    this.weaponGroup = group;
    this.scene.add(group);
  }

  shoot() {
    this.isShooting = true;
    this.shootTime = 0;
  }

  update(isMoving: boolean, dt: number) {
    if (!this.weaponGroup) return;

    // View bob when moving
    if (isMoving) {
      this.bobTime += dt * 8;
    } else {
      this.bobTime *= 0.9;
    }

    const bobX = Math.sin(this.bobTime) * 0.003;
    const bobY = Math.abs(Math.cos(this.bobTime)) * 0.003;

    // Recoil
    let recoilZ = 0;
    let recoilRot = 0;
    if (this.isShooting) {
      this.shootTime += dt;
      const t = this.shootTime;
      if (t < 0.08) {
        recoilZ = t * 0.3;
        recoilRot = -t * 1.5;
      } else if (t < 0.2) {
        const r = (t - 0.08) / 0.12;
        recoilZ = 0.024 * (1 - r);
        recoilRot = -0.12 * (1 - r);
      } else {
        this.isShooting = false;
      }
    }

    const basePos = this.weaponGroup.userData.basePos || this.weaponGroup.position.clone();
    if (!this.weaponGroup.userData.basePos) {
      this.weaponGroup.userData.basePos = basePos.clone();
    }

    this.weaponGroup.position.set(
      basePos.x + bobX,
      basePos.y + bobY,
      basePos.z + recoilZ
    );
  }

  render(renderer: THREE.WebGLRenderer) {
    if (!this.weaponGroup) return;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}
