/**
 * Created by Vadym Yatsyuk on 25.02.18
 */
import { mat4 } from 'gl-matrix';

import { Map } from './Map';
import { Player } from './Player';
import { SkyboxRender } from './renderers/SkyboxRender';

export type GameInfoType = { gl: any, player: Player, map: Map, skybox: SkyboxRender, mvMatrix: mat4, pMatrix: mat4 };

export const GameInfo: GameInfoType = {
  gl: null,
  player: null,
  map: null,
  skybox: null,
  mvMatrix: mat4.create(),
  pMatrix: mat4.create()
};
