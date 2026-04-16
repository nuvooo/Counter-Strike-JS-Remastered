/**
 * Main Three.js game engine — replaces all raw WebGL rendering.
 * Handles scene, camera, renderer, skybox, and the render loop.
 */
import * as THREE from 'three';
import { MapParser } from '../parsers/MapParser';
import { WadParser } from '../parsers/WadParser';
import { ThreeMapRenderer } from './ThreeMapRenderer';
import { WeaponView } from './WeaponView';
import { download } from '../util/download';
import { config } from '../config';

export class ThreeGame {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  mapRenderer: ThreeMapRenderer;
  weaponView: WeaponView;
  mapData: any;

  // Player state
  playerPos = new THREE.Vector3();
  playerYaw = 0;
  playerPitch = 0;
  playerDir = new THREE.Vector3();
  speed = 5;
  dirForward = 0;
  dirStrafe = 0;
  dirVertical = 0;
  verticalVelocity = 0;
  isOnGround = false;
  isPointerLocked = false;
  lastGroundY = 0; // fallback ground position

  // For collision detection
  private raycaster = new THREE.Raycaster();

  private canvas: HTMLCanvasElement;
  private clock = new THREE.Clock();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // Three.js renderer
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.autoClear = false;

    // Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(201 / 255, 236 / 255, 252 / 255);

    // Weapon overlay
    this.weaponView = new WeaponView();

    // Camera (FPS)
    this.camera = new THREE.PerspectiveCamera(
      config.FIELD_OF_VIEW,
      window.innerWidth / window.innerHeight,
      config.NEAR_CLIPPING,
      config.FAR_CLIPPING
    );

    // Resize handler
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    });
  }

  async loadMap(mapName?: string) {
    const name = mapName || config.MAP;
    console.log(`Loading map: ${name}`);

    const bspData = await download(`cstrike/maps/${name}`, 'arraybuffer');
    this.mapData = MapParser.parse(bspData);

    // Build Three.js map geometry
    this.mapRenderer = new ThreeMapRenderer(this.scene, this.mapData);

    // Load WAD textures in background
    this.loadWadTextures();

    // Load skybox
    this.loadSkybox();

    // Set spawn position
    const spawn = this.getSpawn();
    if (spawn && spawn.origin) {
      const bsp = new THREE.Vector3(spawn.origin[0], spawn.origin[1], spawn.origin[2]);
      bsp.applyEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2, 'XYZ'));
      this.playerPos.copy(bsp);
      this.playerYaw = ((spawn.angles?.[1] || 0) + 90) * Math.PI / 180;
      this.playerPitch = 0;
    }
  }

  getSpawn() {
    const ctSpawns = this.mapData.entities.filter(e => e.classname === 'info_player_start' && e.origin);
    const tSpawns = this.mapData.entities.filter(e => e.classname === 'info_player_deathmatch' && e.origin);
    const spawns = [...ctSpawns, ...tSpawns];
    if (spawns.length === 0) return null;
    return spawns[Math.floor(Math.random() * spawns.length)];
  }

  private async loadWadTextures() {
    if (!this.mapData.entities || !this.mapData.entities[0] || !this.mapData.entities[0].wad) return;

    const wadPaths: string[] = this.mapData.entities[0].wad;
    const wadFileNames = new Set<string>();
    for (const p of wadPaths) {
      if (!p || !p.trim()) continue;
      const fn = p.replace(/\\/g, '/').split('/').pop();
      if (fn && fn.endsWith('.wad')) wadFileNames.add(fn.toLowerCase());
    }

    const allWadTextures = new Map();

    for (const fileName of wadFileNames) {
      try {
        const data = await download<ArrayBuffer>(`cstrike/${fileName}`, 'arraybuffer', true);
        if (!data) continue;
        const wadTextures = WadParser.parse(new Uint8Array(data));
        console.log(`Parsed ${fileName}: ${wadTextures.size} textures`);
        wadTextures.forEach((tex, name) => allWadTextures.set(name, tex));
      } catch (e) {
        console.warn(`Could not load WAD: ${fileName}`);
      }
    }

    // Replace placeholder textures
    let replaced = 0;
    for (const tex of this.mapData.textures) {
      if (tex.offsets[0] === 0) {
        const wadTex = allWadTextures.get(tex.name.toLowerCase());
        if (wadTex) {
          tex.data = wadTex.data;
          tex.width = wadTex.width;
          tex.height = wadTex.height;
          replaced++;
        }
      }
    }

    if (replaced > 0) {
      console.log(`Replaced ${replaced} textures from WAD files`);
      this.mapRenderer.refreshTextures();
    }
  }

  private async loadSkybox() {
    let skyname = this.mapData.entities[0]?.skyname;
    if (!skyname) return;
    if (skyname === 'des') skyname = 'Des';

    // Three.js CubeTexture order: +X, -X, +Y, -Y, +Z, -Z
    // CS 1.6 sky sides: rt=+X, lf=-X, up=+Y, dn=-Y, ft=+Z, bk=-Z
    const sideMap = ['rt', 'lf', 'up', 'dn', 'ft', 'bk'];
    const canvases: HTMLCanvasElement[] = [];

    for (const side of sideMap) {
      try {
        const data = await download<ArrayBuffer>(
          `cstrike/gfx/env/${skyname}${side}.tga`,
          'arraybuffer',
          true
        );
        const parsed = this.parseTga(data);
        if (parsed) {
          const canvas = document.createElement('canvas');
          canvas.width = parsed.width;
          canvas.height = parsed.height;
          const ctx = canvas.getContext('2d')!;
          const imgData = ctx.createImageData(parsed.width, parsed.height);
          imgData.data.set(parsed.pixels);
          ctx.putImageData(imgData, 0, 0);
          canvases.push(canvas);
        } else {
          canvases.push(null);
        }
      } catch (e) {
        console.warn(`Sky texture missing: ${skyname}${side}.tga`);
        canvases.push(null);
      }
    }

    if (canvases.filter(c => c != null).length >= 4) {
      const cubeTexture = new THREE.CubeTexture(canvases as any);
      cubeTexture.needsUpdate = true;
      this.scene.background = cubeTexture;
      console.log(`Skybox loaded: ${skyname}`);
    }
  }

  private parseTga(data: ArrayBuffer): { width: number; height: number; pixels: Uint8Array } | null {
    const view = new DataView(data);
    const idLength = view.getUint8(0);
    const imageType = view.getUint8(2);
    const width = view.getUint16(12, true);
    const height = view.getUint16(14, true);
    const depth = view.getUint8(16);

    if (imageType !== 2) return null;

    const bpp = depth / 8;
    const raw = new Uint8Array(data, 18 + idLength);
    const pixels = new Uint8Array(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const si = (y * width + x) * bpp;
        const di = ((height - 1 - y) * width + x) * 4;
        pixels[di] = raw[si + 2];
        pixels[di + 1] = raw[si + 1];
        pixels[di + 2] = raw[si];
        pixels[di + 3] = 255;
      }
    }
    return { width, height, pixels };
  }

  setupControls() {
    const canvas = this.canvas;

    // Pointer lock
    canvas.addEventListener('click', () => {
      if (!document.pointerLockElement) {
        canvas.requestPointerLock();
      }
    });

    const crosshair = document.getElementById('crosshair');

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = !!document.pointerLockElement;
      if (crosshair) crosshair.style.display = this.isPointerLocked ? 'block' : 'none';
    });

    // Mouse look — raw input for smooth aiming
    document.addEventListener('mousemove', (e) => {
      if (!this.isPointerLocked) return;
      this.playerYaw -= e.movementX * 0.002;
      this.playerPitch -= e.movementY * 0.002;
      this.playerPitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.playerPitch));
    });

    // Shooting
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.isPointerLocked) {
        this.weaponView.shoot();
      }
    });

    // Keyboard
    const keys = new Set<string>();
    document.addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
    document.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

    // Update direction each frame
    this._updateKeys = () => {
      this.dirForward = 0;
      this.dirStrafe = 0;
      if (keys.has('w')) this.dirForward = 1;
      if (keys.has('s')) this.dirForward = -1;
      if (keys.has('a')) this.dirStrafe = 1;
      if (keys.has('d')) this.dirStrafe = -1;
      if (keys.has('shift')) this.speed = 2.5; else this.speed = 5;
      if (keys.has(' ') && this.dirVertical < 0.001) this.dirVertical = 1;
    };
  }

  private _updateKeys: () => void = () => {};

  private static STEP_HEIGHT = 18; // max step-up height in BSP units
  private static WALL_BUFFER = 12;

  /**
   * Check how far the player can move in a direction before hitting a wall.
   * If blocked at foot level but clear at step height, returns step-up info.
   */
  private canMove(dir: THREE.Vector3, dist: number): { dist: number; stepUp: number } {
    const wallBuffer = ThreeGame.WALL_BUFFER;
    const stepH = ThreeGame.STEP_HEIGHT;

    // Check at waist and head — these block movement always
    let minDist = dist;
    for (const h of [stepH + 5, config.PLAYER_HEIGHT * 0.5, config.PLAYER_HEIGHT - 2]) {
      this.raycaster.set(
        new THREE.Vector3(this.playerPos.x, this.playerPos.y + h, this.playerPos.z),
        dir
      );
      this.raycaster.far = dist + wallBuffer;
      const hits = this.raycaster.intersectObjects(this.scene.children, true);
      if (hits.length > 0 && hits[0].distance < minDist + wallBuffer) {
        minDist = Math.max(0, hits[0].distance - wallBuffer);
      }
    }

    // Check at foot level — if blocked here but not above, it's a step
    this.raycaster.set(
      new THREE.Vector3(this.playerPos.x, this.playerPos.y + 3, this.playerPos.z),
      dir
    );
    this.raycaster.far = dist + wallBuffer;
    const footHits = this.raycaster.intersectObjects(this.scene.children, true);
    const footBlocked = footHits.length > 0 && footHits[0].distance < dist + wallBuffer;

    // If foot is blocked but above step height is clear → step up
    if (footBlocked && minDist > 0.5) {
      // Cast down from the step-up position to find the new ground
      const ahead = new THREE.Vector3().copy(this.playerPos).addScaledVector(dir, dist);
      this.raycaster.set(
        new THREE.Vector3(ahead.x, this.playerPos.y + stepH + 5, ahead.z),
        new THREE.Vector3(0, -1, 0)
      );
      this.raycaster.far = stepH + 10;
      const stepHits = this.raycaster.intersectObjects(this.scene.children, true);
      if (stepHits.length > 0) {
        const newY = stepHits[0].point.y;
        if (newY > this.playerPos.y && newY <= this.playerPos.y + stepH) {
          return { dist: minDist, stepUp: newY - this.playerPos.y };
        }
      }
    }

    return { dist: minDist, stepUp: 0 };
  }

  private updatePlayer() {
    this._updateKeys();

    const forward = this.dirForward * this.speed;
    const strafe = this.dirStrafe * this.speed;

    // Desired movement
    const dx = -(forward * Math.sin(this.playerYaw) + strafe * Math.cos(this.playerYaw));
    const dz = -(forward * Math.cos(this.playerYaw) - strafe * Math.sin(this.playerYaw));

    // Wall collision with step-up: check X and Z independently
    let stepUp = 0;
    if (Math.abs(dx) > 0.001) {
      const dirX = new THREE.Vector3(dx > 0 ? 1 : -1, 0, 0);
      const result = this.canMove(dirX, Math.abs(dx));
      this.playerPos.x += Math.sign(dx) * result.dist;
      stepUp = Math.max(stepUp, result.stepUp);
    }
    if (Math.abs(dz) > 0.001) {
      const dirZ = new THREE.Vector3(0, 0, dz > 0 ? 1 : -1);
      const result = this.canMove(dirZ, Math.abs(dz));
      this.playerPos.z += Math.sign(dz) * result.dist;
      stepUp = Math.max(stepUp, result.stepUp);
    }
    if (stepUp > 0) {
      this.playerPos.y += stepUp;
      this.isOnGround = true;
      this.verticalVelocity = 0;
    }

    // Gravity + Jump
    if (this.dirVertical > 0.001 && this.isOnGround) {
      this.verticalVelocity = 8;
      this.isOnGround = false;
      this.dirVertical = 0;
    }

    this.verticalVelocity -= 0.5; // gravity
    this.verticalVelocity = Math.max(this.verticalVelocity, -20); // terminal velocity
    this.playerPos.y += this.verticalVelocity;

    // Ground collision — multiple raycasts for coverage at edges/doors
    const downDir = new THREE.Vector3(0, -1, 0);
    const feetY = this.playerPos.y;
    const px = this.playerPos.x;
    const pz = this.playerPos.z;

    // Cast from 5 points: center + 4 around player (12 unit radius)
    const probes = [[0,0], [12,0], [-12,0], [0,12], [0,-12]];
    let groundY = -Infinity;

    for (const [ox, oz] of probes) {
      this.raycaster.set(
        new THREE.Vector3(px + ox, feetY + 20, pz + oz),
        downDir
      );
      this.raycaster.far = 200;

      const hits = this.raycaster.intersectObjects(this.scene.children, true);
      for (const hit of hits) {
        // Only surfaces below feet (with step-up tolerance of 18 units)
        if (hit.point.y <= feetY + 18 && hit.point.y > groundY) {
          groundY = hit.point.y;
        }
      }
    }

    if (groundY > -Infinity) {
      if (feetY <= groundY + 2) {
        this.playerPos.y = groundY;
        this.verticalVelocity = 0;
        this.isOnGround = true;
        this.lastGroundY = groundY;
      }
    } else if (feetY < this.lastGroundY - 500) {
      // Fallback: if no ground found and fell too far, reset to last known ground
      this.playerPos.y = this.lastGroundY;
      this.verticalVelocity = 0;
      this.isOnGround = true;
    }

    // Safety net — if falling too far below spawn, reset
    if (this.playerPos.y < -5000) {
      const spawn = this.getSpawn();
      if (spawn) {
        const bsp = new THREE.Vector3(spawn.origin[0], spawn.origin[1], spawn.origin[2] + 50);
        bsp.applyEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2, 'XYZ'));
        this.playerPos.copy(bsp);
        this.verticalVelocity = 0;
      }
    }

  }

  private updateCamera() {
    // Camera position
    this.camera.position.copy(this.playerPos);
    this.camera.position.y += config.PLAYER_HEIGHT;

    // Camera rotation: pitch around X, yaw around Y
    const euler = new THREE.Euler(this.playerPitch, this.playerYaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
  }

  start() {
    this.setupControls();

    // Load default weapon
    this.weaponView.loadWeapon(config.PLAYER_DEFAULT_WEAPON);

    const animate = () => {
      requestAnimationFrame(animate);
      const dt = this.clock.getDelta();
      this.updatePlayer();
      this.updateCamera();

      // Update weapon bob/recoil
      const isMoving = Math.abs(this.dirForward) > 0 || Math.abs(this.dirStrafe) > 0;
      this.weaponView.update(isMoving, dt);

      // Render world then weapon overlay
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.weaponView.render(this.renderer);
    };

    animate();
    console.log('Three.js game loop started');
  }
}
