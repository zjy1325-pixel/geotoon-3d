export function readHeightmapImageToElevations(
  file: File,
  gridSize: number,
  onLoaded: (heights: Float32Array, rockHardness: Float32Array) => void
): void {
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const off = document.createElement('canvas');
      off.width = gridSize;
      off.height = gridSize;
      const octx = off.getContext('2d');
      if (!octx) return;
      octx.drawImage(img, 0, 0, gridSize, gridSize);
      const pixels = octx.getImageData(0, 0, gridSize, gridSize).data;
      const heights = new Float32Array(gridSize * gridSize);
      const hardness = new Float32Array(gridSize * gridSize);
      for (let i = 0; i < gridSize * gridSize; i++) {
        const lum = (pixels[i * 4] * 0.299 + pixels[i * 4 + 1] * 0.587 + pixels[i * 4 + 2] * 0.114) / 255;
        heights[i] = -22 + lum * 118;
        hardness[i] = 0.4 + lum * 0.5;
      }
      onLoaded(heights, hardness);
    };
    img.src = String(ev.target?.result || '');
  };
  reader.readAsDataURL(file);
}
