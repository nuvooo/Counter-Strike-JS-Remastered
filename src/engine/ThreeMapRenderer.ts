/**
 * Three.js BSP Map Renderer
 * Converts parsed BSP data into Three.js geometry with textures and lightmaps.
 */
import * as THREE from 'three';

export class ThreeMapRenderer {
  scene: THREE.Scene;
  mapGroup: THREE.Group;
  private mapData: any;
  private textureMaterials: THREE.MeshBasicMaterial[] = [];

  constructor(scene: THREE.Scene, mapData: any) {
    this.scene = scene;
    this.mapData = mapData;

    // All map geometry goes into a group with BSP→Three.js coordinate rotation
    this.mapGroup = new THREE.Group();
    this.mapGroup.rotation.x = -Math.PI / 2;
    this.mapGroup.rotation.z = Math.PI / 2;
    this.scene.add(this.mapGroup);

    this.buildMaterials();
    this.buildGeometry();
  }

  private buildMaterials() {
    const textures = this.mapData.textures;
    if (!textures) return;

    for (let i = 0; i < textures.length; i++) {
      const tex = textures[i];

      if (!tex.data || tex.width <= 0 || tex.height <= 0) {
        this.textureMaterials[i] = new THREE.MeshBasicMaterial({ color: 0x808080 });
        continue;
      }

      const texture = new THREE.DataTexture(
        tex.data,
        tex.width,
        tex.height,
        THREE.RGBAFormat
      );
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;

      const texName = tex.name.toLowerCase();

      // Transparent fence textures
      const isTransparent = texName.startsWith('{');

      this.textureMaterials[i] = new THREE.MeshBasicMaterial({
        map: texture,
        vertexColors: true,
        transparent: isTransparent,
        alphaTest: isTransparent ? 0.5 : 0,
        side: THREE.DoubleSide,
      });
    }
  }

  private buildGeometry() {
    // Group faces by texture for efficient rendering
    const groups: Map<number, {
      positions: number[];
      colors: number[];
      uvs: number[];
      indices: number[];
    }> = new Map();

    const faces = this.mapData.faces;
    const texInfos = this.mapData.textureInfo;
    const textures = this.mapData.textures;
    const vertices = this.mapData.vertices;
    const lighting = this.mapData.lighting;
    const edges = this.mapData.edges;
    const surfedges = this.mapData.surfedges;

    for (let iFace = 0; iFace < faces.length; iFace++) {
      const face = faces[iFace];
      const texInfo = texInfos[face.iTextureInfo];
      const miptexIndex = texInfo.iMiptex;
      const texture = textures[miptexIndex];

      if (!texture || texture.width === 0 || texture.height === 0) continue;

      const texName = texture.name.toLowerCase();
      // Skip invisible and sky brushes (sky shows through to scene.background)
      if (texName.startsWith('aaatrigger') || texName.startsWith('sky') ||
          texName === 'clip' || texName === 'null' || texName === 'origin' ||
          texName.startsWith('trigger')) continue;

      if (!groups.has(miptexIndex)) {
        groups.set(miptexIndex, { positions: [], colors: [], uvs: [], indices: [] });
      }
      const group = groups.get(miptexIndex)!;
      const baseIndex = group.positions.length / 3;

      const isSky = texName.startsWith('sky');
      const hasLightmap = face.nStyles[0] !== 0xff;

      // Collect face vertices
      for (let i = 0; i < face.nEdges; i++) {
        const iEdge = surfedges[face.iFirstEdge + i];
        const vertIndex = iEdge > 0 ? edges[iEdge][0] : edges[-iEdge][1];

        const bx = vertices[vertIndex * 3];
        const by = vertices[vertIndex * 3 + 1];
        const bz = vertices[vertIndex * 3 + 2];
        // Keep BSP coords as-is, the mapGroup rotation handles the transform
        group.positions.push(bx, by, bz);

        // Lightmap vertex colors
        if (isSky || !hasLightmap) {
          group.colors.push(1, 1, 1);
        } else {
          const r = lighting[vertIndex * 3];
          const g = lighting[vertIndex * 3 + 1];
          const b = lighting[vertIndex * 3 + 2];
          // Boost lightmap brightness (multiply by 2, clamp to 1)
          group.colors.push(
            Math.min((r !== undefined ? r : 0.7) * 2, 1),
            Math.min((g !== undefined ? g : 0.7) * 2, 1),
            Math.min((b !== undefined ? b : 0.7) * 2, 1)
          );
        }

        // Texture coordinates (use original BSP coords for UV calc)
        const s = (texInfo.vS[0] * bx + texInfo.vS[1] * by + texInfo.vS[2] * bz + texInfo.fSShift) / texture.width;
        const t = (texInfo.vT[0] * bx + texInfo.vT[1] * by + texInfo.vT[2] * bz + texInfo.fTShift) / texture.height;
        group.uvs.push(s, t);
      }

      // Triangle fan → triangles
      for (let i = 2; i < face.nEdges; i++) {
        group.indices.push(baseIndex, baseIndex + i - 1, baseIndex + i);
      }
    }

    // Create Three.js meshes per texture group
    groups.forEach((group, miptexIndex) => {
      if (group.indices.length === 0) return;

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(group.positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(group.colors, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(group.uvs, 2));
      geometry.setIndex(group.indices);

      const material = this.textureMaterials[miptexIndex] ||
        new THREE.MeshBasicMaterial({ color: 0x808080, vertexColors: true, side: THREE.BackSide });

      const mesh = new THREE.Mesh(geometry, material);
      this.mapGroup.add(mesh);
    });

    console.log(`[ThreeMapRenderer] Built ${groups.size} texture groups`);
  }

  /**
   * Replace sky textures with loaded TGA data and rebuild materials
   */
  replaceSkyTexture(pixels: Uint8Array, width: number, height: number) {
    const textures = this.mapData.textures;
    for (let i = 0; i < textures.length; i++) {
      if (textures[i].name.toLowerCase().startsWith('sky')) {
        const mat = this.textureMaterials[i];
        if (mat && mat.map) {
          mat.map.dispose();
        }
        const tex = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.needsUpdate = true;
        this.textureMaterials[i] = new THREE.MeshBasicMaterial({
          map: tex,
          side: THREE.DoubleSide,
        });
      }
    }
  }

  /**
   * Update materials after WAD textures have been loaded
   */
  refreshTextures() {
    this.buildMaterials();
    // Update existing meshes with new materials
    let meshIdx = 0;
    this.scene.children.forEach(child => {
      if (child instanceof THREE.Mesh) {
        // Materials are indexed by texture group order, we rebuild them
      }
    });
    // Rebuild all meshes in the map group
    this.mapGroup.clear();
    this.buildGeometry();
  }
}
