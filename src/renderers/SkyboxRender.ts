import { mat4 } from 'gl-matrix';
import { GameInfo } from '../GameInfo';
import { download } from '../util/download';

/**
 * Renders a skybox using 6 TGA textures from CS 1.6.
 * TGA files are 24-bit uncompressed BGR images.
 */
export class SkyboxRender {
  gl: any;
  shaderProgram: any;
  vertexBuffer: any;
  texCoordBuffer: any;
  indexBuffer: any;
  textures: WebGLTexture[] = [];
  ready = false;

  vertexShader =
    'attribute vec3 aPosition;' +
    'attribute vec2 aTexCoord;' +
    'varying vec2 vTexCoord;' +
    'uniform mat4 uPMatrix;' +
    'uniform mat4 uMVMatrix;' +
    'void main(void) {' +
    '  vec4 pos = uPMatrix * uMVMatrix * vec4(aPosition, 1.0);' +
    '  gl_Position = pos.xyww;' + // z = w → depth = 1.0 (max), only draws where nothing else did
    '  vTexCoord = aTexCoord;' +
    '}';

  fragmentShader =
    'precision mediump float;' +
    'varying vec2 vTexCoord;' +
    'uniform sampler2D uSampler;' +
    'void main(void) {' +
    '  gl_FragColor = texture2D(uSampler, vTexCoord);' +
    '}';

  constructor(gl: any) {
    this.gl = gl;
    this.vertexBuffer = gl.createBuffer();
    this.texCoordBuffer = gl.createBuffer();
    this.indexBuffer = gl.createBuffer();
    this.shaderProgram = this.initShader();
  }

  initShader() {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, this.vertexShader);
    gl.compileShader(vs);

    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, this.fragmentShader);
    gl.compileShader(fs);

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);

    prog.aPosition = gl.getAttribLocation(prog, 'aPosition');
    prog.aTexCoord = gl.getAttribLocation(prog, 'aTexCoord');
    prog.uPMatrix = gl.getUniformLocation(prog, 'uPMatrix');
    prog.uMVMatrix = gl.getUniformLocation(prog, 'uMVMatrix');
    prog.uSampler = gl.getUniformLocation(prog, 'uSampler');

    return prog;
  }

  /**
   * Parse a TGA file (uncompressed 24-bit BGR) and return RGBA pixel data + dimensions
   */
  parseTga(data: ArrayBuffer): { width: number; height: number; pixels: Uint8Array } | null {
    const view = new DataView(data);
    const idLength = view.getUint8(0);
    const imageType = view.getUint8(2);
    const width = view.getUint16(12, true);
    const height = view.getUint16(14, true);
    const depth = view.getUint8(16);

    if (imageType !== 2) {
      console.warn('Unsupported TGA type:', imageType);
      return null;
    }

    const bytesPerPixel = depth / 8;
    const pixelOffset = 18 + idLength;
    const raw = new Uint8Array(data, pixelOffset);
    const pixels = new Uint8Array(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // TGA is stored bottom-to-top, flip it
        const srcIdx = (y * width + x) * bytesPerPixel;
        const dstIdx = ((height - 1 - y) * width + x) * 4;
        pixels[dstIdx] = raw[srcIdx + 2];     // R (from BGR)
        pixels[dstIdx + 1] = raw[srcIdx + 1]; // G
        pixels[dstIdx + 2] = raw[srcIdx];     // B
        pixels[dstIdx + 3] = 255;             // A
      }
    }

    return { width, height, pixels };
  }

  async load(skyname: string) {
    const gl = this.gl;
    // CS 1.6 sky sides: front, back, up, down, right, left
    const sides = ['ft', 'bk', 'up', 'dn', 'rt', 'lf'];

    for (const side of sides) {
      try {
        const data = await download<ArrayBuffer>(
          `cstrike/gfx/env/${skyname}${side}.tga`,
          'arraybuffer',
          true
        );

        const tga = this.parseTga(data);
        if (!tga) continue;

        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tga.width, tga.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, tga.pixels);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        this.textures.push(tex);
      } catch (e) {
        console.warn(`Could not load sky texture: ${skyname}${side}.tga`);
        this.textures.push(null);
      }
    }

    this.ready = this.textures.some(t => t != null);
    if (this.ready) {
      console.log(`Skybox loaded: ${skyname}`);
    }
  }

  render() {
    if (!this.ready) return;

    const gl = this.gl;
    const S = 1;

    // 6 faces — order: ft, bk, up, dn, rt, lf
    const faces = [
      { verts: [-S,-S,-S, -S,-S,S, -S,S,S, -S,S,-S], uvs: [0,0, 1,0, 1,1, 0,1] },
      { verts: [S,-S,S, S,-S,-S, S,S,-S, S,S,S], uvs: [0,0, 1,0, 1,1, 0,1] },
      { verts: [-S,S,-S, -S,S,S, S,S,S, S,S,-S], uvs: [0,0, 1,0, 1,1, 0,1] },
      { verts: [-S,-S,S, -S,-S,-S, S,-S,-S, S,-S,S], uvs: [0,0, 1,0, 1,1, 0,1] },
      { verts: [S,-S,-S, -S,-S,-S, -S,S,-S, S,S,-S], uvs: [0,0, 1,0, 1,1, 0,1] },
      { verts: [-S,-S,S, S,-S,S, S,S,S, -S,S,S], uvs: [0,0, 1,0, 1,1, 0,1] },
    ];

    const indices = [0, 1, 2, 0, 2, 3];

    // Save current GL state
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);

    gl.useProgram(this.shaderProgram);

    // Depth func LEQUAL so skybox draws at depth=1.0 (set by xyww trick in shader)
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);

    // Build MV matrix: rotation only, no translation (skybox follows camera)
    const mvMatrix = mat4.clone(GameInfo.mvMatrix);
    // Remove translation — keep only rotation
    mvMatrix[12] = 0;
    mvMatrix[13] = 0;
    mvMatrix[14] = 0;
    // Apply BSP coordinate transform
    mat4.rotateX(mvMatrix, mvMatrix, -Math.PI / 2);
    mat4.rotateZ(mvMatrix, mvMatrix, Math.PI / 2);

    gl.uniformMatrix4fv(this.shaderProgram.uPMatrix, false, GameInfo.pMatrix);
    gl.uniformMatrix4fv(this.shaderProgram.uMVMatrix, false, mvMatrix);

    gl.enableVertexAttribArray(this.shaderProgram.aPosition);
    gl.enableVertexAttribArray(this.shaderProgram.aTexCoord);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.shaderProgram.uSampler, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    for (let i = 0; i < 6; i++) {
      if (!this.textures[i]) continue;

      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(faces[i].verts), gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(this.shaderProgram.aPosition, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.texCoordBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(faces[i].uvs), gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(this.shaderProgram.aTexCoord, 2, gl.FLOAT, false, 0, 0);

      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }

    gl.disableVertexAttribArray(this.shaderProgram.aPosition);
    gl.disableVertexAttribArray(this.shaderProgram.aTexCoord);

    // Restore GL state exactly
    gl.depthFunc(gl.LESS);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(prevProgram);
  }
}
