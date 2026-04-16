/**
  This file contains all the code needed in order to render a bsp version 30
  map. Supports both lightmap vertex colors and texture mapping.
**/

import { mat4 } from 'gl-matrix';
import { GameInfo } from '../GameInfo';

export class MapRender {
  // Textured shader with lightmap modulation
  fragmentShader =
    'precision mediump float;' +
    'varying vec2 vTexCoord;' +
    'varying vec3 forFragColor;' +
    'uniform sampler2D uSampler;' +
    'uniform bool uUseTexture;' +
    'void main(void) {' +
    '  if (uUseTexture) {' +
    '    vec4 texColor = texture2D(uSampler, vTexCoord);' +
    '    gl_FragColor = vec4(texColor.rgb * forFragColor * 2.0, texColor.a);' +
    '  } else {' +
    '    gl_FragColor = vec4(forFragColor, 1.0);' +
    '  }' +
    '}';

  vertexShader =
    'attribute vec3 aVertexPosition;' +
    'attribute vec3 aVertexColor;' +
    'attribute vec2 aTexCoord;' +
    'varying vec3 forFragColor;' +
    'varying vec2 vTexCoord;' +
    'uniform mat4 uMVMatrix;' +
    'uniform mat4 uPMatrix;' +
    'void main(void) {' +
    '  gl_Position = uPMatrix * uMVMatrix * vec4(aVertexPosition, 1.0);' +
    '  forFragColor = aVertexColor;' +
    '  vTexCoord = aTexCoord;' +
    '}';

  map: any;
  gl: any;

  shaderProgram: any;

  // GL texture handles indexed by miptex index
  glTextures: WebGLTexture[] = [];

  // Pre-built geometry per texture group
  textureGroups: Map<number, {
    vertices: number[];
    colors: number[];
    texCoords: number[];
    indices: number[];
  }> = new Map();

  // Buffers
  vertexBuffer: any;
  colorBuffer: any;
  texCoordBuffer: any;
  indexBuffer: any;
  uint32Ext: any;

  constructor(gl: any, map: any) {
    this.map = map;
    this.gl = gl;

    this.vertexBuffer = this.gl.createBuffer();
    this.colorBuffer = this.gl.createBuffer();
    this.texCoordBuffer = this.gl.createBuffer();
    this.indexBuffer = this.gl.createBuffer();

    // Enable uint32 index support for large meshes
    this.uint32Ext = this.gl.getExtension('OES_element_index_uint');

    this.shaderProgram = this.getShaderProgram();
    this.uploadTextures();
  }

  getShaderProgram() {
    let sFragmentShader = this.getShader(
      this.gl,
      this.fragmentShader,
      this.gl.FRAGMENT_SHADER
    );
    let sVertexShader = this.getShader(
      this.gl,
      this.vertexShader,
      this.gl.VERTEX_SHADER
    );

    let program = this.gl.createProgram();
    this.gl.attachShader(program, sVertexShader);
    this.gl.attachShader(program, sFragmentShader);
    this.gl.linkProgram(program);

    if (!this.gl.getProgramParameter(program, this.gl.LINK_STATUS)) {
      alert('Could not initialise shaders');
    }

    this.gl.useProgram(program);
    program.vertexPositionAttribute = this.gl.getAttribLocation(
      program,
      'aVertexPosition'
    );
    program.vertexColorAttribute = this.gl.getAttribLocation(
      program,
      'aVertexColor'
    );
    program.texCoordAttribute = this.gl.getAttribLocation(
      program,
      'aTexCoord'
    );

    program.pMatrixUniform = this.gl.getUniformLocation(program, 'uPMatrix');
    program.mvMatrixUniform = this.gl.getUniformLocation(program, 'uMVMatrix');
    program.samplerUniform = this.gl.getUniformLocation(program, 'uSampler');
    program.useTextureUniform = this.gl.getUniformLocation(program, 'uUseTexture');

    return program;
  }

  getShader(gl, shaderCode, shaderType) {
    let shader = gl.createShader(shaderType);

    gl.shaderSource(shader, shaderCode);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      alert(gl.getShaderInfoLog(shader));
      return null;
    }

    return shader;
  }

  /**
   * Round up to the next power of 2
   */
  nextPow2(v: number): number {
    v--;
    v |= v >> 1; v |= v >> 2; v |= v >> 4; v |= v >> 8; v |= v >> 16;
    return v + 1;
  }

  /**
   * Resize RGBA pixel data to power-of-2 dimensions using a canvas.
   * This allows REPEAT wrap mode and mipmaps in WebGL1.
   */
  resizeToPow2(data: Uint8Array, width: number, height: number, newWidth: number, newHeight: number): HTMLCanvasElement {
    // Create source canvas with original texture
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = width;
    srcCanvas.height = height;
    const srcCtx = srcCanvas.getContext('2d');
    const imageData = srcCtx.createImageData(width, height);
    imageData.data.set(data);
    srcCtx.putImageData(imageData, 0, 0);

    // Create destination canvas at power-of-2 size
    const dstCanvas = document.createElement('canvas');
    dstCanvas.width = newWidth;
    dstCanvas.height = newHeight;
    const dstCtx = dstCanvas.getContext('2d');
    dstCtx.drawImage(srcCanvas, 0, 0, newWidth, newHeight);

    return dstCanvas;
  }

  uploadTextures() {
    const textures = this.map.textures;
    if (!textures) return;

    // Delete old GL textures
    for (let j = 0; j < this.glTextures.length; j++) {
      if (this.glTextures[j]) this.gl.deleteTexture(this.glTextures[j]);
    }
    this.glTextures = [];

    const isPow2 = (v: number) => (v & (v - 1)) === 0 && v > 0;

    for (let i = 0; i < textures.length; i++) {
      const texture = textures[i];

      if (!texture.data || texture.width <= 0 || texture.height <= 0) {
        this.glTextures[i] = null;
        continue;
      }

      const glTexture = this.gl.createTexture();
      this.gl.bindTexture(this.gl.TEXTURE_2D, glTexture);

      if (isPow2(texture.width) && isPow2(texture.height)) {
        // Power-of-2: upload directly
        this.gl.texImage2D(
          this.gl.TEXTURE_2D, 0, this.gl.RGBA,
          texture.width, texture.height, 0,
          this.gl.RGBA, this.gl.UNSIGNED_BYTE, texture.data
        );
      } else {
        // Non-power-of-2: resize via canvas so REPEAT and mipmaps work
        const newW = this.nextPow2(texture.width);
        const newH = this.nextPow2(texture.height);
        const canvas = this.resizeToPow2(texture.data, texture.width, texture.height, newW, newH);
        this.gl.texImage2D(
          this.gl.TEXTURE_2D, 0, this.gl.RGBA,
          this.gl.RGBA, this.gl.UNSIGNED_BYTE, canvas
        );
      }

      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR_MIPMAP_LINEAR);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.REPEAT);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.REPEAT);
      this.gl.generateMipmap(this.gl.TEXTURE_2D);

      this.glTextures[i] = glTexture;
    }
  }

  // Check if point lies within min and max
  pointInBox(point, min, max) {
    let x = point[0];
    let y = point[1];
    let z = point[2];

    return (
      min[0] <= x &&
      x <= max[0] &&
      min[1] <= y &&
      y <= max[1] &&
      min[2] <= z &&
      z <= max[2]
    );
  }

  getLeafForPositionHelper(pos, iNode, i) {
    let node = this.map.nodes[iNode];
    if (node.iChildren[i] >= 0) {
      let min = this.map.nodes[node.iChildren[i]].nMins;
      let max = this.map.nodes[node.iChildren[i]].nMaxs;
      if (this.pointInBox(pos, min, max)) {
        return this.getLeafForPosition(pos, node.iChildren[i]);
      }
    } else if (~node.iChildren[i] !== 0) {
      let min = this.map.leaves[~node.iChildren[i]].nMins;
      let max = this.map.leaves[~node.iChildren[i]].nMaxs;
      if (this.pointInBox(pos, min, max)) {
        return ~node.iChildren[i];
      }
    }
    return -1;
  }

  getLeafForPosition(pos, iNode) {
    let first = this.getLeafForPositionHelper(pos, iNode, 0);
    if (first !== -1) {
      return first;
    }
    return this.getLeafForPositionHelper(pos, iNode, 1);
  }

  getIndex(i, face) {
    let iEdge = this.map.surfedges[face.iFirstEdge + i];
    let index;
    if (iEdge > 0) {
      let edge = this.map.edges[iEdge];
      index = edge[0];
    } else {
      let edge = this.map.edges[-iEdge];
      index = edge[1];
    }
    return index;
  }

  /**
   * Calculate texture coordinates for a vertex given the texture info.
   * UV = (dot(vertex, vS) + fSShift) / texWidth, (dot(vertex, vT) + fTShift) / texHeight
   */
  calcTexCoord(vertexIndex: number, texInfo: any, texture: any): [number, number] {
    const vx = this.map.vertices[vertexIndex * 3];
    const vy = this.map.vertices[vertexIndex * 3 + 1];
    const vz = this.map.vertices[vertexIndex * 3 + 2];

    const s = (texInfo.vS[0] * vx + texInfo.vS[1] * vy + texInfo.vS[2] * vz + texInfo.fSShift) / texture.width;
    const t = (texInfo.vT[0] * vx + texInfo.vT[1] * vy + texInfo.vT[2] * vz + texInfo.fTShift) / texture.height;

    return [s, t];
  }

  // Array to track rendered faces
  renderedFaces = [];

  /**
   * Collect face geometry into per-texture groups for batched rendering.
   */
  collectFace(iFace) {
    if (this.renderedFaces[iFace]) return;
    this.renderedFaces[iFace] = true;

    const face = this.map.faces[iFace];

    const texInfo = this.map.textureInfo[face.iTextureInfo];
    const miptexIndex = texInfo.iMiptex;
    const texture = this.map.textures[miptexIndex];

    if (!texture || texture.width === 0 || texture.height === 0) return;

    // Skip trigger and clip textures (invisible)
    const texName = texture.name.toLowerCase();
    if (texName.startsWith('aaatrigger') || texName === 'clip' || texName === 'null') return;

    // Get or create the texture group
    if (!this.textureGroups.has(miptexIndex)) {
      this.textureGroups.set(miptexIndex, {
        vertices: [],
        colors: [],
        texCoords: [],
        indices: []
      });
    }
    const group = this.textureGroups.get(miptexIndex)!;

    // Sky textures and faces without lightmap get full brightness
    const isSky = texName.startsWith('sky');
    const hasLightmap = face.nStyles[0] !== 0xff;

    // Collect vertices for this face as a triangle fan → triangles
    const baseIndex = group.vertices.length / 3;
    const faceVertices: number[] = [];

    for (let i = 0; i < face.nEdges; i++) {
      const vertIndex = this.getIndex(i, face);
      const vx = this.map.vertices[vertIndex * 3];
      const vy = this.map.vertices[vertIndex * 3 + 1];
      const vz = this.map.vertices[vertIndex * 3 + 2];

      group.vertices.push(vx, vy, vz);

      // Lightmap color — sky and unlit faces get full brightness
      if (isSky || !hasLightmap) {
        group.colors.push(1.0, 1.0, 1.0);
      } else {
        const r = this.map.lighting[vertIndex * 3];
        const g = this.map.lighting[vertIndex * 3 + 1];
        const b = this.map.lighting[vertIndex * 3 + 2];
        // Use the lightmap value if available, otherwise a reasonable default
        group.colors.push(
          r !== undefined ? r : 0.7,
          g !== undefined ? g : 0.7,
          b !== undefined ? b : 0.7
        );
      }

      // Texture coordinates
      const [s, t] = this.calcTexCoord(vertIndex, texInfo, texture);
      group.texCoords.push(s, t);

      faceVertices.push(baseIndex + i);
    }

    // Convert triangle fan to triangles
    for (let i = 2; i < faceVertices.length; i++) {
      group.indices.push(faceVertices[0], faceVertices[i - 1], faceVertices[i]);
    }
  }

  collectLeaf(iLeaf) {
    const leaf = this.map.leaves[iLeaf];
    const n = leaf.nMarkSurfaces;
    for (let i = 0; i < n; i++) {
      this.collectFace(this.map.markSurfaces[leaf.iFirstMarkSurface + i]);
    }
  }

  renderInternal(iNode, iLeaf, pos) {
    if (iNode < 0) {
      if (iNode === -1) return;
      if (
        iLeaf > 0 &&
        this.map.visibility[iLeaf - 1] &&
        !this.map.visibility[iLeaf - 1][~iNode - 1]
      ) {
        return;
      }
      return this.collectLeaf(~iNode);
    }

    let location;
    let plane_index = this.map.nodes[iNode].iPlane;
    let plane = this.map.planes.planes[plane_index];

    switch (plane.nType) {
      case 0:
        location = pos[0] - plane.distance;
        break;
      case 1:
        location = pos[1] - plane.distance;
        break;
      case 2:
        location = pos[2] - plane.distance;
        break;
      default:
        location =
          this.map.planes.normals[3 * plane_index] * pos[0] +
          this.map.planes.normals[3 * plane_index + 1] * pos[1] +
          this.map.planes.normals[3 * plane_index + 2] * pos[2] -
          plane.distance;
    }

    const array = location > 0.0 ? [1, 0] : [0, 1];
    array.forEach(v => {
      this.renderInternal(
        this.map.nodes[iNode].iChildren[v],
        iLeaf,
        pos
      );
    });
  }

  render(pos) {
    try {
    this.gl.useProgram(this.shaderProgram);

    this.gl.enableVertexAttribArray(this.shaderProgram.vertexPositionAttribute);
    this.gl.enableVertexAttribArray(this.shaderProgram.vertexColorAttribute);
    this.gl.enableVertexAttribArray(this.shaderProgram.texCoordAttribute);

    // Set up matrices
    mat4.rotateX(GameInfo.mvMatrix, GameInfo.mvMatrix, -Math.PI / 2);
    mat4.rotateZ(GameInfo.mvMatrix, GameInfo.mvMatrix, Math.PI / 2);
    this.gl.uniformMatrix4fv(
      this.shaderProgram.pMatrixUniform,
      false,
      GameInfo.pMatrix
    );
    this.gl.uniformMatrix4fv(
      this.shaderProgram.mvMatrixUniform,
      false,
      GameInfo.mvMatrix
    );

    // Clear and collect visible faces into texture groups
    this.renderedFaces.length = 0;
    this.textureGroups.clear();

    let iLeaf = this.getLeafForPosition(pos, 0);
    this.renderInternal(0, iLeaf, pos);

    // Activate texture unit
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.uniform1i(this.shaderProgram.samplerUniform, 0);

    // Render each texture group
    this.textureGroups.forEach((group, miptexIndex) => {
      if (group.indices.length === 0) return;

      const hasTexture = this.glTextures[miptexIndex] != null;
      this.gl.uniform1i(this.shaderProgram.useTextureUniform, hasTexture ? 1 : 0);

      if (hasTexture) {
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.glTextures[miptexIndex]);
      }

      // Upload vertex data
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.vertexBuffer);
      this.gl.bufferData(
        this.gl.ARRAY_BUFFER,
        new Float32Array(group.vertices),
        this.gl.DYNAMIC_DRAW
      );
      this.gl.vertexAttribPointer(
        this.shaderProgram.vertexPositionAttribute,
        3,
        this.gl.FLOAT,
        false,
        0,
        0
      );

      // Upload color data
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.colorBuffer);
      this.gl.bufferData(
        this.gl.ARRAY_BUFFER,
        new Float32Array(group.colors),
        this.gl.DYNAMIC_DRAW
      );
      this.gl.vertexAttribPointer(
        this.shaderProgram.vertexColorAttribute,
        3,
        this.gl.FLOAT,
        false,
        0,
        0
      );

      // Upload texture coordinates
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.texCoordBuffer);
      this.gl.bufferData(
        this.gl.ARRAY_BUFFER,
        new Float32Array(group.texCoords),
        this.gl.DYNAMIC_DRAW
      );
      this.gl.vertexAttribPointer(
        this.shaderProgram.texCoordAttribute,
        2,
        this.gl.FLOAT,
        false,
        0,
        0
      );

      // Upload and draw indices — use Uint32 if any vertex index exceeds 65535
      const maxIndex = group.vertices.length / 3;
      const useUint32 = this.uint32Ext && maxIndex > 65535;

      if (maxIndex > 65535 && !this.uint32Ext) {
        // Can't render this group without uint32 support, skip
        return;
      }

      const indexData = useUint32
        ? new Uint32Array(group.indices)
        : new Uint16Array(group.indices);
      const indexType = useUint32
        ? this.gl.UNSIGNED_INT
        : this.gl.UNSIGNED_SHORT;

      this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
      this.gl.bufferData(
        this.gl.ELEMENT_ARRAY_BUFFER,
        indexData,
        this.gl.DYNAMIC_DRAW
      );

      this.gl.drawElements(
        this.gl.TRIANGLES,
        group.indices.length,
        indexType,
        0
      );
    });

    this.gl.disableVertexAttribArray(
      this.shaderProgram.vertexPositionAttribute
    );
    this.gl.disableVertexAttribArray(this.shaderProgram.vertexColorAttribute);
    this.gl.disableVertexAttribArray(this.shaderProgram.texCoordAttribute);
    } catch (e) {
      if (!(this as any)._errorLogged) {
        (this as any)._errorLogged = true;
        console.error('[MapRender] render error:', e);
      }
    }
  }
}
