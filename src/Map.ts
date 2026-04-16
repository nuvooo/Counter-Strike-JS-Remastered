/**
 * Created by Vadym Yatsyuk on 25.02.18
 */

import { MapParser } from './parsers/MapParser';
import { MapRender } from './renderers/MapRender';
import { WadParser } from './parsers/WadParser';
import { download } from './util/download';

/**
 This file abstracts the call to cs.MapParser and cs.MapRender into a single
 class that performs both actions.
 **/

export class Map {
  mapData: any;
  mapRender: MapRender;

  constructor(public gl: any, public bspData: any) {
    this.mapData = MapParser.parse(bspData);
    this.mapRender = new MapRender(gl, this.mapData);

    // Load WAD textures in the background to fill in missing textures
    this.loadWadTextures();
  }

  /**
   * Load WAD files referenced by the map and replace placeholder textures
   */
  async loadWadTextures() {
    const entities = this.mapData.entities;
    if (!entities || !entities[0] || !entities[0].wad) return;

    const wadPaths: string[] = entities[0].wad;

    // Collect all WAD textures from all WAD files first
    const allWadTextures = new window.Map();

    // Also collect unique WAD filenames to load
    const wadFileNames = new Set<string>();
    for (const wadPath of wadPaths) {
      if (!wadPath || !wadPath.trim()) continue;
      const fileName = wadPath.replace(/\\/g, '/').split('/').pop();
      if (fileName && fileName.endsWith('.wad')) {
        wadFileNames.add(fileName.toLowerCase());
      }
    }

    // Count how many textures still need WAD data
    const missingTextures = new Set<string>();
    for (const tex of this.mapData.textures) {
      if (tex.offsets[0] === 0) {
        missingTextures.add(tex.name.toLowerCase());
      }
    }

    if (missingTextures.size === 0) {
      console.log('All textures embedded in BSP, no WAD loading needed');
      return;
    }

    console.log(`Need ${missingTextures.size} textures from WAD files: ${Array.from(wadFileNames).join(', ')}`);

    for (const fileName of wadFileNames) {
      try {
        const wadData = await download<ArrayBuffer>(
          `cstrike/${fileName}`,
          'arraybuffer',
          true
        );
        if (!wadData) continue;

        const wadTextures = WadParser.parse(new Uint8Array(wadData));
        console.log(`Parsed ${fileName}: ${wadTextures.size} textures`);

        wadTextures.forEach((tex, name) => {
          allWadTextures.set(name, tex);
        });
      } catch (e) {
        console.warn(`Could not load WAD: ${fileName}`, e);
      }
    }

    // Now replace placeholder textures
    let replaced = 0;
    for (let i = 0; i < this.mapData.textures.length; i++) {
      const tex = this.mapData.textures[i];
      if (tex.offsets[0] === 0) {
        const wadTex = allWadTextures.get(tex.name.toLowerCase());
        if (wadTex) {
          tex.data = wadTex.data;
          tex.width = wadTex.width;
          tex.height = wadTex.height;
          replaced++;
        } else {
          console.warn(`Texture not found in any WAD: ${tex.name}`);
        }
      }
    }

    console.log(`Replaced ${replaced}/${missingTextures.size} textures from WAD files`);

    if (replaced > 0) {
      this.mapRender.uploadTextures();
    }
  }

  getSpawn() {
    const r = Math.floor(Math.random() * 2);

    if (r) {
      const ctSpawn = this.mapData.entities.filter(
        o => o.classname === 'info_player_start'
      );
      return ctSpawn[Math.floor(Math.random() * (ctSpawn.length + 1))];
    }
    const tSpawn = this.mapData.entities.filter(
      o => o.classname === 'info_player_deathmatch'
    );
    return tSpawn[Math.floor(Math.random() * (tSpawn.length + 1))];
  }

  /**
   Render the map as seen from the "pos" position
   **/
  render(pos: any) {
    if (this.mapRender) {
      this.mapRender.render(pos);
    }
  }
}
