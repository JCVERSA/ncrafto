import { renderBiomeAtlasBuffer } from '../data/biomeEngine121.ts';
import type { PlayerDimension } from '../types/panel.ts';

export interface BiomeWorkerRequest {
  requestId: number;
  cacheKey: string;
  seed: string;
  dimension: PlayerDimension;
  depthMode: 'surface' | 'cave';
  camX: number;
  camZ: number;
  scale: number;
  cssW: number;
  cssH: number;
  stepPx: number;
}

export interface BiomeWorkerResponse {
  requestId: number;
  cacheKey: string;
  cols: number;
  rows: number;
  rgba: Uint8ClampedArray;
}

self.onmessage = (event: MessageEvent<BiomeWorkerRequest>) => {
  const req = event.data;
  const result = renderBiomeAtlasBuffer({
    seed: req.seed,
    dimension: req.dimension,
    depthMode: req.depthMode,
    width: req.cssW,
    height: req.cssH,
    camX: req.camX,
    camZ: req.camZ,
    scale: req.scale,
    cssW: req.cssW,
    cssH: req.cssH,
    stepPx: req.stepPx,
  });

  const payload: BiomeWorkerResponse = {
    requestId: req.requestId,
    cacheKey: req.cacheKey,
    cols: result.cols,
    rows: result.rows,
    rgba: result.rgba,
  };
  self.postMessage(payload, { transfer: [result.rgba.buffer] });
};
