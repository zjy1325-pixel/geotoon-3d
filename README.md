# 🌍 GeoToon-3D

[简体中文](./README.zh-CN.md)

**GeoToon-3D** is a zero-asset, procedural 3D cel-shaded geography sandbox & climate/hydrology simulator built with **Three.js + TypeScript + Vite**, designed for interactive exploration and geography storytelling.

## ✨ Features

- **🧱 Cel-Shaded 3D Diorama**: Cutaway rock base, stepped cel-shaded terrain, anti-aliased surface contour lines, and animated Wind-Waker-style water caustics with coastal foam.
- **⛰️ Terrain Sculpting & Presets**: Raise, lower, smooth, flatten, undo, and 6 procedural presets (*Archipelago, Volcano, Canyon, Hills, Hexi Corridor, East African Rift*).
- **🌬️ Monsoon, Isohyets & 3D Weather**: 8-direction monsoon wind arrows, orographic rain & rain-shadow blocking, 3D cartoon clouds, rain/snowfall particles, and a live 2D Marching Squares map (Elevation / Precipitation / Biomes).
- **💧 Hydrology & Glacial Snowmelt**: Priority-Flood lake pooling, continuous 3D river ribbons, real-time Pipe-Model shallow water spawning (`💧 生成水`), snowline-linked glacial meltwater, and simulation time-scale (`0x–5x`).
- **🌲 Outlined Vegetation, Biomes & Erosion**: Cel-shaded & black-outlined pine/broadleaf trees, rock hardness & alluvial sediment deposition, autonomous climate-driven ecosystem succession, and vegetation soil-erosion protection.
- **🎬 Storytelling & Creator Studio**: 3D location pins, animated 3D route arrows, interactive cross-section elevation profile, camera keyframe playback, `9:16` portrait guide, and clean recording mode (`H`).

## 🚀 Quick Start

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## 🌐 GitHub Pages Deployment

Push to `main` and enable **Settings → Pages → Source: GitHub Actions**. The included `.github/workflows/deploy.yml` builds and publishes `./dist` automatically.

## 📄 License

MIT
