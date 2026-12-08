# 🌍 GeoToon-3D

[简体中文](./README.zh-CN.md)

**GeoToon-3D** is a zero-asset, procedural 3D cel-shaded geography sandbox & Earth-system simulator built with **Three.js + ES Modules**, combining interactive terrain tectonics, climate/hydrology evolution, and geography storytelling.

## ✨ Features

- **⚡ High-Res 112×112 Grid & Web Worker Hydrology**: Off-thread Priority-Flood lake pooling and D8 river routing keep rendering smooth while delivering crisp contours and valleys.
- **🌋 Tectonics, Volcanoes & Igneous Rock**: Sculpt terrain, trigger plate folding or rift faulting, and erupt flowing magma that cools into erosion-resistant basalt/granite peaks.
- **❄️ Creeping Glaciers & U-Shaped Valleys**: Cold climates accumulate 3D glacier tongues that creep downhill, scour wide U-shaped valleys, and leave moraine lakes upon retreat.
- **🌬️ Monsoon, Isohyets, Clouds & Sand Dunes**: 8-direction monsoon wind arrows, orographic rain & rain-shadow blocking, 3D cartoon clouds, rain/snowfall particles, and wind-aligned desert sand dunes.
- **🌲 Outlined Biomes, Delta Wetlands & Soil Retention**: Cel-shaded & black-outlined pine/broadleaf forests, river-delta cattail wetlands, autonomous ecosystem succession, and soil erosion simulation.
- **🎬 Creator Studio, Heightmap PNG & JSON Snapshots**: Import real DEM heightmap images, export/import `.json` sandbox saves, place 3D pins/routes/cross-sections, bind narration subtitles to camera keyframes, and record in `9:16` or clean mode (`H`).

## 📂 Project Structure

```text
src/
├── main.js                  # 3D cel-shaded renderer, shaders, brushes & UI
├── noise.js                 # Seeded PRNG & 2D FBM procedural noise
├── terrain/tectonics.js     # Plate folding & rift faulting generators
├── climate/biomes.js        # Climate biome classification & compass utils
├── hydrology/hydroWorker.js # Web Worker Priority-Flood lakes & D8 river network
└── studio/snapshot.js       # Heightmap PNG/JPG importer & sandbox serialization
```

## 🚀 Quick Start

Open via any static HTTP server (or GitHub Pages directly without a build step), or run with Vite:

```bash
npm install
npm run dev
```

## 📄 License

MIT
