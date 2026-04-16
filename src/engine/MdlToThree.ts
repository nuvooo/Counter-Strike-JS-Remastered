/**
 * Converts parsed MDL (v10) model data into Three.js geometry.
 * Performs bone setup for the first frame of the first sequence (idle pose).
 */
import * as THREE from 'three';
import { DataReader } from '../util/DataReader';

export class MdlToThree {
  static convert(modelData: any): THREE.Group {
    const group = new THREE.Group();
    const rawData: Uint8Array = modelData.data;

    const materials = MdlToThree.buildMaterials(modelData, rawData);

    // Process each body part
    for (let bp = 0; bp < modelData.models.length; bp++) {
      const bodyPartModels = modelData.models[bp];
      if (!bodyPartModels || bodyPartModels.length === 0) continue;

      const model = bodyPartModels[0];

      // Transform vertices through bone matrices (idle pose)
      const transformations = MdlToThree.setupBones(modelData);
      const verts = model.vertices;
      const transforms: number[][] = [];
      for (let i = 0, n = 0; n < model.numVerts; i += 3, n++) {
        const boneIdx = model.transformIndices[n];
        const mat = transformations[boneIdx];
        if (mat) {
          const vx = verts[i], vy = verts[i + 1], vz = verts[i + 2];
          transforms[n] = [
            mat[0][0] * vx + mat[0][1] * vy + mat[0][2] * vz + mat[0][3],
            mat[1][0] * vx + mat[1][1] * vy + mat[1][2] * vz + mat[1][3],
            mat[2][0] * vx + mat[2][1] * vy + mat[2][2] * vz + mat[2][3],
          ];
        } else {
          transforms[n] = [verts[i], verts[i + 1], verts[i + 2]];
        }
      }

      // Build meshes
      for (const mesh of model.mesh) {
        const skinRef = DataReader.readSignedShort(rawData, modelData.header.skinIndex + 2 * mesh.skinRef);
        const texture = modelData.textures[skinRef];
        if (!texture) continue;

        const sScale = 1.0 / texture.width;
        const tScale = 1.0 / texture.height;

        const positions: number[] = [];
        const uvs: number[] = [];

        // Parse triangle strip/fan commands — 8 bytes per vertex
        let cmdOffset = mesh.triIndex;
        while (true) {
          let numVerts = DataReader.readSignedShort(rawData, cmdOffset);
          cmdOffset += 2;
          if (numVerts === 0) break;

          const isFan = numVerts < 0;
          numVerts = Math.abs(numVerts);

          const strip: { pos: number[]; u: number; v: number }[] = [];
          for (let j = 0; j < numVerts; j++) {
            const vertIdx = DataReader.readSignedShort(rawData, cmdOffset);
            // skip normalIndex at cmdOffset+2
            const sCoord = DataReader.readSignedShort(rawData, cmdOffset + 4);
            const tCoord = DataReader.readSignedShort(rawData, cmdOffset + 6);
            cmdOffset += 8;

            const pos = transforms[vertIdx] || [0, 0, 0];
            strip.push({ pos, u: sCoord * sScale, v: tCoord * tScale });
          }

          // Convert strip/fan to individual triangles
          for (let i = 2; i < strip.length; i++) {
            let a: any, b: any, c: any;
            if (isFan) {
              a = strip[0]; b = strip[i - 1]; c = strip[i];
            } else {
              if (i % 2 === 0) {
                a = strip[i - 2]; b = strip[i - 1]; c = strip[i];
              } else {
                a = strip[i - 1]; b = strip[i - 2]; c = strip[i];
              }
            }
            for (const vtx of [a, b, c]) {
              positions.push(vtx.pos[0], vtx.pos[1], vtx.pos[2]);
              uvs.push(vtx.u, vtx.v);
            }
          }
        }

        if (positions.length === 0) continue;

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geom.computeVertexNormals();

        const mat = materials[skinRef] || new THREE.MeshBasicMaterial({ color: 0x888888 });
        group.add(new THREE.Mesh(geom, mat));
      }
    }

    return group;
  }

  /**
   * Setup bone transformations for the default (idle) pose.
   * Uses the same quaternion approach as the original ModelRender.
   */
  private static setupBones(modelData: any): any[] {
    const bones = modelData.bones;
    const numBones = modelData.header.numBones;
    const transformations: any[] = new Array(numBones);

    for (let i = 0; i < numBones; i++) {
      const bone = bones[i];
      const pos = [bone.value[0], bone.value[1], bone.value[2]];
      const angles = [bone.value[3], bone.value[4], bone.value[5]];

      // Euler angles → quaternion (same as original quatFromAngles)
      const a0 = angles[0] * 0.5, a1 = angles[1] * 0.5, a2 = angles[2] * 0.5;
      const sr = Math.sin(a0), cr = Math.cos(a0);
      const sp = Math.sin(a1), cp = Math.cos(a1);
      const sy = Math.sin(a2), cy = Math.cos(a2);

      const qx = sr * cp * cy - cr * sp * sy;
      const qy = cr * sp * cy + sr * cp * sy;
      const qz = cr * cp * sy - sr * sp * cy;
      const qw = cr * cp * cy + sr * sp * sy;

      // Conjugate quaternion (negate xyz, same as original: q[i]*-1)
      const nx = -qx, ny = -qy, nz = -qz, nw = qw;

      // Quaternion → 3x3 rotation matrix (same as mat3.fromQuat)
      const x2 = nx + nx, y2 = ny + ny, z2 = nz + nz;
      const xx = nx * x2, xy = nx * y2, xz = nx * z2;
      const yy = ny * y2, yz = ny * z2, zz = nz * z2;
      const wx = nw * x2, wy = nw * y2, wz = nw * z2;

      const mat = [
        [1 - (yy + zz), xy + wz,       xz - wy,       pos[0]],
        [xy - wz,       1 - (xx + zz), yz + wx,       pos[1]],
        [xz + wy,       yz - wx,       1 - (xx + yy), pos[2]],
      ];

      if (bone.parent !== -1 && transformations[bone.parent]) {
        transformations[i] = MdlToThree.concatTransforms(transformations[bone.parent], mat);
      } else {
        transformations[i] = mat;
      }
    }

    return transformations;
  }

  private static concatTransforms(a: number[][], b: number[][]): number[][] {
    return [
      [
        a[0][0] * b[0][0] + a[0][1] * b[1][0] + a[0][2] * b[2][0],
        a[0][0] * b[0][1] + a[0][1] * b[1][1] + a[0][2] * b[2][1],
        a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2] * b[2][2],
        a[0][0] * b[0][3] + a[0][1] * b[1][3] + a[0][2] * b[2][3] + a[0][3],
      ],
      [
        a[1][0] * b[0][0] + a[1][1] * b[1][0] + a[1][2] * b[2][0],
        a[1][0] * b[0][1] + a[1][1] * b[1][1] + a[1][2] * b[2][1],
        a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2] * b[2][2],
        a[1][0] * b[0][3] + a[1][1] * b[1][3] + a[1][2] * b[2][3] + a[1][3],
      ],
      [
        a[2][0] * b[0][0] + a[2][1] * b[1][0] + a[2][2] * b[2][0],
        a[2][0] * b[0][1] + a[2][1] * b[1][1] + a[2][2] * b[2][1],
        a[2][0] * b[0][2] + a[2][1] * b[1][2] + a[2][2] * b[2][2],
        a[2][0] * b[0][3] + a[2][1] * b[1][3] + a[2][2] * b[2][3] + a[2][3],
      ],
    ];
  }

  private static buildMaterials(modelData: any, rawData: Uint8Array): THREE.Material[] {
    const materials: THREE.Material[] = [];

    for (const tex of modelData.textures) {
      const w = tex.width;
      const h = tex.height;
      const dataOffset = tex.index;
      const paletteOffset = dataOffset + w * h;

      const rgba = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        const ci = rawData[dataOffset + i];
        rgba[i * 4] = rawData[paletteOffset + ci * 3];
        rgba[i * 4 + 1] = rawData[paletteOffset + ci * 3 + 1];
        rgba[i * 4 + 2] = rawData[paletteOffset + ci * 3 + 2];
        rgba[i * 4 + 3] = 255;
      }

      const texture = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearFilter;
      texture.needsUpdate = true;

      materials.push(new THREE.MeshBasicMaterial({
        map: texture,
        side: THREE.DoubleSide,
      }));
    }

    return materials;
  }
}
