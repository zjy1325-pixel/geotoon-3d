export interface BiomeInfo {
  name: string;
  rgb: [number, number, number];
}

export function getCompassDirectionName(deg: number): string {
  const dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
  return dirs[Math.round(deg / 45) % 8];
}

export function classifyCellBiome(
  h: number,
  seaLevel: number,
  snowLine: number,
  globalTemp: number,
  precip: number,
  flow: number,
  sediment: number
): BiomeInfo {
  const rel = h - seaLevel;
  if (rel < 0) return { name: '海洋', rgb: [56, 138, 200] };
  if (h >= snowLine && rel > 1.5) return { name: '冰川雪原', rgb: [242, 248, 255] };
  const t = globalTemp - rel * 0.42;
  const m = precip + (flow > 1.85 ? 360 : 0) + sediment * 90;
  if (t < 2) return { name: '寒带冻原', rgb: [168, 184, 173] };
  if (rel > 50) return { name: '高山裸岩', rgb: [148, 128, 112] };
  if (m < 260) return t > 16 ? { name: '热带荒漠', rgb: [227, 196, 122] } : { name: '温带戈壁', rgb: [191, 184, 138] };
  if (m < 520) return t > 18 ? { name: '稀树草原', rgb: [179, 201, 92] } : { name: '温带草原', rgb: [128, 194, 97] };
  if (t > 21) return { name: '热带雨林', rgb: [36, 138, 71] };
  if (t < 10) return { name: '寒温针叶林', rgb: [56, 125, 87] };
  return { name: '温带阔叶林', rgb: [82, 176, 87] };
}
