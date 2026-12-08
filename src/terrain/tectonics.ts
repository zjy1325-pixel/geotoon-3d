import { Noise2D } from '../noise';

export function applyTectonicFolding(heights: Float32Array, rockHardness: Float32Array, gridSize: number): void {
  const angle = Math.random() * Math.PI;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const n = new Noise2D(Math.floor(Math.random() * 9999));
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const nx = (c / (gridSize - 1)) * 2 - 1;
      const nz = (r / (gridSize - 1)) * 2 - 1;
      const dAxis = nx * ca + nz * sa + n.noise(nx * 2.5, nz * 2.5) * 0.22;
      const env = Math.exp(-Math.pow(dAxis * 3.1, 2));
      const folds = (0.65 + 0.35 * Math.cos(dAxis * 22.0)) * env * 28.0;
      const idx = r * gridSize + c;
      heights[idx] = Math.min(115, heights[idx] + folds);
      rockHardness[idx] = Math.min(1.0, rockHardness[idx] + env * 0.3);
    }
  }
}

export function applyTectonicFaulting(heights: Float32Array, gridSize: number): void {
  const angle = Math.random() * Math.PI;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const n = new Noise2D(Math.floor(Math.random() * 9999));
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const nx = (c / (gridSize - 1)) * 2 - 1;
      const nz = (r / (gridSize - 1)) * 2 - 1;
      const dAxis = nx * ca + nz * sa + n.noise(nx * 3.0, nz * 3.0) * 0.18;
      const graben = Math.exp(-Math.pow(dAxis * 6.5, 2)) * 32.0;
      const horst = Math.exp(-Math.pow((Math.abs(dAxis) - 0.22) * 6.5, 2)) * 14.0;
      const idx = r * gridSize + c;
      heights[idx] = Math.max(-35, Math.min(115, heights[idx] + horst - graben));
    }
  }
}
