import { DataReader } from '../util/DataReader';

/**
 * Parser for Half-Life WAD3 files.
 * WAD files contain textures referenced by BSP maps.
 * Format: http://hlbsp.sourceforge.net/index.php?content=waddef
 */

interface WadTexture {
  name: string;
  width: number;
  height: number;
  data: Uint8Array; // RGBA
}

export class WadParser {
  /**
   * Parse a WAD3 file and return a map of texture name → RGBA data
   */
  static parse(data: Uint8Array): Map<string, WadTexture> {
    const textures = new Map<string, WadTexture>();

    // WAD header: magic (4), numLumps (4), dirOffset (4)
    const magic = String.fromCharCode(data[0], data[1], data[2], data[3]);
    if (magic !== 'WAD3') {
      console.warn('Invalid WAD file, magic:', magic);
      return textures;
    }

    const numLumps = DataReader.readInteger(data, 4);
    const dirOffset = DataReader.readInteger(data, 8);

    // Each directory entry is 32 bytes
    for (let i = 0; i < numLumps; i++) {
      const entryOffset = dirOffset + i * 32;

      const lumpOffset = DataReader.readInteger(data, entryOffset);
      const diskSize = DataReader.readInteger(data, entryOffset + 4);
      const fullSize = DataReader.readInteger(data, entryOffset + 8);
      const type = data[entryOffset + 12];
      const compression = data[entryOffset + 13];
      const name = DataReader.readBinaryString(data, entryOffset + 16, 16).toLowerCase();

      // Type 0x43 = miptex (the texture type we care about)
      if (type !== 0x43) continue;

      try {
        const texture = WadParser.parseMiptex(data, lumpOffset, name);
        if (texture) {
          textures.set(name, texture);
        }
      } catch (e) {
        console.warn(`Failed to parse WAD texture: ${name}`, e);
      }
    }

    return textures;
  }

  /**
   * Parse a single miptex entry from WAD data
   */
  static parseMiptex(data: Uint8Array, offset: number, entryName: string): WadTexture | null {
    // Miptex header: name(16), width(4), height(4), offsets[4](16)
    const name = DataReader.readBinaryString(data, offset, 16).toLowerCase();
    const width = DataReader.readInteger(data, offset + 16);
    const height = DataReader.readInteger(data, offset + 20);

    if (width <= 0 || height <= 0 || width > 4096 || height > 4096) {
      return null;
    }

    const offset1 = DataReader.readInteger(data, offset + 24);
    const offset4 = DataReader.readInteger(data, offset + 36);

    if (offset1 <= 0) return null;

    const pixelCount = width * height;
    const pixelDataStart = offset + offset1;

    // Palette follows after mip3 data + 2 bytes
    const mip3Size = (width >> 3) * (height >> 3);
    const paletteOffset = offset + offset4 + mip3Size + 2;

    // Read palette
    const palette = new Uint8Array(256 * 3);
    for (let i = 0; i < 256 * 3; i++) {
      palette[i] = data[paletteOffset + i];
    }

    // Convert to RGBA
    const rgba = new Uint8Array(pixelCount * 4);
    const isFenceTexture = name.startsWith('{');
    for (let i = 0; i < pixelCount; i++) {
      const colorIndex = data[pixelDataStart + i];
      rgba[i * 4] = palette[colorIndex * 3];
      rgba[i * 4 + 1] = palette[colorIndex * 3 + 1];
      rgba[i * 4 + 2] = palette[colorIndex * 3 + 2];
      rgba[i * 4 + 3] = (isFenceTexture && colorIndex === 255) ? 0 : 255;
    }

    return { name, width, height, data: rgba };
  }
}
