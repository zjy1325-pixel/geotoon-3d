import { Noise2D } from './noise.js';
import { applyTectonicFolding, applyTectonicFaulting } from './terrain/tectonics.js';
import { classifyCellBiome, getCompassDirectionName } from './climate/biomes.js';
import { createHydrologyWorker } from './hydrology/hydroWorker.js';
import { readHeightmapImageToElevations } from './studio/snapshot.js';

const THREE = window.THREE;
void applyTectonicFolding; void applyTectonicFaulting; void classifyCellBiome; void getCompassDirectionName; void createHydrologyWorker; void readHeightmapImageToElevations;

      // ==========================================
      // 2. 全局沙盘状态
      // ==========================================
      const GRID_SIZE = 96;
      const WORLD_SIZE = 40;
      const HEIGHT_SCALE = 0.16;
      const BASE_BOTTOM = -7.0;

      const state = {
        seed: 42,
        preset: 'archipelago',
        tool: 'raise',
        brushRadius: 6.0,
        brushStrength: 0.45,
        show3DContours: true,
        show2DContours: true,
        showWater: true,
        contourInterval: 10,
        seaLevel: 0,
        heights: new Float32Array(GRID_SIZE * GRID_SIZE),
        precip: new Float32Array(GRID_SIZE * GRID_SIZE),
        moisture: new Float32Array(GRID_SIZE * GRID_SIZE),
        vegetation: new Float32Array(GRID_SIZE * GRID_SIZE),
        waterSource: new Float32Array(GRID_SIZE * GRID_SIZE),
        waterDepth: new Float32Array(GRID_SIZE * GRID_SIZE),
        flow: new Float32Array(GRID_SIZE * GRID_SIZE),
        flowNext: new Int32Array(GRID_SIZE * GRID_SIZE).fill(-1),
        lakeDepth: new Float32Array(GRID_SIZE * GRID_SIZE),
        meltShare: new Float32Array(GRID_SIZE * GRID_SIZE),
        rockHardness: new Float32Array(GRID_SIZE * GRID_SIZE),
        sediment: new Float32Array(GRID_SIZE * GRID_SIZE),
        lavaDepth: new Float32Array(GRID_SIZE * GRID_SIZE),
        glacierIce: new Float32Array(GRID_SIZE * GRID_SIZE),
        globalTemp: 18,
        autoEcosystem: true,
        showRivers: true,
        snowLine: 68,
        meltRate: 1.0,
        timeScale: 1.0,
        erosionActive: false,
        lastErosionRate: 0,
        mapMode: 'elev',
        showWindAnim: true,
        showClouds: true,
        showRainAnim: true,
        show3DPrecip: false,
        windFromDeg: 135,
        windStrength: 1.0,
        precipInterval: 200,
        undoStack: [],
        flattenTarget: 15,
        minElev: 0,
        maxElev: 0,
        minPrecip: 0,
        maxPrecip: 0,
        timeOfDay: 10.5,
        dayNightAuto: false
      };

      // ==========================================
      // 3. Three.js 场景初始化
      // ==========================================
      const container = document.getElementById('viewport-container');
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xdbeafe);

      const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 300);

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setSize(window.innerWidth, window.innerHeight);
      container.appendChild(renderer.domElement);

      const dirLight = new THREE.DirectionalLight(0xffffff, 0.9);
      dirLight.position.set(24, 34, 20);
      scene.add(dirLight);
      const ambientLight = new THREE.AmbientLight(0xffffff, 0.55);
      scene.add(ambientLight);

      // Cel-shaded Sun, Moon & Starfield for Day-Night Cycle
      const sunOrbMesh = new THREE.Mesh(
        new THREE.SphereGeometry(3.4, 14, 14),
        new THREE.MeshBasicMaterial({ color: 0xfde047 })
      );
      const moonOrbMesh = new THREE.Mesh(
        new THREE.SphereGeometry(2.6, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
      );
      scene.add(sunOrbMesh, moonOrbMesh);

      const STAR_COUNT = 180;
      const starPos = new Float32Array(STAR_COUNT * 3);
      for (let i = 0; i < STAR_COUNT; i++) {
        const theta = ((i * 137.508) % 360) * (Math.PI / 180);
        const phi = Math.acos(0.18 + 0.80 * (((i * 73) % 100) / 100));
        const r = 135;
        starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = r * Math.cos(phi);
        starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      }
      const starsGeo = new THREE.BufferGeometry();
      starsGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const starsMat = new THREE.PointsMaterial({ color: 0xf8fafc, size: 1.35, transparent: true, opacity: 0.0, sizeAttenuation: true });
      const starsPoints = new THREE.Points(starsGeo, starsMat);
      scene.add(starsPoints);

      const camCtrl = {
        theta: Math.PI * 0.25,
        phi: Math.PI * 0.30,
        radius: 56,
        target: new THREE.Vector3(0, 1.5, 0),
        update() {
          const sinPhi = Math.sin(this.phi);
          camera.position.set(
            this.target.x + this.radius * sinPhi * Math.sin(this.theta),
            this.target.y + this.radius * Math.cos(this.phi),
            this.target.z + this.radius * sinPhi * Math.cos(this.theta)
          );
          camera.lookAt(this.target);
        },
        reset() {
          this.theta = Math.PI * 0.25;
          this.phi = Math.PI * 0.30;
          this.radius = 56;
          this.target.set(0, 1.5, 0);
          this.update();
        }
      };
      camCtrl.update();

      // ==========================================
      // 4. 3D 地形网格 + 卡通描边着色器
      // ==========================================
      const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, GRID_SIZE - 1, GRID_SIZE - 1);
      terrainGeo.rotateX(-Math.PI / 2);
      terrainGeo.setAttribute('aPrecip', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      terrainGeo.setAttribute('aFlow', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      terrainGeo.setAttribute('aLakeDepth', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      terrainGeo.setAttribute('aDynWater', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      terrainGeo.setAttribute('aSediment', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      terrainGeo.setAttribute('aLava', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      terrainGeo.setAttribute('aGlacier', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));

      const terrainUniforms = {
        uLightDir: { value: new THREE.Vector3(0.6, 0.85, 0.5).normalize() },
        uSunTint: { value: new THREE.Color(1.08, 1.05, 0.98) },
        uShadowTint: { value: new THREE.Color(0.75, 0.79, 0.90) },
        uArtStyle: { value: 0.0 },
        uSeaLevel: { value: state.seaLevel },
        uSnowLine: { value: state.snowLine },
        uGlobalTemp: { value: state.globalTemp },
        uTime: { value: 0.0 },
        uWindVec: { value: new THREE.Vector2(-0.707, -0.707) },
        uContourInterval: { value: state.contourInterval },
        uPrecipInterval: { value: state.precipInterval },
        uShowContours: { value: 1.0 },
        uShowPrecip: { value: 0.0 },
        uShowRivers: { value: 1.0 },
        uBrushPos: { value: new THREE.Vector2(999, 999) },
        uBrushRadius: { value: state.brushRadius },
        uShowBrush: { value: 0.0 }
      };

      const terrainMat = new THREE.ShaderMaterial({
        uniforms: terrainUniforms,
        extensions: { derivatives: true },
        vertexShader: `
          attribute float aPrecip;
          attribute float aFlow;
          attribute float aLakeDepth;
          attribute float aDynWater;
          attribute float aSediment;
          attribute float aLava;
          attribute float aGlacier;
          varying vec3 vNormal;
          varying vec3 vWorldPos;
          varying vec4 vData1;
          varying vec4 vData2;
          void main() {
            vNormal = normalize(normal);
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            vData1 = vec4(position.y / ${HEIGHT_SCALE.toFixed(4)}, aPrecip, aFlow, aLakeDepth);
            vData2 = vec4(aDynWater, aSediment, aLava, aGlacier);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform vec3 uLightDir;
          uniform vec3 uSunTint;
          uniform vec3 uShadowTint;
          uniform float uArtStyle;
          uniform float uSeaLevel;
          uniform float uSnowLine;
          uniform float uGlobalTemp;
          uniform float uTime;
          uniform vec2 uWindVec;
          uniform float uContourInterval;
          uniform float uPrecipInterval;
          uniform float uShowContours;
          uniform float uShowPrecip;
          uniform float uShowRivers;
          uniform vec2 uBrushPos;
          uniform float uBrushRadius;
          uniform float uShowBrush;

          varying vec3 vNormal;
          varying vec3 vWorldPos;
          varying vec4 vData1;
          varying vec4 vData2;

          vec3 getBiomeColor(float h, float vPrecip, float vFlow, float vSediment) {
            float rel = h - uSeaLevel;
            if (rel < -6.0) return vec3(0.22, 0.49, 0.72);
            if (rel < 0.0)  return vec3(0.45, 0.73, 0.85);
            if (h >= uSnowLine && rel > 1.5) return vec3(0.95, 0.98, 1.0);
            if (rel < 3.2)  return vec3(0.95, 0.88, 0.62);

            float localTemp = uGlobalTemp - rel * 0.42;
            float effMoisture = vPrecip + (vFlow > 1.2 ? 320.0 : 0.0) + vSediment * 90.0;

            vec3 col;
            if (localTemp < 2.0) {
              col = vec3(0.58, 0.68, 0.56); // 寒带冻原/高寒草甸
            } else if (rel > 50.0) {
              col = vec3(0.58, 0.50, 0.44); // 高山裸岩
            } else if (effMoisture < 260.0) {
              col = localTemp > 16.0 ? vec3(0.90, 0.78, 0.47) : vec3(0.76, 0.72, 0.54);
              // 强风干旱区风成沙丘纹理 (垂直于风向波状推进)
              float duneCoord = dot(vWorldPos.xz, normalize(uWindVec + vec2(0.001))) * 3.4 + sin(dot(vWorldPos.xz, vec2(-uWindVec.y, uWindVec.x)) * 1.6) * 0.8 - uTime * 0.35;
              float duneShade = smoothstep(-0.4, 0.6, sin(duneCoord));
              col = mix(col * 0.88, col * 1.07, duneShade);
            } else if (effMoisture < 520.0) {
              col = localTemp > 18.0 ? vec3(0.70, 0.79, 0.36) : vec3(0.50, 0.76, 0.38); // 稀树草原 / 温带草原
            } else if (localTemp > 21.0) {
              col = vec3(0.14, 0.54, 0.28); // 热带雨林深绿
            } else if (localTemp < 10.0) {
              col = vec3(0.22, 0.49, 0.34); // 针叶林泰加绿
            } else {
              col = vec3(0.32, 0.69, 0.34); // 温带阔叶林
            }

            // 河流冲积泥沙/三角洲肥沃土层叠加
            if (vSediment > 0.25 && rel < 28.0) {
              float sedMix = smoothstep(0.25, 2.2, vSediment) * 0.45;
              col = mix(col, vec3(0.48, 0.64, 0.30), sedMix);
            }
            return col;
          }

          vec3 getPrecipColor3D(float p) {
            if (p < 250.0)  return vec3(0.95, 0.85, 0.52);
            if (p < 550.0)  return vec3(0.66, 0.87, 0.54);
            if (p < 950.0)  return vec3(0.28, 0.76, 0.66);
            if (p < 1400.0) return vec3(0.20, 0.56, 0.86);
            return vec3(0.18, 0.31, 0.72);
          }

          void main() {
            float vElev = vData1.x;
            float vPrecip = vData1.y;
            float vFlow = vData1.z;
            float vLakeDepth = vData1.w;
            float vDynWater = vData2.x;
            float vSediment = vData2.y;
            float vLava = vData2.z;
            float vGlacier = vData2.w;

            vec3 base = uShowPrecip > 0.5 ? getPrecipColor3D(vPrecip) : getBiomeColor(vElev, vPrecip, vFlow, vSediment);

            // 动态冰川冰舌覆盖 (浅冰蓝赛璐珞光泽 + 冰裂隙条纹)
            if (vGlacier > 0.08 && uShowPrecip < 0.5) {
              float gMix = smoothstep(0.08, 0.65, vGlacier);
              float crevasse = smoothstep(0.65, 0.92, sin(vWorldPos.x * 3.5 + vWorldPos.z * 3.2));
              vec3 iceCol = mix(vec3(0.76, 0.92, 0.99), vec3(0.95, 0.99, 1.0), crevasse);
              base = mix(base, iceCol, gMix * 0.92);
            }

            // 河流、高山湖泊与实时动态水流渲染
            if (uShowRivers > 0.5 && vElev > uSeaLevel - 0.5) {
              if (vDynWater > 0.06) {
                float dynMix = smoothstep(0.06, 0.8, vDynWater);
                vec3 dynCol = mix(vec3(0.22, 0.78, 0.98), vec3(0.04, 0.52, 0.92), smoothstep(0.5, 3.5, vDynWater));
                base = mix(base, dynCol, 0.55 + dynMix * 0.42);
              } else if (vLakeDepth > 0.75) {
                float lakeMix = smoothstep(0.75, 2.5, vLakeDepth);
                base = mix(base, vec3(0.18, 0.68, 0.95), 0.72 + lakeMix * 0.22);
              }
            }

            // 画风着色适配: 0=经典卡通, 1=低多边形微缩模型 (参考图), 2=绘本水彩
            vec3 shadeN = normalize(vNormal);
            float creaseEdge = 0.0;
            if (uArtStyle > 0.5 && uArtStyle < 1.5) {
              #ifdef GL_OES_standard_derivatives
                vec3 dpdx = dFdx(vWorldPos);
                vec3 dpdy = dFdy(vWorldPos);
                vec3 faceN = normalize(cross(dpdy, dpdx));
                if (dot(faceN, shadeN) < 0.0) faceN = -faceN;
                float nDiff = 1.0 - clamp(dot(faceN, shadeN), 0.0, 1.0);
                creaseEdge = smoothstep(0.06, 0.24, nDiff);
                shadeN = faceN;
              #endif
              // 参考图微缩低模调色：清新草绿、暖灰岩峰与柔亮高光
              float lum = dot(base, vec3(0.299, 0.587, 0.114));
              vec3 lpBase = base;
              if (base.g > base.r * 1.08 && base.g > base.b * 1.1) {
                lpBase = mix(base, vec3(0.50, 0.77, 0.28), 0.42);
              } else if (lum > 0.85) {
                lpBase = vec3(0.96, 0.98, 1.0);
              } else if (base.r > base.b * 1.15 && lum < 0.7) {
                lpBase = mix(base, vec3(0.56, 0.52, 0.49), 0.35);
              }
              base = lpBase;
            } else if (uArtStyle >= 1.5) {
              // 绘本水彩柔和粉彩调色
              base = mix(base, vec3(0.94, 0.91, 0.85), 0.18);
            }

            float ndl = dot(shadeN, normalize(uLightDir));
            vec3 lightTint = uShadowTint;
            if (uArtStyle >= 1.5) {
              lightTint = mix(uShadowTint * 1.06, uSunTint * 0.98, smoothstep(-0.25, 0.72, ndl));
            } else {
              vec3 midTint = mix(uShadowTint, uSunTint, 0.66);
              vec3 midLowTint = mix(uShadowTint, uSunTint, 0.30);
              if (ndl > 0.62) lightTint = uSunTint;
              else if (ndl > 0.22) lightTint = midTint;
              else if (ndl > -0.15) lightTint = midLowTint;
            }
            vec3 color = base * lightTint;
            if (creaseEdge > 0.01) {
              color = mix(color, vec3(0.14, 0.17, 0.22), creaseEdge * 0.24);
            }

            if (uShowContours > 0.5) {
              float fieldVal = uShowPrecip > 0.5 ? vPrecip : vElev;
              float interval = uShowPrecip > 0.5 ? max(uPrecipInterval, 50.0) : max(uContourInterval, 1.0);
              float majorMul = uShowPrecip > 0.5 ? 4.0 : 5.0;
              float coord = fieldVal / interval;
              float majorCoord = fieldVal / (interval * majorMul);

              #ifdef GL_OES_standard_derivatives
                float rawFw = fwidth(coord);
                float fw = max(rawFw, 0.015);
                float fracC = fract(coord - 0.5) - 0.5;
                float line = abs(fracC) / fw;
                float contourAlpha = (1.0 - smoothstep(0.0, 1.2, line)) * smoothstep(0.005, 0.018, rawFw);

                float rawFwMajor = fwidth(majorCoord);
                float fwMajor = max(rawFwMajor, 0.012);
                float fracM = fract(majorCoord - 0.5) - 0.5;
                float lineMajor = abs(fracM) / fwMajor;
                float majorAlpha = (1.0 - smoothstep(0.0, 1.75, lineMajor)) * smoothstep(0.003, 0.012, rawFwMajor);
                float hiEdge = (1.0 - smoothstep(0.0, 1.6, abs(fracM - fwMajor * 1.3) / fwMajor)) * smoothstep(0.003, 0.012, rawFwMajor);
              #else
                float d = abs(fract(coord - 0.5) - 0.5);
                float contourAlpha = 1.0 - smoothstep(0.02, 0.06, d);
                float dMajor = abs(fract(majorCoord - 0.5) - 0.5);
                float majorAlpha = 1.0 - smoothstep(0.015, 0.045, dMajor);
                float hiEdge = 0.0;
              #endif

              vec3 lineColor = uShowPrecip > 0.5 ? vec3(0.10, 0.18, 0.34) : vec3(0.08, 0.11, 0.18);
              color = mix(color, color * 1.16 + vec3(0.05), hiEdge * 0.42);
              color = mix(color, lineColor, clamp(contourAlpha * 0.34 + majorAlpha * 0.80, 0.0, 0.86));
            }

            if (uShowBrush > 0.5) {
              float dist = distance(vWorldPos.xz, uBrushPos);
              float ring = smoothstep(0.28, 0.0, abs(dist - uBrushRadius));
              color = mix(color, vec3(0.98, 0.80, 0.08), ring * 0.95);
              if (dist < uBrushRadius) {
                color = mix(color, vec3(1.0, 0.95, 0.5), 0.08);
              }
            }

            // 火山炽热熔岩自发光渲染 (不受阴影变暗，带脉动炙热岩浆纹)
            if (vLava > 0.04) {
              float pulse = 0.5 + 0.5 * sin(uTime * 4.5 + vWorldPos.x * 3.0 + vWorldPos.z * 3.0);
              vec3 crust = vec3(0.28, 0.09, 0.06);
              vec3 magma = mix(vec3(0.96, 0.26, 0.05), vec3(1.0, 0.82, 0.15), smoothstep(0.25, 1.4, vLava) * (0.65 + 0.35 * pulse));
              float lavaMask = smoothstep(0.04, 0.22, vLava);
              color = mix(color, mix(crust, magma, 0.82), lavaMask);
            }

            gl_FragColor = vec4(color, 1.0);
          }
        `
      });

      const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
      scene.add(terrainMesh);

      const skirtGeo = new THREE.BufferGeometry();
      const skirtUniforms = {
        uArtStyle: { value: 0.0 },
        uBaseBottom: { value: BASE_BOTTOM }
      };
      const skirtMat = new THREE.ShaderMaterial({
        uniforms: skirtUniforms,
        side: THREE.DoubleSide,
        vertexShader: `
          attribute vec3 color;
          varying vec3 vColor;
          varying vec3 vWorldPos;
          void main() {
            vColor = color;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uArtStyle;
          uniform float uBaseBottom;
          varying vec3 vColor;
          varying vec3 vWorldPos;
          void main() {
            vec3 col = vColor;
            if (uArtStyle > 0.5 && uArtStyle < 1.5) {
              // 参考图微缩地质剖面层理：草坡边 -> 浅黄土 -> 暖赭粘土 -> 深褐岩层 -> 暗灰基岩
              float wave = sin(vWorldPos.x * 0.22) * 0.25 + cos(vWorldPos.z * 0.22) * 0.25;
              float h = vWorldPos.y - uBaseBottom + wave;
              vec3 strata = vec3(0.27, 0.29, 0.35);
              if (h > 4.2) strata = vec3(0.68, 0.52, 0.34);
              else if (h > 2.8) strata = vec3(0.56, 0.39, 0.25);
              else if (h > 1.4) strata = vec3(0.42, 0.30, 0.22);
              float seam = abs(fract((h + 0.05) / 1.4) - 0.5);
              float ink = 1.0 - smoothstep(0.0, 0.045, seam);
              col = mix(strata, vec3(0.12, 0.14, 0.19), ink * 0.65);
            } else if (uArtStyle >= 1.5) {
              col = mix(vColor, vec3(0.72, 0.64, 0.56), 0.35);
            }
            gl_FragColor = vec4(col, 1.0);
          }
        `
      });
      const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
      scene.add(skirtMesh);

      const basePlateGeo = new THREE.BoxGeometry(WORLD_SIZE + 0.6, 1.0, WORLD_SIZE + 0.6);
      const basePlateMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
      const basePlate = new THREE.Mesh(basePlateGeo, basePlateMat);
      basePlate.position.y = BASE_BOTTOM - 0.5;
      scene.add(basePlate);

      const borderLineMat = new THREE.LineBasicMaterial({ color: 0x0f172a });
      const borderLinesGroup = new THREE.Group();
      scene.add(borderLinesGroup);

      const oceanHeightData = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
      const oceanHeightTex = new THREE.DataTexture(oceanHeightData, GRID_SIZE, GRID_SIZE, THREE.RGBAFormat);
      oceanHeightTex.minFilter = THREE.LinearFilter;
      oceanHeightTex.magFilter = THREE.LinearFilter;
      oceanHeightTex.needsUpdate = true;

      const waterUniforms = {
        uTime: { value: 0.0 },
        uSeaLevel: { value: state.seaLevel },
        uHeightTex: { value: oceanHeightTex },
        uSkyTint: { value: new THREE.Color(1.0, 1.0, 1.0) }
      };
      const waterGeo = new THREE.BoxGeometry(WORLD_SIZE - 0.05, 1.0, WORLD_SIZE - 0.05);
      const waterMat = new THREE.ShaderMaterial({
        uniforms: waterUniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec3 vWorldPos;
          varying vec3 vLocalNorm;
          void main() {
            vLocalNorm = normal;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uSeaLevel;
          uniform sampler2D uHeightTex;
          uniform vec3 uSkyTint;
          varying vec3 vWorldPos;
          varying vec3 vLocalNorm;

          float hash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float vnoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
          }

          // 有机无重复感的焦散水波网格
          float organicCaustics(vec2 p, float t) {
            mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
            vec2 q = p * 0.42;
            vec2 warp = vec2(vnoise(q + vec2(t * 0.28, -t * 0.19)), vnoise(q * 1.3 + vec2(-t * 0.22, t * 0.31)));
            vec2 p1 = q + warp * 0.85 + vec2(t * 0.14, t * 0.09);
            vec2 p2 = (rot * q) * 1.45 - warp * 0.75 + vec2(-t * 0.11, t * 0.16);
            float r1 = 1.0 - abs(vnoise(p1) * 2.0 - 1.0);
            float r2 = 1.0 - abs(vnoise(p2) * 2.0 - 1.0);
            float web = pow(r1 * r2, 2.2);
            return smoothstep(0.28, 0.72, web);
          }

          void main() {
            if (vLocalNorm.y > 0.5) {
              vec2 mapUv = clamp((vWorldPos.xz + ${(WORLD_SIZE * 0.5).toFixed(2)}) / ${WORLD_SIZE.toFixed(2)}, 0.0, 1.0);
              float terrainH = texture2D(uHeightTex, mapUv).r * 150.0 - 35.0;
              float depth = max(0.0, uSeaLevel - terrainH);

              // 水深梯度色：浅滩碧蓝 -> 近海天蓝 -> 深海靛蓝
              vec3 shallowCol = vec3(0.22, 0.82, 0.96);
              vec3 midCol = vec3(0.06, 0.60, 0.89);
              vec3 deepCol = vec3(0.03, 0.40, 0.75);
              vec3 col = mix(shallowCol, midCol, smoothstep(0.5, 6.0, depth));
              col = mix(col, deepCol, smoothstep(6.0, 20.0, depth));

              // 有机流动焦散亮线 (绝无瓦片重复感)
              float caustic = organicCaustics(vWorldPos.xz, uTime);
              col = mix(col, vec3(0.76, 0.96, 1.0), caustic * 0.34);

              // 海岸线动态白沫浪花环
              float shoreNoise = vnoise(vWorldPos.xz * 0.9 + vec2(uTime * 0.4, -uTime * 0.3));
              float foamBand = (1.0 - smoothstep(0.15, 1.85 + shoreNoise * 0.9, depth)) * step(0.02, depth);
              float rippleRing = smoothstep(0.72, 0.92, sin(depth * 3.8 - uTime * 2.4 + shoreNoise * 2.5)) * (1.0 - smoothstep(0.5, 3.6, depth));
              col = mix(col, vec3(0.97, 0.99, 1.0), clamp(foamBand * 0.78 + rippleRing * 0.42, 0.0, 0.9));

              float alpha = mix(0.52, 0.78, smoothstep(0.0, 12.0, depth));
              gl_FragColor = vec4(col * uSkyTint, alpha);
            } else {
              gl_FragColor = vec4(vec3(0.03, 0.42, 0.74) * uSkyTint, 0.58);
            }
          }
        `
      });
      const waterMesh = new THREE.Mesh(waterGeo, waterMat);
      scene.add(waterMesh);

      // 3D 独立抬升动态水流/湖泊网格 (带白色浪花边缘与卡通水波高光)
      const dynWaterGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, GRID_SIZE - 1, GRID_SIZE - 1);
      dynWaterGeo.rotateX(-Math.PI / 2);
      dynWaterGeo.setAttribute('aWaterAmt', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      dynWaterGeo.setAttribute('aMeltRatio', new THREE.BufferAttribute(new Float32Array(GRID_SIZE * GRID_SIZE), 1));
      const dynWaterUniforms = {
        uTime: { value: 0.0 },
        uShowRivers: { value: 1.0 }
      };
      const dynWaterMat = new THREE.ShaderMaterial({
        uniforms: dynWaterUniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          attribute float aWaterAmt;
          attribute float aMeltRatio;
          varying vec3 vNormal;
          varying vec3 vWorldPos;
          varying float vWaterAmt;
          varying float vMeltRatio;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            vWaterAmt = aWaterAmt;
            vMeltRatio = aMeltRatio;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uShowRivers;
          varying vec3 vNormal;
          varying vec3 vWorldPos;
          varying float vWaterAmt;
          varying float vMeltRatio;
          void main() {
            if (uShowRivers < 0.5 || vWaterAmt < 0.05) discard;

            // 有机非重复水波纹理与高光
            vec2 p = vWorldPos.xz * 0.85;
            float n1 = fract(sin(dot(floor(p), vec2(127.1, 311.7))) * 43758.5453);
            float w1 = sin(vWorldPos.x * 1.9 + sin(vWorldPos.z * 1.3 + uTime * 2.2) + uTime * 2.8);
            float w2 = cos(vWorldPos.z * 2.1 + sin(vWorldPos.x * 1.5 - uTime * 1.9) - uTime * 2.3);
            float ripple = w1 * 0.5 + w2 * 0.5;
            float spec = smoothstep(0.68, 0.92, ripple) * (0.65 + 0.35 * sin(uTime * 1.7 + n1 * 6.28));

            // 坡度光照与浅水岸边泡沫
            vec3 lightDir = normalize(vec3(0.6, 0.85, 0.5));
            float ndl = dot(normalize(vNormal), lightDir);
            float shade = 0.88 + smoothstep(0.2, 0.8, ndl) * 0.16;
            float foamEdge = (1.0 - smoothstep(0.05, 0.20, vWaterAmt)) * 0.65;

            vec3 rainShallow = vec3(0.20, 0.80, 0.98);
            vec3 rainDeep = vec3(0.03, 0.46, 0.86);
            vec3 meltShallow = vec3(0.38, 0.94, 0.95);
            vec3 meltDeep = vec3(0.05, 0.70, 0.82);

            vec3 shallow = mix(rainShallow, meltShallow, vMeltRatio);
            vec3 deep = mix(rainDeep, meltDeep, vMeltRatio);
            vec3 col = mix(shallow, deep, smoothstep(0.18, 2.4, vWaterAmt)) * shade;
            col = mix(col, vec3(0.98, 1.0, 1.0), clamp(foamEdge + spec * 0.68, 0.0, 0.92));

            float alpha = smoothstep(0.05, 0.14, vWaterAmt) * clamp(0.78 + vWaterAmt * 0.10, 0.75, 0.94);
            gl_FragColor = vec4(col, alpha);
          }
        `
      });
      const dynWaterMesh = new THREE.Mesh(dynWaterGeo, dynWaterMat);
      scene.add(dynWaterMesh);

      // 连续 3D 河流丝带网格 (彻底消除斜向格子断续虚线感，上游细下游宽)
      const riverRibbonGeo = new THREE.BufferGeometry();
      const riverRibbonMat = new THREE.ShaderMaterial({
        uniforms: dynWaterUniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `
          attribute float aMelt;
          attribute float aSide;
          attribute float aFlowU;
          varying vec3 vWorldPos;
          varying float vMelt;
          varying float vSide;
          varying float vFlowU;
          void main() {
            vMelt = aMelt;
            vSide = aSide;
            vFlowU = aFlowU;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uShowRivers;
          varying vec3 vWorldPos;
          varying float vMelt;
          varying float vSide;
          varying float vFlowU;
          void main() {
            if (uShowRivers < 0.5) discard;
            float edgeDist = abs(vSide); // 0=河心, 1=河岸
            // 顺流向移动的动态水波流线 (Chevron / 流向条纹)
            float streamPhase = vFlowU * 4.5 - uTime * 4.8 + edgeDist * 1.6;
            float flowStreak = smoothstep(0.45, 0.92, sin(streamPhase) * 0.6 + sin(vFlowU * 9.0 - uTime * 7.2 + vSide * 4.0) * 0.4);
            float centerStreak = flowStreak * (1.0 - smoothstep(0.0, 0.72, edgeDist));

            vec3 rainCenter = vec3(0.04, 0.48, 0.88);
            vec3 rainEdge = vec3(0.24, 0.80, 0.98);
            vec3 meltCenter = vec3(0.06, 0.68, 0.84);
            vec3 meltEdge = vec3(0.44, 0.95, 0.98);

            vec3 cCenter = mix(rainCenter, meltCenter, vMelt);
            vec3 cEdge = mix(rainEdge, meltEdge, vMelt);
            vec3 col = mix(cCenter, cEdge, smoothstep(0.18, 0.80, edgeDist));

            // 河心动态白亮流线 + 岸边白沫 + 最外圈卡通深青描边
            float bankFoam = smoothstep(0.68, 0.86, edgeDist) * (1.0 - smoothstep(0.86, 0.96, edgeDist));
            float bankInk = smoothstep(0.86, 0.96, edgeDist);
            col = mix(col, vec3(0.95, 0.99, 1.0), clamp(centerStreak * 0.58 + bankFoam * 0.75, 0.0, 0.92));
            col = mix(col, vec3(0.05, 0.24, 0.42), bankInk * 0.72);

            float alpha = (1.0 - smoothstep(0.93, 1.0, edgeDist)) * 0.94;
            gl_FragColor = vec4(col, alpha);
          }
        `
      });
      const MAX_RIVER_VERTS = 18000;
      const _riverPosArr = new Float32Array(MAX_RIVER_VERTS * 3);
      const _riverMeltArr = new Float32Array(MAX_RIVER_VERTS);
      const _riverSideArr = new Float32Array(MAX_RIVER_VERTS);
      const _riverFlowUArr = new Float32Array(MAX_RIVER_VERTS);
      const _riverPosAttr = new THREE.BufferAttribute(_riverPosArr, 3);
      const _riverMeltAttr = new THREE.BufferAttribute(_riverMeltArr, 1);
      const _riverSideAttr = new THREE.BufferAttribute(_riverSideArr, 1);
      const _riverFlowUAttr = new THREE.BufferAttribute(_riverFlowUArr, 1);
      _riverPosAttr.setUsage(THREE.DynamicDrawUsage);
      _riverMeltAttr.setUsage(THREE.DynamicDrawUsage);
      _riverSideAttr.setUsage(THREE.DynamicDrawUsage);
      _riverFlowUAttr.setUsage(THREE.DynamicDrawUsage);
      riverRibbonGeo.setAttribute('position', _riverPosAttr);
      riverRibbonGeo.setAttribute('aMelt', _riverMeltAttr);
      riverRibbonGeo.setAttribute('aSide', _riverSideAttr);
      riverRibbonGeo.setAttribute('aFlowU', _riverFlowUAttr);

      const riverRibbonMesh = new THREE.Mesh(riverRibbonGeo, riverRibbonMat);
      riverRibbonMesh.frustumCulled = false;
      scene.add(riverRibbonMesh);

      function updateRiverRibbonMesh() {
        const step = WORLD_SIZE / (GRID_SIZE - 1);
        const half = WORLD_SIZE * 0.5;
        const RIVER_MIN = 1.65;
        let vCount = 0;

        const pushV = (x, y, z, m, side, fu) => {
          if (vCount >= MAX_RIVER_VERTS) return;
          const pOff = vCount * 3;
          _riverPosArr[pOff] = x;
          _riverPosArr[pOff + 1] = y;
          _riverPosArr[pOff + 2] = z;
          _riverMeltArr[vCount] = m;
          _riverSideArr[vCount] = side;
          _riverFlowUArr[vCount] = fu;
          vCount++;
        };

        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            if (vCount + 6 > MAX_RIVER_VERTS) break;
            const u = r * GRID_SIZE + c;
            const fl = state.flow[u];
            if (fl < RIVER_MIN || state.heights[u] <= state.seaLevel - 0.5) continue;
            const v = state.flowNext[u];
            if (v < 0) continue;

            const vr = Math.floor(v / GRID_SIZE);
            const vc = v % GRID_SIZE;
            const x1 = -half + c * step;
            const z1 = -half + r * step;
            const y1 = Math.max(state.heights[u], state.seaLevel) * HEIGHT_SCALE + 0.17;

            const x2 = -half + vc * step;
            const z2 = -half + vr * step;
            const y2 = Math.max(state.heights[v], state.seaLevel) * HEIGHT_SCALE + 0.17;

            const dx = x2 - x1, dz = z2 - z1;
            const len = Math.hypot(dx, dz) || 1;
            const nx = -dz / len, nz = dx / len;

            const w1 = Math.min(0.68, 0.13 + (fl - RIVER_MIN) * 0.14);
            const fl2 = Math.max(fl, state.flow[v]);
            const w2 = Math.min(0.72, 0.13 + (fl2 - RIVER_MIN) * 0.14);
            const ext = 0.16;
            const ax = x1 - (dx / len) * (w1 * ext);
            const az = z1 - (dz / len) * (w1 * ext);
            const bx = x2 + (dx / len) * (w2 * ext);
            const bz = z2 + (dz / len) * (w2 * ext);

            const m1 = state.meltShare[u];
            const m2 = state.meltShare[v];
            const fu1 = (c + r * 0.7) * 0.25;
            const fu2 = fu1 + len;

            pushV(ax - nx * w1, y1, az - nz * w1, m1, -1, fu1);
            pushV(ax + nx * w1, y1, az + nz * w1, m1,  1, fu1);
            pushV(bx - nx * w2, y2, bz - nz * w2, m2, -1, fu2);

            pushV(ax + nx * w1, y1, az + nz * w1, m1,  1, fu1);
            pushV(bx + nx * w2, y2, bz + nz * w2, m2,  1, fu2);
            pushV(bx - nx * w2, y2, bz - nz * w2, m2, -1, fu2);
          }
        }

        riverRibbonGeo.setDrawRange(0, vCount);
        _riverPosAttr.needsUpdate = true;
        _riverMeltAttr.needsUpdate = true;
        _riverSideAttr.needsUpdate = true;
        _riverFlowUAttr.needsUpdate = true;
      }

      const _rawWaterSurf = new Float32Array(GRID_SIZE * GRID_SIZE);
      const _rawWaterAmt = new Float32Array(GRID_SIZE * GRID_SIZE);
      function updateDynWaterMesh() {
        const pos = dynWaterGeo.attributes.position;
        const amtAttr = dynWaterGeo.attributes.aWaterAmt;
        const meltAttr = dynWaterGeo.attributes.aMeltRatio;
        const N = GRID_SIZE * GRID_SIZE;

        for (let i = 0; i < N; i++) {
          const h = state.heights[i];
          const dw = state.waterDepth[i];
          const lk = state.lakeDepth[i];
          const totalW = Math.max(dw, lk);
          if (totalW > 0.05 && h > state.seaLevel - 0.8) {
            _rawWaterAmt[i] = totalW;
            _rawWaterSurf[i] = h + Math.min(7.0, totalW * 0.85);
          } else {
            _rawWaterAmt[i] = 0;
            _rawWaterSurf[i] = h - 0.4;
          }
        }

        // 平滑水面高度并让紧邻水体的干岸顶点贴合水岸线，消除锯齿三角面
        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            const i = r * GRID_SIZE + c;
            if (_rawWaterAmt[i] > 0) {
              let sumS = _rawWaterSurf[i] * 2;
              let cnt = 2;
              const dirs4 = [[-1,0],[1,0],[0,-1],[0,1]];
              for (const [dr, dc] of dirs4) {
                const nr = r + dr, nc = c + dc;
                if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
                  const ni = nr * GRID_SIZE + nc;
                  if (_rawWaterAmt[ni] > 0) {
                    sumS += _rawWaterSurf[ni];
                    cnt++;
                  }
                }
              }
              pos.setY(i, (sumS / cnt) * HEIGHT_SCALE + 0.04);
              amtAttr.array[i] = _rawWaterAmt[i];
              meltAttr.array[i] = state.meltShare[i];
            } else {
              // 若周围有水，保持水面高度平滑延伸入岸坡，避免陡峭穿模（零数组分配）
              let maxNbSurf = -999;
              if (r > 0) { const ni = i - GRID_SIZE; if (_rawWaterAmt[ni] > 0 && _rawWaterSurf[ni] > maxNbSurf) maxNbSurf = _rawWaterSurf[ni]; }
              if (r < GRID_SIZE - 1) { const ni = i + GRID_SIZE; if (_rawWaterAmt[ni] > 0 && _rawWaterSurf[ni] > maxNbSurf) maxNbSurf = _rawWaterSurf[ni]; }
              if (c > 0) { const ni = i - 1; if (_rawWaterAmt[ni] > 0 && _rawWaterSurf[ni] > maxNbSurf) maxNbSurf = _rawWaterSurf[ni]; }
              if (c < GRID_SIZE - 1) { const ni = i + 1; if (_rawWaterAmt[ni] > 0 && _rawWaterSurf[ni] > maxNbSurf) maxNbSurf = _rawWaterSurf[ni]; }
              const yVal = maxNbSurf > -900 ? Math.min(state.heights[i] - 0.05, maxNbSurf) : (state.heights[i] - 0.35);
              pos.setY(i, yVal * HEIGHT_SCALE);
              amtAttr.array[i] = 0;
              meltAttr.array[i] = 0;
            }
          }
        }
        pos.needsUpdate = true;
        amtAttr.needsUpdate = true;
        meltAttr.needsUpdate = true;
        dynWaterGeo.computeVertexNormals();
        updateRiverRibbonMesh();
      }

      const waterEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(WORLD_SIZE, 0.02, WORLD_SIZE)),
        new THREE.LineBasicMaterial({ color: 0x0284c7 })
      );
      scene.add(waterEdges);

      function updateWaterVisual() {
        const seaY = state.seaLevel * HEIGHT_SCALE;
        const bottomY = BASE_BOTTOM + 0.1;
        const h = Math.max(0.1, seaY - bottomY);
        waterMesh.scale.y = h;
        waterMesh.position.y = bottomY + h * 0.5;
        waterMesh.visible = state.showWater;
        waterEdges.position.y = seaY;
        waterEdges.visible = state.showWater;
        terrainUniforms.uSeaLevel.value = state.seaLevel;
        waterUniforms.uSeaLevel.value = state.seaLevel;
      }

      function updateSkirtGeometry() {
        const pos = terrainGeo.attributes.position;
        const positions = [];
        const colors = [];
        const edgePoints = [];

        const pushVert = (x, y, z, r, g, b) => {
          positions.push(x, y, z);
          colors.push(r, g, b);
        };

        const addQuad = (x1, y1, z1, x2, y2, z2) => {
          const topR = 0.55, topG = 0.43, topB = 0.34;
          const botR = 0.25, botG = 0.29, botB = 0.36;
          pushVert(x1, y1, z1, topR, topG, topB);
          pushVert(x2, y2, z2, topR, topG, topB);
          pushVert(x1, BASE_BOTTOM, z1, botR, botG, botB);

          pushVert(x2, y2, z2, topR, topG, topB);
          pushVert(x2, BASE_BOTTOM, z2, botR, botG, botB);
          pushVert(x1, BASE_BOTTOM, z1, botR, botG, botB);

          edgePoints.push(x1, y1, z1, x2, y2, z2);
        };

        for (let i = 0; i < GRID_SIZE - 1; i++) {
          let a = i, b = i + 1;
          addQuad(pos.getX(a), pos.getY(a), pos.getZ(a), pos.getX(b), pos.getY(b), pos.getZ(b));
          a = (GRID_SIZE - 1) * GRID_SIZE + i; b = a + 1;
          addQuad(pos.getX(b), pos.getY(b), pos.getZ(b), pos.getX(a), pos.getY(a), pos.getZ(a));
          a = i * GRID_SIZE; b = (i + 1) * GRID_SIZE;
          addQuad(pos.getX(b), pos.getY(b), pos.getZ(b), pos.getX(a), pos.getY(a), pos.getZ(a));
          a = i * GRID_SIZE + (GRID_SIZE - 1); b = (i + 1) * GRID_SIZE + (GRID_SIZE - 1);
          addQuad(pos.getX(a), pos.getY(a), pos.getZ(a), pos.getX(b), pos.getY(b), pos.getZ(b));
        }

        const half = WORLD_SIZE / 2;
        const corners = [
          [0, -half, -half],
          [GRID_SIZE - 1, half, -half],
          [(GRID_SIZE - 1) * GRID_SIZE, -half, half],
          [GRID_SIZE * GRID_SIZE - 1, half, half]
        ];
        for (const [idx, cx, cz] of corners) {
          edgePoints.push(cx, pos.getY(idx), cz, cx, BASE_BOTTOM, cz);
        }

        skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        skirtGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        skirtGeo.computeVertexNormals();

        while (borderLinesGroup.children.length) borderLinesGroup.remove(borderLinesGroup.children[0]);
        const lineGeo = new THREE.BufferGeometry();
        lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePoints, 3));
        borderLinesGroup.add(new THREE.LineSegments(lineGeo, borderLineMat));
      }

      // ==========================================
      // 5. 地形数据同步与统计
      // ==========================================
      // ==========================================
      // 5B. 季风地形阻挡与降水模拟 (迎风坡地形雨 + 背风坡雨影)
      // ==========================================
      function getWindDirVector() {
        // 0°=北风(向南吹 +Z), 90°=东风(向西吹 -X), 135°=东南风(向西北 -X,-Z)
        const rad = (state.windFromDeg * Math.PI) / 180;
        const fromX = Math.sin(rad);
        const fromZ = -Math.cos(rad);
        return { dx: -fromX, dz: -fromZ };
      }

      function computePrecipitation() {
        const wv = getWindDirVector();
        terrainUniforms.uWindVec.value.set(wv.dx, wv.dz);
        if (!state.showWindAnim) {
          state.precip.fill(0);
          state.moisture.fill(0);
          const pAttr = terrainGeo.attributes.aPrecip;
          pAttr.array.fill(0);
          pAttr.needsUpdate = true;
          state.minPrecip = 0;
          state.maxPrecip = 0;
          return;
        }
        const { dx, dz } = getWindDirVector();
        const raw = new Float32Array(GRID_SIZE * GRID_SIZE);
        const moistureGrid = new Float32Array(GRID_SIZE * GRID_SIZE);

        // 沿风向射线步进：从迎风边界扫向背风边界
        const maxSteps = Math.ceil(GRID_SIZE * 1.5);
        const sampleH = (c, r) => {
          const ic = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(c)));
          const ir = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(r)));
          return state.heights[ir * GRID_SIZE + ic];
        };

        // 对每个网格点逆风回溯一条路径，模拟水汽被迎风坡抬升消耗与高地形阻挡
        const traceLen = 28;
        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            let moisture = 1.0 * state.windStrength;
            let localRain = 0;
            // 从迎风上游 traceLen 步向当前点推进
            let prevH = sampleH(c - dx * traceLen, r - dz * traceLen);
            for (let step = traceLen - 1; step >= 0; step--) {
              const sc = c - dx * step;
              const sr = r - dz * step;
              if (sc < 0 || sc > GRID_SIZE - 1 || sr < 0 || sr > GRID_SIZE - 1) {
                // 边界外视为开阔海洋季风水汽源
                moisture = Math.min(1.35 * state.windStrength, moisture + 0.05);
                prevH = state.seaLevel;
                continue;
              }
              const h = sampleH(sc, sr);
              if (h <= state.seaLevel) {
                // 经过海面：蒸发补充水汽
                moisture = Math.min(1.4 * state.windStrength, moisture + 0.055);
                localRain = 0.28 * moisture;
              } else {
                const slope = h - prevH;
                const altFactor = Math.max(0, (h - state.seaLevel) / 90);
                if (slope > 0.35) {
                  // 迎风坡抬升：形成强地形雨并快速消耗水汽
                  const lift = Math.min(1.0, slope / 5.5);
                  localRain = moisture * (0.45 + lift * 1.45 + altFactor * 0.4);
                  moisture = Math.max(0.05, moisture - localRain * 0.25);
                } else if (slope < -0.35) {
                  // 背风坡下沉：焚风雨影效应，降水锐减
                  localRain = moisture * 0.10;
                  moisture = Math.max(0.05, moisture - 0.01);
                } else {
                  // 平原与缓坡：季风带来充沛常规降水，水汽衰减缓慢
                  localRain = moisture * (0.42 + altFactor * 0.30);
                  moisture = Math.max(0.08, moisture - localRain * 0.022);
                }
              }
              prevH = h;
            }
            const idx = r * GRID_SIZE + c;
            raw[idx] = Math.max(30, Math.min(2400, localRain * 1150));
            moistureGrid[idx] = moisture;
          }
        }

        // 2轮 3x3 平滑，使等降水量线自然圆润
        let src = raw;
        let dst = new Float32Array(GRID_SIZE * GRID_SIZE);
        for (let pass = 0; pass < 2; pass++) {
          for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
              let sum = 0, cnt = 0;
              for (let dr = -1; dr <= 1; dr++) {
                for (let dc = -1; dc <= 1; dc++) {
                  const nr = r + dr, nc = c + dc;
                  if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
                    sum += src[nr * GRID_SIZE + nc];
                    cnt++;
                  }
                }
              }
              dst[r * GRID_SIZE + c] = sum / cnt;
            }
          }
          const tmp = src; src = dst; dst = tmp;
        }

        let minP = Infinity, maxP = -Infinity;
        const pAttr = terrainGeo.attributes.aPrecip;
        for (let i = 0; i < state.precip.length; i++) {
          const p = src[i];
          state.precip[i] = p;
          state.moisture[i] = moistureGrid[i];
          pAttr.array[i] = p;
          if (p < minP) minP = p;
          if (p > maxP) maxP = p;
        }
        pAttr.needsUpdate = true;
        state.minPrecip = minP;
        state.maxPrecip = maxP;
      }

      // ==========================================
      // 5B-2. 地表水文模拟 (Priority-Flood 洼地蓄水成湖 + 径流汇水成河)
      // ==========================================
      function computeHydrology() {
        const N = GRID_SIZE * GRID_SIZE;
        const visited = new Uint8Array(N);
        const spillH = new Float32Array(N);
        // 轻量二叉最小堆，保证 < 1ms 完成 72x72 洼地填充
        const heapIdx = [];
        const heapVal = [];
        const pushHeap = (idx, val) => {
          heapIdx.push(idx);
          heapVal.push(val);
          let i = heapIdx.length - 1;
          while (i > 0) {
            const p = (i - 1) >> 1;
            if (heapVal[p] <= heapVal[i]) break;
            [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
            [heapVal[p], heapVal[i]] = [heapVal[i], heapVal[p]];
            i = p;
          }
        };
        const popHeap = () => {
          const topIdx = heapIdx[0];
          const lastIdx = heapIdx.pop();
          const lastVal = heapVal.pop();
          if (heapIdx.length > 0) {
            heapIdx[0] = lastIdx;
            heapVal[0] = lastVal;
            let i = 0, len = heapIdx.length;
            while (true) {
              let l = i * 2 + 1, r = l + 1, smallest = i;
              if (l < len && heapVal[l] < heapVal[smallest]) smallest = l;
              if (r < len && heapVal[r] < heapVal[smallest]) smallest = r;
              if (smallest === i) break;
              [heapIdx[i], heapIdx[smallest]] = [heapIdx[smallest], heapIdx[i]];
              [heapVal[i], heapVal[smallest]] = [heapVal[smallest], heapVal[i]];
              i = smallest;
            }
          }
          return topIdx;
        };

        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            const idx = r * GRID_SIZE + c;
            const h = state.heights[idx];
            if (r === 0 || r === GRID_SIZE - 1 || c === 0 || c === GRID_SIZE - 1 || h <= state.seaLevel) {
              visited[idx] = 1;
              spillH[idx] = Math.max(h, state.seaLevel);
              pushHeap(idx, spillH[idx]);
            }
          }
        }

        const dirs = [
          [-1, 0], [1, 0], [0, -1], [0, 1],
          [-1, -1], [-1, 1], [1, -1], [1, 1]
        ];

        while (heapIdx.length > 0) {
          const u = popHeap();
          const ur = Math.floor(u / GRID_SIZE);
          const uc = u % GRID_SIZE;
          const uSpill = spillH[u];
          for (const [dr, dc] of dirs) {
            const nr = ur + dr, nc = uc + dc;
            if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
            const v = nr * GRID_SIZE + nc;
            if (visited[v]) continue;
            visited[v] = 1;
            spillH[v] = Math.max(state.heights[v], uSpill + 0.001);
            pushHeap(v, spillH[v]);
          }
        }

        // 计算流量累积 (降雨径流 + 高山冰雪融水)：从高到低排序
        const order = new Int32Array(N);
        state.flowNext.fill(-1);
        const accum = new Float32Array(N);
        const meltAccum = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          order[i] = i;
          const h = state.heights[i];
          if (h > state.seaLevel) {
            const rainIn = (state.precip[i] / 1500) + state.waterSource[i];
            let meltIn = 0;
            if (state.meltRate > 0 && h >= state.snowLine && h > state.seaLevel + 2) {
              // 雪线以上积雪缓慢融化，需在山谷汇流后才形成明显河流
              meltIn = state.meltRate * 0.22 * (1.0 + (h - state.snowLine) / 38.0);
            }
            accum[i] = rainIn + meltIn;
            meltAccum[i] = meltIn;
          }
        }
        order.sort((a, b) => spillH[b] - spillH[a]);

        for (let k = 0; k < N; k++) {
          const u = order[k];
          if (state.heights[u] <= state.seaLevel) continue;
          const ur = Math.floor(u / GRID_SIZE);
          const uc = u % GRID_SIZE;
          let bestIdx = -1;
          let bestH = spillH[u];
          for (const [dr, dc] of dirs) {
            const nr = ur + dr, nc = uc + dc;
            if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
            const v = nr * GRID_SIZE + nc;
            if (spillH[v] < bestH) {
              bestH = spillH[v];
              bestIdx = v;
            }
          }
          state.flowNext[u] = bestIdx;
          if (bestIdx !== -1) {
            accum[bestIdx] += accum[u];
            meltAccum[bestIdx] += meltAccum[u];
          }
        }

        const flowAttr = terrainGeo.attributes.aFlow;
        const lakeAttr = terrainGeo.attributes.aLakeDepth;
        for (let i = 0; i < N; i++) {
          const depth = Math.max(0, spillH[i] - state.heights[i]);
          const validLake = (depth > 0.75 && accum[i] > 2.2) ? depth : 0;
          state.lakeDepth[i] = validLake;
          const normFlow = state.heights[i] > state.seaLevel ? Math.log2(1 + accum[i] * 0.26) : 0;
          state.flow[i] = normFlow;
          state.meltShare[i] = accum[i] > 0.05 ? Math.min(1.0, meltAccum[i] / accum[i]) : 0;
          flowAttr.array[i] = normFlow;
          lakeAttr.array[i] = validLake;
        }
        flowAttr.needsUpdate = true;
        lakeAttr.needsUpdate = true;
      }

      // 3D 醒目卡通季风箭头系统 (InstancedMesh 立体风羽，湿润青蓝 vs 干燥雨影橙黄)
      const WIND_COUNT = 96;
      const windShape = new THREE.Shape();
      // 沿 +X 轴方向的流线型箭头几何体
      windShape.moveTo(-1.1, -0.14);
      windShape.lineTo(0.35, -0.14);
      windShape.lineTo(0.35, -0.38);
      windShape.lineTo(1.15, 0.0);
      windShape.lineTo(0.35, 0.38);
      windShape.lineTo(0.35, 0.14);
      windShape.lineTo(-1.1, 0.14);
      windShape.closePath();

      const windGeo = new THREE.ExtrudeGeometry(windShape, { depth: 0.16, bevelEnabled: false });
      windGeo.rotateX(-Math.PI / 2);
      windGeo.center();

      const windMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92
      });
      const windInstanced = new THREE.InstancedMesh(windGeo, windMat, WIND_COUNT);
      windInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(windInstanced);

      const windSeeds = [];
      for (let i = 0; i < WIND_COUNT; i++) {
        windSeeds.push({
          x: (Math.random() - 0.5) * WORLD_SIZE,
          z: (Math.random() - 0.5) * WORLD_SIZE,
          speed: 0.75 + Math.random() * 0.5,
          phase: Math.random() * Math.PI * 2
        });
      }
      const _windDummy = new THREE.Object3D();
      const _windColor = new THREE.Color();

      let activeWindCount = WIND_COUNT;
      function updateWindParticles(dt) {
        windInstanced.visible = state.showWindAnim;
        if (!state.showWindAnim || dt <= 0) return;
        const { dx, dz } = getWindDirVector();
        const half = WORLD_SIZE * 0.5;
        const yaw = Math.atan2(-dz, dx);

        for (let i = 0; i < activeWindCount; i++) {
          const w = windSeeds[i];
          const step = dt * 8.5 * state.windStrength * w.speed;
          w.x += dx * step;
          w.z += dz * step;
          if (w.x < -half) w.x += WORLD_SIZE;
          if (w.x > half) w.x -= WORLD_SIZE;
          if (w.z < -half) w.z += WORLD_SIZE;
          if (w.z > half) w.z -= WORLD_SIZE;

          const u = (w.x + half) / WORLD_SIZE;
          const v = (w.z + half) / WORLD_SIZE;
          const c = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(u * (GRID_SIZE - 1))));
          const r = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(v * (GRID_SIZE - 1))));
          const idx = r * GRID_SIZE + c;
          const elev = Math.max(state.seaLevel, state.heights[idx]);
          const precip = state.precip[idx];

          // 采样前方一点的高度来计算爬坡俯仰角，体现季风被山体抬升/阻挡
          const fc = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(((w.x + dx * 1.6 + half) / WORLD_SIZE) * (GRID_SIZE - 1))));
          const fr = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(((w.z + dz * 1.6 + half) / WORLD_SIZE) * (GRID_SIZE - 1))));
          const frontElev = Math.max(state.seaLevel, state.heights[fr * GRID_SIZE + fc]);
          const pitch = Math.atan2((frontElev - elev) * HEIGHT_SCALE, 1.6) * 0.7;

          const yPos = elev * HEIGHT_SCALE + 1.8 + Math.sin(w.phase + performance.now() * 0.003) * 0.18;
          _windDummy.position.set(w.x, yPos, w.z);
          _windDummy.rotation.set(0, yaw, pitch);
          const sc = 0.85 + 0.35 * state.windStrength;
          _windDummy.scale.set(sc, 1.0, sc);
          _windDummy.updateMatrix();
          windInstanced.setMatrixAt(i, _windDummy.matrix);

          // 湿润水汽充足区(海面/迎风坡): 醒目亮青蓝色; 翻山后水汽耗尽区(雨影区): 暖橙黄色
          const moist = state.moisture[idx];
          const wet = Math.max(0, Math.min(1, (moist - 0.35) / (0.85 * state.windStrength)));
          _windColor.setRGB(
            0.96 * (1 - wet) + 0.02 * wet,
            0.62 * (1 - wet) + 0.72 * wet,
            0.08 * (1 - wet) + 0.96 * wet
          );
          windInstanced.setColorAt(i, _windColor);
        }
        windInstanced.instanceMatrix.needsUpdate = true;
        if (windInstanced.instanceColor) windInstanced.instanceColor.needsUpdate = true;
      }

      // ==========================================
      // 5C. 3D 卡通描边植被 (分层松树 + 蓬松阔叶树) 与水土流失模拟
      // ==========================================
      function mergeNonIndexedGeos(geos) {
        const nonIdx = geos.map((g) => (g.index ? g.toNonIndexed() : g));
        let totalVerts = 0;
        for (const g of nonIdx) totalVerts += g.attributes.position.count;
        const posArr = new Float32Array(totalVerts * 3);
        const normArr = new Float32Array(totalVerts * 3);
        let offset = 0;
        for (const g of nonIdx) {
          if (!g.attributes.normal) g.computeVertexNormals();
          const p = g.attributes.position.array;
          const n = g.attributes.normal.array;
          posArr.set(p, offset);
          normArr.set(n, offset);
          offset += p.length;
        }
        const merged = new THREE.BufferGeometry();
        merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
        merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
        return merged;
      }

      function buildOutlineGeo(srcGeo, thickness) {
        const g = srcGeo.clone();
        const p = g.attributes.position.array;
        const n = g.attributes.normal.array;
        for (let i = 0; i < p.length; i++) {
          p[i] += n[i] * thickness;
        }
        return g;
      }

      // 3阶离散卡通着色渐变贴图 (Cel-Shading GradientMap)
      const toonGradData = new Uint8Array([95, 165, 255]);
      const toonGradMap = new THREE.DataTexture(toonGradData, 3, 1, THREE.LuminanceFormat);
      toonGradMap.minFilter = THREE.NearestFilter;
      toonGradMap.magFilter = THREE.NearestFilter;
      toonGradMap.needsUpdate = true;

      // 1) 高山/凉爽坡地：三层塔式卡通松树
      const pineTier1 = new THREE.ConeGeometry(0.42, 0.56, 7); pineTier1.translate(0, 0.55, 0);
      const pineTier2 = new THREE.ConeGeometry(0.33, 0.50, 7); pineTier2.translate(0, 0.85, 0);
      const pineTier3 = new THREE.ConeGeometry(0.22, 0.42, 7); pineTier3.translate(0, 1.13, 0);
      const pineCanopyGeo = mergeNonIndexedGeos([pineTier1, pineTier2, pineTier3]);
      const pineOutlineGeo = buildOutlineGeo(pineCanopyGeo, 0.048);

      // 2) 低山/温暖湿润区：三团蓬松卡通阔叶树
      const puff1 = new THREE.IcosahedronGeometry(0.34, 1); puff1.translate(0, 0.72, 0);
      const puff2 = new THREE.IcosahedronGeometry(0.26, 1); puff2.translate(-0.18, 0.58, 0.10);
      const puff3 = new THREE.IcosahedronGeometry(0.25, 1); puff3.translate(0.18, 0.60, -0.09);
      const broadCanopyGeo = mergeNonIndexedGeos([puff1, puff2, puff3]);
      const broadOutlineGeo = buildOutlineGeo(broadCanopyGeo, 0.048);

      // 3) 通用树干 + 描边
      const trunkBaseGeo = new THREE.CylinderGeometry(0.065, 0.115, 0.42, 6);
      trunkBaseGeo.translate(0, 0.21, 0);
      const trunkGeo = mergeNonIndexedGeos([trunkBaseGeo]);

      const MAX_TREES = 1000;
      const outlineMat = new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.BackSide });
      const pineMat = new THREE.MeshToonMaterial({ color: 0x15803d, gradientMap: toonGradMap });
      const broadMat = new THREE.MeshToonMaterial({ color: 0x22c55e, gradientMap: toonGradMap });
      const trunkMat = new THREE.MeshToonMaterial({ color: 0x78350f, gradientMap: toonGradMap });

      const pineCanopies = new THREE.InstancedMesh(pineCanopyGeo, pineMat, MAX_TREES);
      const pineOutlines = new THREE.InstancedMesh(pineOutlineGeo, outlineMat, MAX_TREES);
      const broadCanopies = new THREE.InstancedMesh(broadCanopyGeo, broadMat, MAX_TREES);
      const broadOutlines = new THREE.InstancedMesh(broadOutlineGeo, outlineMat, MAX_TREES);
      const treeTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX_TREES * 2);

      // 4) 河口三角洲与湖岸芦苇湿地簇 (卡通香蒲芦苇)
      const rStem1 = new THREE.CylinderGeometry(0.03, 0.04, 0.52, 5); rStem1.translate(0, 0.26, 0);
      const rHead1 = new THREE.CylinderGeometry(0.06, 0.06, 0.18, 5); rHead1.translate(0, 0.44, 0);
      const rStem2 = new THREE.CylinderGeometry(0.025, 0.035, 0.44, 5); rStem2.rotateZ(0.22); rStem2.translate(0.10, 0.21, 0.06);
      const rStem3 = new THREE.CylinderGeometry(0.025, 0.035, 0.46, 5); rStem3.rotateZ(-0.20); rStem3.translate(-0.10, 0.22, -0.05);
      const reedGeo = mergeNonIndexedGeos([rStem1, rHead1, rStem2, rStem3]);
      const reedMat = new THREE.MeshToonMaterial({ color: 0x65a30d, gradientMap: toonGradMap });
      const reedMesh = new THREE.InstancedMesh(reedGeo, reedMat, 900);

      [pineCanopies, pineOutlines, broadCanopies, broadOutlines, treeTrunks, reedMesh].forEach((m) => {
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(m);
      });

      const _treeDummy = new THREE.Object3D();

      function updateTreeInstances() {
        let pineCount = 0;
        let broadCount = 0;
        let trunkCount = 0;
        let reedCount = 0;
        let landCells = 0;
        let vegSum = 0;
        const step = WORLD_SIZE / (GRID_SIZE - 1);

        for (let r = 1; r < GRID_SIZE - 1; r++) {
          for (let c = 1; c < GRID_SIZE - 1; c++) {
            const idx = r * GRID_SIZE + c;
            const h = state.heights[idx];
            if (h > state.seaLevel + 1.2) {
              landCells++;
              vegSum += state.vegetation[idx];
            }
            if (r % 2 === 0 && c % 2 === 0) {
              const v = state.vegetation[idx];
              if (v > 0.22 && h > state.seaLevel + 1.5 && h < state.snowLine - 1.5) {
                const jx = (((r * 73 + c * 37) % 100) / 100 - 0.5) * step * 0.9;
                const jz = (((r * 29 + c * 97) % 100) / 100 - 0.5) * step * 0.9;
                const wx = -WORLD_SIZE * 0.5 + c * step + jx;
                const wz = -WORLD_SIZE * 0.5 + r * step + jz;
                const sc = 0.62 + v * 0.62;
                _treeDummy.position.set(wx, h * HEIGHT_SCALE - 0.06, wz);
                _treeDummy.rotation.set(0, (r * 1.7 + c * 2.3) % 6.28, 0);
                _treeDummy.scale.set(sc, sc * (0.92 + ((r + c) % 3) * 0.1), sc);
                _treeDummy.updateMatrix();

                const isPine = (h - state.seaLevel) > 23 || ((r + c) % 5 === 0);
                if (isPine && pineCount < MAX_TREES) {
                  pineCanopies.setMatrixAt(pineCount, _treeDummy.matrix);
                  pineOutlines.setMatrixAt(pineCount, _treeDummy.matrix);
                  pineCount++;
                  treeTrunks.setMatrixAt(trunkCount++, _treeDummy.matrix);
                } else if (!isPine && broadCount < MAX_TREES) {
                  broadCanopies.setMatrixAt(broadCount, _treeDummy.matrix);
                  broadOutlines.setMatrixAt(broadCount, _treeDummy.matrix);
                  broadCount++;
                  treeTrunks.setMatrixAt(trunkCount++, _treeDummy.matrix);
                }
              }
            }
          }
        }
        // 河口冲积三角洲与浅水湖岸自动生成芦苇湿地
        for (let r = 2; r < GRID_SIZE - 2; r += 2) {
          for (let c = 2; c < GRID_SIZE - 2; c += 2) {
            if (reedCount >= 900) break;
            const idx = r * GRID_SIZE + c;
            const h = state.heights[idx];
            const rel = h - state.seaLevel;
            const nearWater = state.flow[idx] > 1.5 || state.lakeDepth[idx] > 0.3 || (rel >= -0.2 && rel <= 3.6 && state.sediment[idx] > 0.22);
            const localT = state.globalTemp - Math.max(0, rel) * 0.42;
            if (nearWater && rel > -0.3 && rel < 16 && localT > 3 && state.glacierIce[idx] < 0.05 && state.lavaDepth[idx] < 0.02) {
              if ((state.sediment[idx] > 0.22 || (rel < 4.5 && state.precip[idx] > 320))) {
                const wx = -WORLD_SIZE * 0.5 + c * step + (((r * 41 + c * 19) % 100) / 100 - 0.5) * step;
                const wz = -WORLD_SIZE * 0.5 + r * step + (((r * 67 + c * 53) % 100) / 100 - 0.5) * step;
                const sc = 0.75 + Math.min(0.55, state.sediment[idx] * 0.25);
                _treeDummy.position.set(wx, Math.max(h, state.seaLevel) * HEIGHT_SCALE - 0.03, wz);
                _treeDummy.rotation.set(0, (r * 2.7 + c * 1.9) % 6.28, 0);
                _treeDummy.scale.set(sc, sc, sc);
                _treeDummy.updateMatrix();
                reedMesh.setMatrixAt(reedCount++, _treeDummy.matrix);
              }
            }
          }
        }

        pineCanopies.count = pineCount;
        pineOutlines.count = pineCount;
        broadCanopies.count = broadCount;
        broadOutlines.count = broadCount;
        treeTrunks.count = trunkCount;
        reedMesh.count = reedCount;

        [pineCanopies, pineOutlines, broadCanopies, broadOutlines, treeTrunks, reedMesh].forEach((m) => {
          m.instanceMatrix.needsUpdate = true;
        });

        const covPct = landCells > 0 ? Math.round((vegSum / landCells) * 100) : 0;
        const covLbl = (typeof I18N !== 'undefined' && I18N[currentLang]) ? I18N[currentLang].labels.covPrefix : '覆盖'; document.getElementById('val-veg-cov').textContent = `${covLbl}: ${covPct}%`;
      }

      // ==========================================
      // 5D. 3D 卡通云层 (InstancedMesh) 与降水/降雪粒子动画
      // ==========================================
      const cPuff1 = new THREE.IcosahedronGeometry(1.15, 1);
      const cPuff2 = new THREE.IcosahedronGeometry(0.85, 1); cPuff2.translate(-0.95, -0.18, 0.15);
      const cPuff3 = new THREE.IcosahedronGeometry(0.90, 1); cPuff3.translate(0.95, -0.14, -0.12);
      const cPuff4 = new THREE.IcosahedronGeometry(0.70, 1); cPuff4.translate(0.25, 0.35, 0.35);
      const cloudGeo = mergeNonIndexedGeos([cPuff1, cPuff2, cPuff3, cPuff4]);
      cloudGeo.scale(1.15, 0.68, 0.95);
      const cloudOutlineGeo = buildOutlineGeo(cloudGeo, 0.08);

      const CLOUD_COUNT = 28;
      const cloudMat = new THREE.MeshToonMaterial({
        color: 0xf8fafc,
        gradientMap: toonGradMap,
        transparent: true,
        opacity: 0.90
      });
      const cloudOutlineMat = new THREE.MeshBasicMaterial({
        color: 0x334155,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0.55
      });
      const cloudInstanced = new THREE.InstancedMesh(cloudGeo, cloudMat, CLOUD_COUNT);
      const cloudOutlines = new THREE.InstancedMesh(cloudOutlineGeo, cloudOutlineMat, CLOUD_COUNT);
      cloudInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      cloudOutlines.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(cloudInstanced);
      scene.add(cloudOutlines);

      const cloudSeeds = [];
      for (let i = 0; i < CLOUD_COUNT; i++) {
        cloudSeeds.push({
          x: (Math.random() - 0.5) * WORLD_SIZE,
          z: (Math.random() - 0.5) * WORLD_SIZE,
          yOff: 15.5 + Math.random() * 3.8,
          scale: 0.85 + Math.random() * 0.75,
          speed: 0.7 + Math.random() * 0.55,
          rotY: Math.random() * Math.PI * 2
        });
      }
      const _cloudDummy = new THREE.Object3D();

      let activeCloudCount = CLOUD_COUNT;
      function updateClouds(dt) {
        const vis = state.showClouds;
        cloudInstanced.visible = vis;
        cloudOutlines.visible = vis;
        if (!vis || dt <= 0) return;

        const { dx, dz } = getWindDirVector();
        const half = WORLD_SIZE * 0.5;
        const speedMul = state.showWindAnim ? Math.max(0.25, state.windStrength) : 0.25;

        for (let i = 0; i < activeCloudCount; i++) {
          const cl = cloudSeeds[i];
          cl.x += dx * dt * 2.6 * speedMul * cl.speed;
          cl.z += dz * dt * 2.6 * speedMul * cl.speed;
          if (cl.x < -half) cl.x += WORLD_SIZE;
          if (cl.x > half) cl.x -= WORLD_SIZE;
          if (cl.z < -half) cl.z += WORLD_SIZE;
          if (cl.z > half) cl.z -= WORLD_SIZE;

          const u = (cl.x + half) / WORLD_SIZE;
          const v = (cl.z + half) / WORLD_SIZE;
          const c = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(u * (GRID_SIZE - 1))));
          const r = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(v * (GRID_SIZE - 1))));
          const idx = r * GRID_SIZE + c;

          // 背风干燥区云朵变薄变小，迎风多雨区云朵更饱满
          const pFactor = state.showWindAnim ? Math.max(0.45, Math.min(1.35, state.precip[idx] / 620)) : 0.7;
          const sc = cl.scale * pFactor;
          const yBase = Math.max(cl.yOff, state.heights[idx] * HEIGHT_SCALE + 4.5);

          _cloudDummy.position.set(cl.x, yBase, cl.z);
          _cloudDummy.rotation.set(0, cl.rotY, 0);
          _cloudDummy.scale.set(sc, sc * 0.9, sc);
          _cloudDummy.updateMatrix();
          cloudInstanced.setMatrixAt(i, _cloudDummy.matrix);
          cloudOutlines.setMatrixAt(i, _cloudDummy.matrix);
        }
        cloudInstanced.instanceMatrix.needsUpdate = true;
        cloudOutlines.instanceMatrix.needsUpdate = true;
      }

      // 3D 降水动画 (雨滴 / 高山雪花随风斜落，受地形阻挡降水分布控制)
      const RAIN_COUNT = 380;
      const rainPositions = new Float32Array(RAIN_COUNT * 2 * 3);
      const rainColors = new Float32Array(RAIN_COUNT * 2 * 3);
      const rainDrops = [];
      for (let i = 0; i < RAIN_COUNT; i++) {
        rainDrops.push({
          x: (Math.random() - 0.5) * WORLD_SIZE,
          z: (Math.random() - 0.5) * WORLD_SIZE,
          y: 2.0 + Math.random() * 14.0,
          speed: 14.0 + Math.random() * 6.0
        });
      }
      const rainGeo = new THREE.BufferGeometry();
      rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
      rainGeo.setAttribute('color', new THREE.BufferAttribute(rainColors, 3));
      const rainMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.78
      });
      const rainLines = new THREE.LineSegments(rainGeo, rainMat);
      scene.add(rainLines);

      let activeRainCount = RAIN_COUNT;
      function updateRainAnimation(dt) {
        const active = state.showRainAnim && state.showWindAnim;
        rainLines.visible = active;
        if (!active || dt <= 0) return;

        const { dx, dz } = getWindDirVector();
        const half = WORLD_SIZE * 0.5;
        const pos = rainGeo.attributes.position.array;
        const col = rainGeo.attributes.color.array;

        for (let i = 0; i < activeRainCount; i++) {
          const d = rainDrops[i];
          const u = (d.x + half) / WORLD_SIZE;
          const v = (d.z + half) / WORLD_SIZE;
          const c = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(u * (GRID_SIZE - 1))));
          const r = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(v * (GRID_SIZE - 1))));
          const idx = r * GRID_SIZE + c;

          const p = state.precip[idx];
          const groundY = Math.max(state.heights[idx], state.seaLevel) * HEIGHT_SCALE;
          const isSnow = state.heights[idx] >= state.snowLine || (state.globalTemp - Math.max(0, state.heights[idx] - state.seaLevel) * 0.42) < 1.5;

          const fallSpeed = isSnow ? d.speed * 0.35 : d.speed;
          d.y -= dt * fallSpeed;
          d.x += dx * dt * 2.8 * state.windStrength;
          d.z += dz * dt * 2.8 * state.windStrength;

          if (d.y <= groundY || d.x < -half || d.x > half || d.z < -half || d.z > half) {
            // 重置到多雨区或云底
            d.x = (Math.random() - 0.5) * WORLD_SIZE;
            d.z = (Math.random() - 0.5) * WORLD_SIZE;
            d.y = 14.5 + Math.random() * 3.5;
          }

          // 干燥雨影区 (p < 280mm) 几乎无雨滴，通过把线段缩成零隐藏
          const pOff = i * 6;
          if (p < 280) {
            pos[pOff] = d.x; pos[pOff + 1] = -50; pos[pOff + 2] = d.z;
            pos[pOff + 3] = d.x; pos[pOff + 4] = -50; pos[pOff + 5] = d.z;
          } else {
            const len = isSnow ? 0.28 : 0.85;
            pos[pOff] = d.x;
            pos[pOff + 1] = d.y;
            pos[pOff + 2] = d.z;
            pos[pOff + 3] = d.x - dx * 0.16 * state.windStrength;
            pos[pOff + 4] = d.y + len;
            pos[pOff + 5] = d.z - dz * 0.16 * state.windStrength;

            if (isSnow) {
              col[pOff] = 0.98; col[pOff + 1] = 0.99; col[pOff + 2] = 1.0;
              col[pOff + 3] = 0.98; col[pOff + 4] = 0.99; col[pOff + 5] = 1.0;
            } else {
              col[pOff] = 0.22; col[pOff + 1] = 0.76; col[pOff + 2] = 0.98;
              col[pOff + 3] = 0.72; col[pOff + 4] = 0.92; col[pOff + 5] = 1.0;
            }
          }
        }
        rainGeo.attributes.position.needsUpdate = true;
        rainGeo.attributes.color.needsUpdate = true;
      }

      function populateNaturalForest() {
        for (let i = 0; i < state.heights.length; i++) {
          const h = state.heights[i];
          const p = state.precip[i];
          const oasisBoost = state.flow[i] > 1.85 || state.lakeDepth[i] > 0.75 ? 420 : 0;
          const effWater = p + oasisBoost;
          if (h > state.seaLevel + 2.5 && h < state.snowLine - 2 && effWater > 260) {
            const suitability = Math.min(1, (effWater - 260) / 650) * (1 - Math.max(0, (h - 46) / 26));
            state.vegetation[i] = Math.max(0, Math.min(1, suitability * 0.95));
          } else {
            state.vegetation[i] = 0;
          }
        }
        updateTreeInstances();
      }

      function runSoilErosionStep(intensity = 1.0) {
        const deltaH = new Float32Array(GRID_SIZE * GRID_SIZE);
        let totalEroded = 0;
        let landCount = 0;

        for (let r = 1; r < GRID_SIZE - 1; r++) {
          for (let c = 1; c < GRID_SIZE - 1; c++) {
            const idx = r * GRID_SIZE + c;
            const h = state.heights[idx];
            if (h <= state.seaLevel) continue;
            landCount++;

            let maxDrop = 0;
            let targetIdx = -1;
            const neighbors = [idx - 1, idx + 1, idx - GRID_SIZE, idx + GRID_SIZE];
            for (const nIdx of neighbors) {
              const drop = h - state.heights[nIdx];
              if (drop > maxDrop) {
                maxDrop = drop;
                targetIdx = nIdx;
              }
            }

            if (targetIdx !== -1 && maxDrop > 0.35) {
              const rainFactor = (state.precip[idx] / 750) + Math.min(2.0, state.waterDepth[idx] * 0.6) + (state.flow[idx] > 1.85 ? 0.55 : 0);
              const vegProtect = 1.0 - state.vegetation[idx] * 0.88;
              // 岩性抗侵蚀：花岗岩(硬)难侵蚀形成陡峰，沉积岩/黄土(软)易切出峡谷
              const erodibility = 1.35 - state.rockHardness[idx] * 0.95;
              const amt = Math.min(maxDrop * 0.25, 0.095 * intensity * rainFactor * (maxDrop / 2.5) * vegProtect * erodibility);
              deltaH[idx] -= amt;
              deltaH[targetIdx] += amt * 0.74;
              // 冲积泥沙淤积在缓坡、河谷与入海口三角洲
              state.sediment[idx] = Math.max(0, state.sediment[idx] - amt * 0.6);
              state.sediment[targetIdx] = Math.min(5.0, state.sediment[targetIdx] + amt * 1.15);
              totalEroded += amt;
            }
          }
        }

        const sedAttr = terrainGeo.attributes.aSediment;
        for (let i = 0; i < state.heights.length; i++) {
          state.heights[i] = Math.max(-35, Math.min(115, state.heights[i] + deltaH[i]));
          sedAttr.array[i] = state.sediment[i];
        }
        sedAttr.needsUpdate = true;
        state.lastErosionRate = landCount > 0 ? (totalEroded / landCount) * 100 : 0;
        document.getElementById('val-erosion-rate').textContent = state.lastErosionRate.toFixed(2);
        syncTerrainToMesh();
      }

      // Terra Firma 风格：植被随气温、降水、河湖绿洲与冲积肥力自动演替生长/退化
      function stepAutonomousEcosystem(dt) {
        if (!state.autoEcosystem || dt <= 0) return;
        let changed = false;
        const rate = Math.min(0.25, dt * 0.14);
        for (let i = 0; i < state.heights.length; i++) {
          const h = state.heights[i];
          const rel = h - state.seaLevel;
          if (rel <= 1.8 || h >= state.snowLine - 1.5) {
            if (state.vegetation[i] > 0.01) {
              state.vegetation[i] = Math.max(0, state.vegetation[i] - rate * 2.5);
              changed = true;
            }
            continue;
          }
          const localTemp = state.globalTemp - rel * 0.42;
          const oasis = (state.flow[i] > 1.85 || state.lakeDepth[i] > 0.75 || state.waterDepth[i] > 0.12) ? 450 : 0;
          const effWater = state.precip[i] + oasis + state.sediment[i] * 85;

          let targetVeg = 0;
          if (localTemp > 1.0 && effWater > 240) {
            const waterSuit = Math.min(1.0, (effWater - 240) / 680);
            const tempSuit = localTemp < 8 ? (localTemp - 1) / 7 : (localTemp > 32 ? Math.max(0.2, 1 - (localTemp - 32) / 12) : 1.0);
            targetVeg = Math.max(0, Math.min(1, waterSuit * tempSuit * 0.96));
          }
          const diff = targetVeg - state.vegetation[i];
          if (Math.abs(diff) > 0.015) {
            state.vegetation[i] += diff * rate;
            changed = true;
          }
        }
        if (changed) updateTreeInstances();
      }

      // ==========================================
      // 5B-2B. Web Worker 后台水文演算线程 (Priority-Flood 湖泊与 D8 河网加速)
      // ==========================================
      let hydroWorker = null;
      let hydroWorkerBusy = false;
      let hydroWorkerPending = false;
      try {
        const workerCode = `
          self.onmessage = function(e) {
            const { N_SIDE, heights, precip, waterSource, seaLevel, snowLine, meltRate } = e.data;
            const N = N_SIDE * N_SIDE;
            const visited = new Uint8Array(N);
            const spillH = new Float32Array(N);
            const heapIdx = [];
            const heapVal = [];
            const pushHeap = (idx, val) => {
              heapIdx.push(idx); heapVal.push(val);
              let i = heapIdx.length - 1;
              while (i > 0) {
                const p = (i - 1) >> 1;
                if (heapVal[p] <= heapVal[i]) break;
                let ti = heapIdx[p]; heapIdx[p] = heapIdx[i]; heapIdx[i] = ti;
                let tv = heapVal[p]; heapVal[p] = heapVal[i]; heapVal[i] = tv;
                i = p;
              }
            };
            const popHeap = () => {
              const topIdx = heapIdx[0];
              const lastIdx = heapIdx.pop();
              const lastVal = heapVal.pop();
              if (heapIdx.length > 0) {
                heapIdx[0] = lastIdx; heapVal[0] = lastVal;
                let i = 0, len = heapIdx.length;
                while (true) {
                  let l = i * 2 + 1, r = l + 1, sm = i;
                  if (l < len && heapVal[l] < heapVal[sm]) sm = l;
                  if (r < len && heapVal[r] < heapVal[sm]) sm = r;
                  if (sm === i) break;
                  let ti = heapIdx[i]; heapIdx[i] = heapIdx[sm]; heapIdx[sm] = ti;
                  let tv = heapVal[i]; heapVal[i] = heapVal[sm]; heapVal[sm] = tv;
                  i = sm;
                }
              }
              return topIdx;
            };
            for (let r = 0; r < N_SIDE; r++) {
              for (let c = 0; c < N_SIDE; c++) {
                const idx = r * N_SIDE + c;
                const h = heights[idx];
                if (r === 0 || r === N_SIDE - 1 || c === 0 || c === N_SIDE - 1 || h <= seaLevel) {
                  visited[idx] = 1;
                  spillH[idx] = Math.max(h, seaLevel);
                  pushHeap(idx, spillH[idx]);
                }
              }
            }
            const dirs = [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]];
            while (heapIdx.length > 0) {
              const u = popHeap();
              const ur = Math.floor(u / N_SIDE), uc = u % N_SIDE, uSpill = spillH[u];
              for (let d = 0; d < 8; d++) {
                const nr = ur + dirs[d][0], nc = uc + dirs[d][1];
                if (nr < 0 || nr >= N_SIDE || nc < 0 || nc >= N_SIDE) continue;
                const v = nr * N_SIDE + nc;
                if (visited[v]) continue;
                visited[v] = 1;
                spillH[v] = Math.max(heights[v], uSpill + 0.001);
                pushHeap(v, spillH[v]);
              }
            }
            const flowNext = new Int32Array(N).fill(-1);
            const order = new Int32Array(N);
            const accum = new Float32Array(N);
            const meltAccum = new Float32Array(N);
            for (let i = 0; i < N; i++) {
              order[i] = i;
              const h = heights[i];
              if (h > seaLevel) {
                const rainIn = (precip[i] / 1500) + waterSource[i];
                let meltIn = 0;
                if (meltRate > 0 && h >= snowLine && h > seaLevel + 2) {
                  meltIn = meltRate * 0.22 * (1.0 + (h - snowLine) / 38.0);
                }
                accum[i] = rainIn + meltIn;
                meltAccum[i] = meltIn;
              }
            }
            order.sort((a, b) => spillH[b] - spillH[a]);
            for (let k = 0; k < N; k++) {
              const u = order[k];
              if (heights[u] <= seaLevel) continue;
              const ur = Math.floor(u / N_SIDE), uc = u % N_SIDE;
              let bestIdx = -1, bestH = spillH[u];
              for (let d = 0; d < 8; d++) {
                const nr = ur + dirs[d][0], nc = uc + dirs[d][1];
                if (nr < 0 || nr >= N_SIDE || nc < 0 || nc >= N_SIDE) continue;
                const v = nr * N_SIDE + nc;
                if (spillH[v] < bestH) { bestH = spillH[v]; bestIdx = v; }
              }
              flowNext[u] = bestIdx;
              if (bestIdx !== -1) {
                accum[bestIdx] += accum[u];
                meltAccum[bestIdx] += meltAccum[u];
              }
            }
            const flow = new Float32Array(N);
            const lakeDepth = new Float32Array(N);
            const meltShare = new Float32Array(N);
            for (let i = 0; i < N; i++) {
              const depth = Math.max(0, spillH[i] - heights[i]);
              lakeDepth[i] = (depth > 0.75 && accum[i] > 2.2) ? depth : 0;
              flow[i] = heights[i] > seaLevel ? Math.log2(1 + accum[i] * 0.26) : 0;
              meltShare[i] = accum[i] > 0.05 ? Math.min(1.0, meltAccum[i] / accum[i]) : 0;
            }
            self.postMessage({ flow, lakeDepth, meltShare, flowNext }, [flow.buffer, lakeDepth.buffer, meltShare.buffer, flowNext.buffer]);
          };
        `;
        const blob = new Blob([workerCode], { type: 'application/javascript' });
        hydroWorker = new Worker(URL.createObjectURL(blob));
        hydroWorker.onmessage = (e) => {
          hydroWorkerBusy = false;
          const { flow, lakeDepth, meltShare, flowNext } = e.data;
          state.flow.set(flow);
          state.lakeDepth.set(lakeDepth);
          state.meltShare.set(meltShare);
          state.flowNext.set(flowNext);
          terrainGeo.attributes.aFlow.array.set(state.flow);
          terrainGeo.attributes.aLakeDepth.array.set(state.lakeDepth);
          terrainGeo.attributes.aFlow.needsUpdate = true;
          terrainGeo.attributes.aLakeDepth.needsUpdate = true;
          updateDynWaterMesh();
          render2DContours();
          if (hydroWorkerPending) {
            hydroWorkerPending = false;
            requestHydrologyWorker();
          }
        };
      } catch (err) {
        hydroWorker = null;
      }

      function requestHydrologyWorker() {
        if (!hydroWorker) {
          computeHydrology();
          return;
        }
        if (hydroWorkerBusy) {
          hydroWorkerPending = true;
          return;
        }
        hydroWorkerBusy = true;
        hydroWorker.postMessage({
          N_SIDE: GRID_SIZE,
          heights: new Float32Array(state.heights),
          precip: new Float32Array(state.precip),
          waterSource: new Float32Array(state.waterSource),
          seaLevel: state.seaLevel,
          snowLine: state.snowLine,
          meltRate: state.meltRate
        });
      }

      // ==========================================
      // 5B-2C. 火山熔岩流动冷却造岩 + 动态冰川舌蠕动与 U 形谷刨蚀
      // ==========================================
      const _nextLava = new Float32Array(GRID_SIZE * GRID_SIZE);
      const _nextIce = new Float32Array(GRID_SIZE * GRID_SIZE);

      function stepLavaAndGlaciers(dt) {
        if (dt <= 0) return;
        const N = GRID_SIZE * GRID_SIZE;
        const dirs4 = [-1, 1, -GRID_SIZE, GRID_SIZE];
        let terrainChanged = false;
        let lavaActive = false;

        // 1) 火山岩浆粘稠下流与冷却凝固成高硬度火成岩
        _nextLava.set(state.lavaDepth);
        for (let r = 1; r < GRID_SIZE - 1; r++) {
          for (let c = 1; c < GRID_SIZE - 1; c++) {
            const u = r * GRID_SIZE + c;
            const lv = state.lavaDepth[u];
            if (lv < 0.01) continue;
            lavaActive = true;
            const hu = state.heights[u] + lv;
            const d0 = hu - (state.heights[u - 1] + state.lavaDepth[u - 1]);
            const d1 = hu - (state.heights[u + 1] + state.lavaDepth[u + 1]);
            const d2 = hu - (state.heights[u - GRID_SIZE] + state.lavaDepth[u - GRID_SIZE]);
            const d3 = hu - (state.heights[u + GRID_SIZE] + state.lavaDepth[u + GRID_SIZE]);
            const p0 = d0 > 0.15 ? d0 : 0, p1 = d1 > 0.15 ? d1 : 0, p2 = d2 > 0.15 ? d2 : 0, p3 = d3 > 0.15 ? d3 : 0;
            const sumDiff = p0 + p1 + p2 + p3;
            if (sumDiff > 0) {
              const out = Math.min(lv * 0.75, sumDiff * Math.min(0.14, dt * 0.22));
              const inv = out / sumDiff;
              _nextLava[u] -= out;
              if (p0 > 0) _nextLava[u - 1] += p0 * inv;
              if (p1 > 0) _nextLava[u + 1] += p1 * inv;
              if (p2 > 0) _nextLava[u - GRID_SIZE] += p2 * inv;
              if (p3 > 0) _nextLava[u + GRID_SIZE] += p3 * inv;
            }
            // 岩浆遇海水急速冷凝，陆上缓慢冷却成玄武/花岗硬岩
            const inSea = state.heights[u] <= state.seaLevel;
            const coolAmt = Math.min(_nextLava[u], dt * (inSea ? 0.85 : 0.24));
            if (coolAmt > 0.002) {
              _nextLava[u] -= coolAmt;
              state.heights[u] = Math.min(115, state.heights[u] + coolAmt * 0.92);
              state.rockHardness[u] = Math.min(1.0, state.rockHardness[u] + coolAmt * 0.85);
              state.vegetation[u] = 0;
              terrainChanged = true;
            }
            if (_nextLava[u] < 0.012) _nextLava[u] = 0;
          }
        }
        if (lavaActive) {
          state.lavaDepth.set(_nextLava);
          terrainGeo.attributes.aLava.array.set(state.lavaDepth);
          terrainGeo.attributes.aLava.needsUpdate = true;
        }

        // 2) 动态冰川舌蠕动、U 形谷宽谷刨蚀与退缩冰碛湖生成
        _nextIce.set(state.glacierIce);
        let iceChanged = false;
        for (let r = 1; r < GRID_SIZE - 1; r++) {
          for (let c = 1; c < GRID_SIZE - 1; c++) {
            const u = r * GRID_SIZE + c;
            const h = state.heights[u];
            const rel = h - state.seaLevel;
            const localT = state.globalTemp - Math.max(0, rel) * 0.42;

            // 高寒积雪区冰川累积 vs 低处暖区消融
            if (rel > 2 && h >= state.snowLine + 4 && localT < -1.0) {
              const acc = dt * 0.09 * Math.min(2.0, (-localT) * 0.25) * (0.4 + state.precip[u] / 900);
              _nextIce[u] = Math.min(9.0, _nextIce[u] + acc);
              iceChanged = true;
            } else if (_nextIce[u] > 0 && (localT > 0.5 || rel <= 0)) {
              const melt = Math.min(_nextIce[u], dt * 0.22 * Math.max(0.4, localT * 0.35 + state.meltRate * 0.4));
              _nextIce[u] -= melt;
              // 消融转化为动态冰川融水与末端冰碛物
              if (rel > 0) {
                state.waterDepth[u] = Math.min(12.0, state.waterDepth[u] + melt * 0.45);
                state.sediment[u] = Math.min(5.0, state.sediment[u] + melt * 0.18);
              }
              iceChanged = true;
            }

            const ice = state.glacierIce[u];
            if (ice > 0.28 && rel > 1.0) {
              iceChanged = true;
              const surfU = h + ice;
              let sumDiff = 0;
              const diffs = [0, 0, 0, 0];
              for (let d = 0; d < 4; d++) {
                const v = u + dirs4[d];
                const surfV = state.heights[v] + state.glacierIce[v];
                if (surfU > surfV + 0.2) {
                  diffs[d] = surfU - surfV;
                  sumDiff += diffs[d];
                }
              }
              if (sumDiff > 0) {
                const creep = Math.min(ice * 0.45, sumDiff * Math.min(0.08, dt * 0.11));
                _nextIce[u] -= creep;
                for (let d = 0; d < 4; d++) {
                  if (diffs[d] > 0) {
                    const v = u + dirs4[d];
                    _nextIce[v] += creep * (diffs[d] / sumDiff);
                  }
                }
                // U 形谷冰川刨蚀：连同中心与两侧谷壁一起向下刨宽，并在冰舌前缘推积终碛垄
                if (state.erosionActive || creep > 0.02) {
                  const erodibility = 1.25 - state.rockHardness[u] * 0.75;
                  const scour = Math.min(0.05, creep * 0.045 * erodibility);
                  if (scour > 0.0005) {
                    state.heights[u] -= scour;
                    for (let d = 0; d < 4; d++) {
                      const nb = u + dirs4[d];
                      if (state.heights[nb] > state.heights[u]) {
                        state.heights[nb] -= scour * 0.55; // 拓宽谷壁形成 U 形剖面
                      } else if (state.glacierIce[nb] < 0.15) {
                        state.heights[nb] += scour * 0.38; // 冰舌末端堆积冰碛垄(退缩后蓄水成冰碛湖)
                        state.sediment[nb] = Math.min(5.0, state.sediment[nb] + scour * 2.0);
                      }
                    }
                    state.vegetation[u] = Math.max(0, state.vegetation[u] - scour * 6.0);
                    terrainChanged = true;
                  }
                }
              }
            }
            if (_nextIce[u] < 0.01) _nextIce[u] = 0;
          }
        }
        if (iceChanged) {
          state.glacierIce.set(_nextIce);
          terrainGeo.attributes.aGlacier.array.set(state.glacierIce);
          terrainGeo.attributes.aGlacier.needsUpdate = true;
        }
        if (terrainChanged) {
          const pos = terrainGeo.attributes.position;
          for (let i = 0; i < N; i++) pos.setY(i, state.heights[i] * HEIGHT_SCALE);
          pos.needsUpdate = true;
          terrainGeo.computeVertexNormals();
          terrainGeo.attributes.aSediment.array.set(state.sediment);
          terrainGeo.attributes.aSediment.needsUpdate = true;
          requestHydrologyWorker();
        }
      }

      // ==========================================
      // 5B-3. 实时浅水流动模拟 (生成水向低处流动与蓄积)
      // ==========================================
      const _nextWater = new Float32Array(GRID_SIZE * GRID_SIZE);
      function stepDynamicWater(dt, deferMeshUpdate = false) {
        if (dt <= 0) return false;
        const N = GRID_SIZE * GRID_SIZE;
        const hArr = state.heights;
        const wArr = state.waterDepth;
        _nextWater.set(wArr);
        let hasWater = false;
        const rate = Math.min(0.22, dt * 0.42);

        for (let r = 1; r < GRID_SIZE - 1; r++) {
          const rowOff = r * GRID_SIZE;
          for (let c = 1; c < GRID_SIZE - 1; c++) {
            const u = rowOff + c;
            const w = wArr[u];
            if (w < 0.002) continue;
            hasWater = true;

            const h = hArr[u];
            if (h <= state.seaLevel) {
              _nextWater[u] *= 0.78;
              continue;
            }

            const hu = h + w;
            const d0 = hu - (hArr[u - 1] + wArr[u - 1]);
            const d1 = hu - (hArr[u + 1] + wArr[u + 1]);
            const d2 = hu - (hArr[u - GRID_SIZE] + wArr[u - GRID_SIZE]);
            const d3 = hu - (hArr[u + GRID_SIZE] + wArr[u + GRID_SIZE]);
            const p0 = d0 > 0 ? d0 : 0, p1 = d1 > 0 ? d1 : 0, p2 = d2 > 0 ? d2 : 0, p3 = d3 > 0 ? d3 : 0;
            const sumDiff = p0 + p1 + p2 + p3;

            if (sumDiff > 0) {
              let totalOut = sumDiff * rate;
              if (totalOut > w * 0.98) totalOut = w * 0.98;
              const scale = totalOut / sumDiff;
              _nextWater[u] -= totalOut;
              if (p0 > 0) _nextWater[u - 1] += p0 * scale;
              if (p1 > 0) _nextWater[u + 1] += p1 * scale;
              if (p2 > 0) _nextWater[u - GRID_SIZE] += p2 * scale;
              if (p3 > 0) _nextWater[u + GRID_SIZE] += p3 * scale;
            }
            // 高山斜坡快速排水恢复土层，低洼深湖泊极慢蒸发得以长期保留
            const isDeepPool = _nextWater[u] > 0.55;
            const evapRate = isDeepPool ? 0.0012 : (h > 25 ? 0.032 : 0.012);
            _nextWater[u] = _nextWater[u] * (1 - evapRate * dt);
            if (_nextWater[u] < 0.015) _nextWater[u] = 0;
          }
        }

        // 边界排水
        for (let i = 0; i < GRID_SIZE; i++) {
          _nextWater[i] = 0;
          _nextWater[(GRID_SIZE - 1) * GRID_SIZE + i] = 0;
          _nextWater[i * GRID_SIZE] = 0;
          _nextWater[i * GRID_SIZE + (GRID_SIZE - 1)] = 0;
        }

        wArr.set(_nextWater);
        let stillHasWater = false;
        for (let i = 0; i < N; i++) {
          if (wArr[i] >= 0.015) { stillHasWater = true; break; }
        }
        if (!deferMeshUpdate && (hasWater || stillHasWater)) {
          const dynAttr = terrainGeo.attributes.aDynWater;
          dynAttr.array.set(wArr);
          dynAttr.needsUpdate = true;
          updateDynWaterMesh();
        }
        return hasWater || stillHasWater;
      }

      function syncTerrainToMesh() {
        const pos = terrainGeo.attributes.position;
        let minE = Infinity, maxE = -Infinity;
        for (let i = 0; i < state.heights.length; i++) {
          const h = state.heights[i];
          if (h < minE) minE = h;
          if (h > maxE) maxE = h;
          pos.setY(i, h * HEIGHT_SCALE);
          const normH = Math.max(0, Math.min(255, Math.round(((h + 35) / 150) * 255)));
          const tOff = i * 4;
          oceanHeightData[tOff] = normH;
          oceanHeightData[tOff + 1] = normH;
          oceanHeightData[tOff + 2] = normH;
          oceanHeightData[tOff + 3] = 255;
        }
        oceanHeightTex.needsUpdate = true;
        const sedAttrS = terrainGeo.attributes.aSediment;
        sedAttrS.array.set(state.sediment);
        sedAttrS.needsUpdate = true;
        terrainGeo.attributes.aLava.array.set(state.lavaDepth);
        terrainGeo.attributes.aLava.needsUpdate = true;
        terrainGeo.attributes.aGlacier.array.set(state.glacierIce);
        terrainGeo.attributes.aGlacier.needsUpdate = true;
        state.minElev = minE;
        state.maxElev = maxE;
        pos.needsUpdate = true;
        terrainGeo.computeVertexNormals();
        updateSkirtGeometry();
        computePrecipitation();
        computeHydrology();
        updateDynWaterMesh();
        document.getElementById('stat-range').textContent = `海拔: ${Math.round(minE)}m ~ ${Math.round(maxE)}m`;
        updateTreeInstances();
        render2DContours();
      }

      // ==========================================
      // 6. 程序化地形生成 (4种经典地貌)
      // ==========================================
      function generateTerrain(seed, preset) {
        state.waterSource.fill(0);
        state.waterDepth.fill(0);
        state.sediment.fill(0);
        state.lavaDepth.fill(0);
        state.glacierIce.fill(0);
        if (terrainGeo.attributes.aLava) {
          terrainGeo.attributes.aLava.array.fill(0);
          terrainGeo.attributes.aLava.needsUpdate = true;
        }
        if (terrainGeo.attributes.aGlacier) {
          terrainGeo.attributes.aGlacier.array.fill(0);
          terrainGeo.attributes.aGlacier.needsUpdate = true;
        }
        const n = new Noise2D(seed);
        const nRock = new Noise2D(seed + 777);
        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            const nx = (c / (GRID_SIZE - 1)) * 2 - 1;
            const nz = (r / (GRID_SIZE - 1)) * 2 - 1;
            const dist = Math.sqrt(nx * nx + nz * nz);
            let h = 0;

            if (preset === 'archipelago') {
              const f = n.fbm(nx * 2.2 + 3.1, nz * 2.2 + 1.7, 5);
              const ridge = 1.0 - Math.abs(n.noise(nx * 3.0 - 2.0, nz * 3.0 + 4.0));
              const falloff = Math.max(0, 1.0 - Math.pow(dist * 0.92, 2.2));
              h = (f * 68 + ridge * 32) * falloff - 14 + (1 - falloff) * -10;
            } else if (preset === 'volcano') {
              const cone = Math.max(0, 1.0 - dist * 1.15);
              const crater = dist < 0.22 ? (0.22 - dist) * 180 : 0;
              const detail = n.fbm(nx * 3.5 + 1.2, nz * 3.5 + 5.4, 4) * 28;
              h = Math.pow(cone, 1.45) * 95 - crater + detail - 10;
            } else if (preset === 'canyon') {
              const base = n.fbm(nx * 2.0 + 7.2, nz * 2.0 + 2.3, 4) * 45 + 32;
              const riverCurve = Math.sin(nx * 2.6 + n.noise(nx * 2, nz * 2) * 0.8) * 0.35;
              const dRiver = Math.abs(nz - riverCurve);
              const carve = Math.exp(-Math.pow(dRiver * 5.2, 2)) * 55;
              h = base - carve;
            } else if (preset === 'corridor') {
              // 河西走廊：南侧高耸祁连雪山，中部狭长绿洲走廊，北侧戈壁丘陵
              const mountain = Math.exp(-Math.pow((nz - 0.55) * 2.8, 2)) * 88;
              const northPlateau = Math.exp(-Math.pow((nz + 0.65) * 2.4, 2)) * 34;
              const valleyFloor = 14 + n.fbm(nx * 2.2 + 2.1, nz * 2.2 + 1.4, 4) * 18;
              const ridgeDetail = (1.0 - Math.abs(n.noise(nx * 4.5, nz * 4.5))) * 22 * (mountain / 88);
              h = valleyFloor + mountain + northPlateau + ridgeDetail;
            } else if (preset === 'rift') {
              // 东非大裂谷：高原隆起 + 中央深邃构造裂谷与裂谷湖
              const plateau = 42 + n.fbm(nx * 2.0 + 3.7, nz * 2.0 + 6.2, 4) * 22;
              const riftCenter = Math.sin(nz * 2.2 + 0.4) * 0.22;
              const dRift = Math.abs(nx - riftCenter);
              const rim = Math.exp(-Math.pow((dRift - 0.28) * 6.0, 2)) * 36;
              const trough = Math.exp(-Math.pow(dRift * 5.8, 2)) * 62;
              h = plateau + rim - trough;
            } else {
              const f = n.fbm(nx * 1.8 + 4.5, nz * 1.8 + 8.1, 4);
              h = f * 48 + 18;
            }

            const idxG = r * GRID_SIZE + c;
            state.heights[idxG] = Math.max(-35, Math.min(115, h));
            state.rockHardness[idxG] = Math.max(0.2, Math.min(1.0, 0.55 + nRock.fbm(nx * 2.5, nz * 2.5, 3) * 0.65));
          }
        }
        syncTerrainToMesh();
        populateNaturalForest();
      }

      // ==========================================
      // 7. 2D 实时等高线地形图 (Marching Squares)
      // ==========================================
      const contourCanvas = document.getElementById('contour-canvas');
      const ctx2d = contourCanvas.getContext('2d');

      function getElevationColor2D(h) {
        if (h >= state.snowLine && h > state.seaLevel + 2) return [245, 250, 255];
        const rel = h - state.seaLevel;
        if (rel < -6) return [56, 125, 184];
        if (rel < 0)  return [115, 186, 217];
        if (rel < 4)  return [242, 224, 158];
        if (rel < 22) return [115, 199, 92];
        if (rel < 45) return [61, 148, 82];
        return [158, 135, 112];
      }

      function getPrecipColor2D(p) {
        if (p < 250)  return [243, 217, 132];
        if (p < 550)  return [168, 222, 138];
        if (p < 950)  return [72, 194, 168];
        if (p < 1400) return [52, 143, 219];
        return [46, 79, 184];
      }

      function classifyBiome(idx) {
        const h = state.heights[idx];
        const rel = h - state.seaLevel;
        if (rel < 0) return { name: '海洋', rgb: [56, 138, 200] };
        if (h >= state.snowLine && rel > 1.5) return { name: '冰川雪原', rgb: [242, 248, 255] };
        const t = state.globalTemp - rel * 0.42;
        const m = state.precip[idx] + (state.flow[idx] > 1.85 ? 360 : 0) + state.sediment[idx] * 90;
        if (t < 2) return { name: '寒带冻原', rgb: [168, 184, 173] };
        if (rel > 50) return { name: '高山裸岩', rgb: [148, 128, 112] };
        if (m < 260) return t > 16 ? { name: '热带荒漠', rgb: [227, 196, 122] } : { name: '温带戈壁', rgb: [191, 184, 138] };
        if (m < 520) return t > 18 ? { name: '稀树草原', rgb: [179, 201, 92] } : { name: '温带草原', rgb: [128, 194, 97] };
        if (t > 21) return { name: '热带雨林', rgb: [36, 138, 71] };
        if (t < 10) return { name: '寒温针叶林', rgb: [56, 125, 87] };
        return { name: '温带阔叶林', rgb: [82, 176, 87] };
      }

      let contour2DDirty = false;
      function render2DContours() {
        const cp = document.getElementById('contour-panel');
        if (cp && cp.classList.contains('hidden')) {
          contour2DDirty = true;
          return;
        }
        contour2DDirty = false;
        const size = 320;
        if (contourCanvas.width !== size) {
          contourCanvas.width = size;
          contourCanvas.height = size;
        }
        const imgData = ctx2d.createImageData(size, size);
        const data = imgData.data;
        const isPrecip = state.mapMode === 'precip';
        const isBiome = state.mapMode === 'biome';
        const field = isPrecip ? state.precip : state.heights;

        for (let py = 0; py < size; py++) {
          const gy = (py / (size - 1)) * (GRID_SIZE - 1);
          const r0 = Math.floor(gy), r1 = Math.min(GRID_SIZE - 1, r0 + 1);
          const ty = gy - r0;
          for (let px = 0; px < size; px++) {
            const gx = (px / (size - 1)) * (GRID_SIZE - 1);
            const c0 = Math.floor(gx), c1 = Math.min(GRID_SIZE - 1, c0 + 1);
            const tx = gx - c0;

            const v00 = field[r0 * GRID_SIZE + c0];
            const v10 = field[r0 * GRID_SIZE + c1];
            const v01 = field[r1 * GRID_SIZE + c0];
            const v11 = field[r1 * GRID_SIZE + c1];
            const val = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;

            let [r, g, b] = isBiome ? classifyBiome(r0 * GRID_SIZE + c0).rgb : (isPrecip ? getPrecipColor2D(val) : getElevationColor2D(val));
            // 2D 地形西北光照浮雕阴影 (Hillshade)
            if (r0 > 0 && c0 > 0 && state.heights[r0 * GRID_SIZE + c0] > state.seaLevel) {
              const dhx = state.heights[r0 * GRID_SIZE + c0] - state.heights[r0 * GRID_SIZE + c0 - 1];
              const dhy = state.heights[r0 * GRID_SIZE + c0] - state.heights[(r0 - 1) * GRID_SIZE + c0];
              const shade = Math.max(0.78, Math.min(1.14, 1.0 - (dhx + dhy) * 0.025));
              r = Math.min(255, Math.round(r * shade));
              g = Math.min(255, Math.round(g * shade));
              b = Math.min(255, Math.round(b * shade));
            }
            if (state.showRivers) {
              const hNear = state.heights[r0 * GRID_SIZE + c0];
              if (hNear > state.seaLevel) {
                const lk = state.lakeDepth[r0 * GRID_SIZE + c0];
                const fl = state.flow[r0 * GRID_SIZE + c0];
                const dw = state.waterDepth[r0 * GRID_SIZE + c0];
                const ms = state.meltShare[r0 * GRID_SIZE + c0];
                const lv2 = state.lavaDepth[r0 * GRID_SIZE + c0];
                const gl2 = state.glacierIce[r0 * GRID_SIZE + c0];
                if (lv2 > 0.05) {
                  r = 249; g = 115; b = 22;
                } else if (gl2 > 0.12) {
                  r = 205; g = 238; b = 255;
                } else if (dw > 0.08) {
                  r = 14; g = 165; b = 233;
                } else if (lk > 0.75) {
                  r = Math.round(46 * (1 - ms) + 64 * ms);
                  g = Math.round(173 * (1 - ms) + 228 * ms);
                  b = Math.round(242 * (1 - ms) + 235 * ms);
                }
              }
            }
            const idx = (py * size + px) * 4;
            data[idx] = r;
            data[idx + 1] = g;
            data[idx + 2] = b;
            data[idx + 3] = 255;
          }
        }
        ctx2d.putImageData(imgData, 0, 0);

        // 在 2D 总地图上绘制连续矢量河流线段 (上游细、下游粗，无虚线断点)
        if (state.showRivers) {
          const cellW2d = size / (GRID_SIZE - 1);
          ctx2d.save();
          ctx2d.lineCap = 'round';
          ctx2d.lineJoin = 'round';
          for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
              const u = r * GRID_SIZE + c;
              const fl = state.flow[u];
              if (fl < 1.65 || state.heights[u] <= state.seaLevel) continue;
              const v = state.flowNext[u];
              if (v < 0) continue;
              const vr = Math.floor(v / GRID_SIZE);
              const vc = v % GRID_SIZE;
              const ms = state.meltShare[u];
              const cr = Math.round(20 * (1 - ms) + 45 * ms);
              const cg = Math.round(145 * (1 - ms) + 215 * ms);
              const cb = Math.round(235 * (1 - ms) + 230 * ms);
              ctx2d.strokeStyle = `rgb(${cr},${cg},${cb})`;
              ctx2d.lineWidth = Math.min(4.2, 1.1 + (fl - 1.65) * 0.9);
              ctx2d.beginPath();
              ctx2d.moveTo(c * cellW2d, r * cellW2d);
              ctx2d.lineTo(vc * cellW2d, vr * cellW2d);
              ctx2d.stroke();
            }
          }
          ctx2d.restore();
        }

        if (state.show2DContours) {
        const interval = isPrecip ? state.precipInterval : state.contourInterval;
        const minV = isPrecip ? state.minPrecip : state.minElev;
        const maxV = isPrecip ? state.maxPrecip : state.maxElev;
        const unit = isPrecip ? 'mm' : 'm';
        const startLevel = Math.ceil(minV / interval) * interval;
        const endLevel = Math.floor(maxV / interval) * interval;
        const cellW = size / (GRID_SIZE - 1);

        const interp = (v1, v2, level) => {
          const d = v2 - v1;
          return Math.abs(d) < 1e-5 ? 0.5 : (level - v1) / d;
        };

        const placedLabels = [];
        const labelQueue = [];

        for (let level = startLevel; level <= endLevel; level += interval) {
          const stepIdx = Math.round(level / interval);
          const isMajor = Math.abs(stepIdx % (isPrecip ? 4 : 5)) === 0;
          const isLabelLevel = isMajor || Math.abs(stepIdx % 2) === 0;
          const isSea = !isPrecip && Math.abs(level - state.seaLevel) < 0.1;

          ctx2d.beginPath();
          ctx2d.lineWidth = isSea ? 2.0 : (isMajor ? 1.8 : 0.85);
          ctx2d.strokeStyle = isSea ? '#0369a1' : (isMajor ? 'rgba(15, 23, 42, 0.92)' : 'rgba(15, 23, 42, 0.42)');

          const candidates = [];

          for (let r = 0; r < GRID_SIZE - 1; r++) {
            for (let c = 0; c < GRID_SIZE - 1; c++) {
              const v0 = field[r * GRID_SIZE + c];
              const v1 = field[r * GRID_SIZE + c + 1];
              const v2 = field[(r + 1) * GRID_SIZE + c + 1];
              const v3 = field[(r + 1) * GRID_SIZE + c];

              const code =
                (v0 >= level ? 8 : 0) |
                (v1 >= level ? 4 : 0) |
                (v2 >= level ? 2 : 0) |
                (v3 >= level ? 1 : 0);

              if (code === 0 || code === 15) continue;

              const x0 = c * cellW, y0 = r * cellW;
              const top = [x0 + interp(v0, v1, level) * cellW, y0];
              const right = [x0 + cellW, y0 + interp(v1, v2, level) * cellW];
              const bottom = [x0 + interp(v3, v2, level) * cellW, y0 + cellW];
              const left = [x0, y0 + interp(v0, v3, level) * cellW];

              const seg = (pA, pB) => {
                ctx2d.moveTo(pA[0], pA[1]);
                ctx2d.lineTo(pB[0], pB[1]);
                if (isLabelLevel || isSea) {
                  const mx = (pA[0] + pB[0]) * 0.5;
                  const my = (pA[1] + pB[1]) * 0.5;
                  if (mx > 26 && mx < size - 26 && my > 20 && my < size - 20) {
                    const ang = Math.atan2(pB[1] - pA[1], pB[0] - pA[0]);
                    candidates.push({ x: mx, y: my, ang, priority: isMajor ? 2 : (isSea ? 1.5 : 1) });
                  }
                }
              };

              switch (code) {
                case 1: case 14: seg(left, bottom); break;
                case 2: case 13: seg(bottom, right); break;
                case 3: case 12: seg(left, right); break;
                case 4: case 11: seg(top, right); break;
                case 5: seg(left, top); seg(bottom, right); break;
                case 6: case 9: seg(top, bottom); break;
                case 7: case 8: seg(left, top); break;
                case 10: seg(top, right); seg(left, bottom); break;
              }
            }
          }
          ctx2d.stroke();

          if (candidates.length > 0) {
            // 优先取每条等高线中段附近的候选点
            const stepPick = Math.max(1, Math.floor(candidates.length / 4));
            for (let i = Math.floor(stepPick / 2); i < candidates.length; i += stepPick) {
              const cand = candidates[i];
              const tooClose = placedLabels.some((p) => Math.hypot(p.x - cand.x, p.y - cand.y) < 46);
              if (!tooClose) {
                placedLabels.push(cand);
                labelQueue.push({
                  x: cand.x,
                  y: cand.y,
                  ang: cand.ang,
                  text: `${Math.round(level)}${unit}`,
                  isMajor,
                  isSea
                });
                break; // 每个高度层在主区域先标 1~2 个清晰数值，避免杂乱
              }
            }
          }
        }

        // 绘制等高线海拔数字标注 (带白色描边防遮挡)
        ctx2d.save();
        ctx2d.textAlign = 'center';
        ctx2d.textBaseline = 'middle';
        for (const lbl of labelQueue) {
          let angle = lbl.ang;
          if (angle > Math.PI * 0.5) angle -= Math.PI;
          if (angle < -Math.PI * 0.5) angle += Math.PI;

          ctx2d.save();
          ctx2d.translate(lbl.x, lbl.y);
          ctx2d.rotate(angle);
          ctx2d.font = lbl.isMajor ? '700 11px Inter, sans-serif' : '600 10px Inter, sans-serif';
          ctx2d.lineJoin = 'round';
          ctx2d.lineWidth = 3.5;
          ctx2d.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx2d.strokeText(lbl.text, 0, 0);
          ctx2d.fillStyle = lbl.isSea ? '#0369a1' : '#0f172a';
          ctx2d.fillText(lbl.text, 0, 0);
          ctx2d.restore();
        }
        ctx2d.restore();
        }

        // 在等降水量线模式或开启季风时，绘制右上角风向罗盘箭头
        if (isPrecip || state.showWindAnim) {
          const { dx, dz } = getWindDirVector();
          const cx = size - 26, cy = 26, r = 15;
          ctx2d.save();
          ctx2d.fillStyle = 'rgba(255, 255, 255, 0.88)';
          ctx2d.strokeStyle = '#0f172a';
          ctx2d.lineWidth = 1.8;
          ctx2d.beginPath();
          ctx2d.arc(cx, cy, r, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.stroke();

          const ang = Math.atan2(dz, dx);
          ctx2d.translate(cx, cy);
          ctx2d.rotate(ang);
          ctx2d.strokeStyle = '#0284c7';
          ctx2d.fillStyle = '#0284c7';
          ctx2d.lineWidth = 2.2;
          ctx2d.beginPath();
          ctx2d.moveTo(-9, 0);
          ctx2d.lineTo(7, 0);
          ctx2d.stroke();
          ctx2d.beginPath();
          ctx2d.moveTo(10, 0);
          ctx2d.lineTo(3, -4);
          ctx2d.lineTo(3, 4);
          ctx2d.closePath();
          ctx2d.fill();
          ctx2d.restore();
        }
      }

      contourCanvas.addEventListener('mousemove', (e) => {
        const rect = contourCanvas.getBoundingClientRect();
        const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const c = Math.round(u * (GRID_SIZE - 1));
        const r = Math.round(v * (GRID_SIZE - 1));
        const idx2 = r * GRID_SIZE + c;
        if (state.mapMode === 'precip') {
          document.getElementById('contour-hover-elev').textContent = `${Math.round(state.precip[idx2])} mm`;
        } else if (state.mapMode === 'biome') {
          const b = classifyBiome(idx2);
          const lt = Math.round(state.globalTemp - Math.max(0, state.heights[idx2] - state.seaLevel) * 0.42);
          const bName = (typeof I18N !== 'undefined' && I18N[currentLang] && I18N[currentLang].biomes[b.name]) || b.name; document.getElementById('contour-hover-elev').textContent = `${bName} ${lt}°C`;
        } else {
          document.getElementById('contour-hover-elev').textContent = `${state.heights[idx2].toFixed(1)} m`;
        }
      });
      contourCanvas.addEventListener('mouseleave', () => {
        document.getElementById('contour-hover-elev').textContent = state.mapMode === 'precip' ? '-- mm' : '-- m';
      });

      // ==========================================
      // 8. 射线拾取与地形雕刻笔刷
      // ==========================================
      const raycaster = new THREE.Raycaster();
      const pointerNDC = new THREE.Vector2();

      function sampleElevationAtWorld(wx, wz) {
        const u = (wx + WORLD_SIZE * 0.5) / WORLD_SIZE;
        const v = (wz + WORLD_SIZE * 0.5) / WORLD_SIZE;
        const c = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(u * (GRID_SIZE - 1))));
        const r = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(v * (GRID_SIZE - 1))));
        return state.heights[r * GRID_SIZE + c];
      }

      function pushUndoSnapshot() {
        state.undoStack.push({
          heights: new Float32Array(state.heights),
          vegetation: new Float32Array(state.vegetation)
        });
        if (state.undoStack.length > 20) state.undoStack.shift();
        document.getElementById('btn-undo').disabled = false;
      }

      function applyBrush(wx, wz) {
        const radius = state.brushRadius;
        const strength = state.brushStrength * 2.2;
        const step = WORLD_SIZE / (GRID_SIZE - 1);
        let changed = false;

        let tempCopy = null;
        if (state.tool === 'smooth') {
          tempCopy = new Float32Array(state.heights);
        }

        for (let r = 0; r < GRID_SIZE; r++) {
          const pz = -WORLD_SIZE * 0.5 + r * step;
          if (Math.abs(pz - wz) > radius) continue;
          for (let c = 0; c < GRID_SIZE; c++) {
            const px = -WORLD_SIZE * 0.5 + c * step;
            const dist = Math.hypot(px - wx, pz - wz);
            if (dist > radius) continue;

            const falloff = 0.5 * (1 + Math.cos(Math.PI * (dist / radius)));
            const idx = r * GRID_SIZE + c;

            if (state.tool === 'raise') {
              state.heights[idx] = Math.min(115, state.heights[idx] + strength * falloff);
            } else if (state.tool === 'lower') {
              state.heights[idx] = Math.max(-35, state.heights[idx] - strength * falloff);
            } else if (state.tool === 'flatten') {
              const t = Math.min(1, falloff * state.brushStrength * 0.45);
              state.heights[idx] += (state.flattenTarget - state.heights[idx]) * t;
            } else if (state.tool === 'smooth' && tempCopy) {
              let sum = 0, cnt = 0;
              for (let dr = -1; dr <= 1; dr++) {
                for (let dc = -1; dc <= 1; dc++) {
                  const nr = r + dr, nc = c + dc;
                  if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
                    sum += tempCopy[nr * GRID_SIZE + nc];
                    cnt++;
                  }
                }
              }
              const avg = sum / cnt;
              state.heights[idx] += (avg - state.heights[idx]) * falloff * Math.min(1, state.brushStrength * 0.7);
            } else if (state.tool === 'plant') {
              if (state.heights[idx] > state.seaLevel + 1.0) {
                state.vegetation[idx] = Math.min(1.0, state.vegetation[idx] + 0.35 * falloff);
              }
            } else if (state.tool === 'clear-veg') {
              state.vegetation[idx] = Math.max(0.0, state.vegetation[idx] - 0.5 * falloff);
            } else if (state.tool === 'rain') {
              if (state.heights[idx] > state.seaLevel) {
                state.waterDepth[idx] = Math.min(18.0, state.waterDepth[idx] + 2.4 * state.brushStrength * falloff);
              }
            } else if (state.tool === 'lake') {
              // 下挖平滑湖盆并同步蓄满清澈湖水
              state.heights[idx] = Math.max(-28, state.heights[idx] - strength * 1.15 * falloff);
              state.vegetation[idx] = Math.max(0, state.vegetation[idx] - 0.6 * falloff);
              state.lavaDepth[idx] = 0;
              if (falloff > 0.18) {
                state.waterDepth[idx] = Math.min(16.0, state.waterDepth[idx] + 1.9 * state.brushStrength * falloff);
              }
            } else if (state.tool === 'volcano') {
              // 锥形火山口喷发隆起 + 中央喷涌炽热岩浆
              const coneLift = falloff > 0.65 ? -0.35 * strength * (falloff - 0.65) : strength * 0.95 * falloff;
              state.heights[idx] = Math.min(115, state.heights[idx] + coneLift);
              state.rockHardness[idx] = Math.min(1.0, state.rockHardness[idx] + 0.35 * falloff);
              if (falloff > 0.42) {
                state.lavaDepth[idx] = Math.min(12.0, state.lavaDepth[idx] + 2.2 * state.brushStrength * falloff);
                state.glacierIce[idx] = 0;
                state.vegetation[idx] = 0;
              }
            }
            changed = true;
          }
        }
        if (changed) { syncTerrainToMesh(); playSfx(state.tool); }
      }

      function raycastTerrain(clientX, clientY) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNDC, camera);
        const hits = raycaster.intersectObject(terrainMesh);
        if (hits.length > 0) {
          return hits[0].point;
        }
        return null;
      }

      // ==========================================
      // 9. 指针与触控交互 (雕刻 + 轨道旋转)
      // ==========================================
      let activeAction = null;
      let lastPointer = { x: 0, y: 0 };
      const activePointers = new Map();
      let lastPinchDist = 0;

      const domEl = renderer.domElement;
      domEl.addEventListener('contextmenu', (e) => e.preventDefault());

      domEl.addEventListener('pointerdown', (e) => {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        lastPointer = { x: e.clientX, y: e.clientY };

        if (activePointers.size === 2) {
          activeAction = 'pinch';
          const pts = Array.from(activePointers.values());
          lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          return;
        }

        const isOrbitBtn = e.button === 2 || e.button === 1 || state.tool === 'orbit';
        if (isOrbitBtn) {
          activeAction = 'orbit';
        } else {
          const hit = raycastTerrain(e.clientX, e.clientY);
          if (hit) {
            if (state.tool === 'pin') {
              addMapPin(hit.x, hit.z);
              activeAction = null;
            } else if (state.tool === 'route') {
              addRouteNode(hit.x, hit.z);
              activeAction = null;
            } else if (state.tool === 'profile') {
              addProfilePoint(hit.x, hit.z);
              activeAction = null;
            } else {
              activeAction = 'brush';
              pushUndoSnapshot();
              if (state.tool === 'flatten') {
                state.flattenTarget = sampleElevationAtWorld(hit.x, hit.z);
              }
              applyBrush(hit.x, hit.z);
            }
          } else {
            activeAction = 'orbit';
          }
        }
      });

      window.addEventListener('pointermove', (e) => {
        if (activePointers.has(e.pointerId)) {
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        if (!['orbit', 'pin', 'route', 'profile'].includes(state.tool) && activeAction !== 'orbit') {
          const hit = raycastTerrain(e.clientX, e.clientY);
          if (hit) {
            terrainUniforms.uBrushPos.value.set(hit.x, hit.z);
            terrainUniforms.uShowBrush.value = 1.0;
            const elev = sampleElevationAtWorld(hit.x, hit.z);
            document.getElementById('stat-cursor').textContent = `指针: ${elev.toFixed(1)}m`;
            if (activeAction === 'brush') {
              applyBrush(hit.x, hit.z);
            }
          } else {
            terrainUniforms.uShowBrush.value = 0.0;
            document.getElementById('stat-cursor').textContent = '指针: --';
          }
        } else {
          terrainUniforms.uShowBrush.value = 0.0;
        }

        if (activeAction === 'orbit') {
          const dx = e.clientX - lastPointer.x;
          const dy = e.clientY - lastPointer.y;
          camCtrl.theta -= dx * 0.008;
          camCtrl.phi = Math.max(0.18, Math.min(Math.PI * 0.46, camCtrl.phi - dy * 0.008));
          camCtrl.update();
          lastPointer = { x: e.clientX, y: e.clientY };
        } else if (activeAction === 'pinch' && activePointers.size === 2) {
          const pts = Array.from(activePointers.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const delta = dist - lastPinchDist;
          camCtrl.radius = Math.max(24, Math.min(100, camCtrl.radius - delta * 0.12));
          camCtrl.update();
          lastPinchDist = dist;
        }
      });

      window.addEventListener('pointerup', (e) => {
        activePointers.delete(e.pointerId);
        if (activePointers.size === 0) activeAction = null;
      });

      domEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        camCtrl.radius = Math.max(24, Math.min(100, camCtrl.radius + e.deltaY * 0.04));
        camCtrl.update();
      }, { passive: false });

      // ==========================================
      // 10. UI 控件绑定
      // ==========================================
      const toolIds = ['orbit', 'raise', 'lower', 'smooth', 'flatten', 'volcano', 'plant', 'clear-veg', 'rain', 'lake', 'pin', 'route', 'profile'];
      toolIds.forEach((id) => {
        document.getElementById(`tool-${id}`).addEventListener('click', () => {
          state.tool = id;
          toolIds.forEach((t) => {
            document.getElementById(`tool-${t}`).classList.toggle('active', t === id);
          });
          if (id === 'orbit') terrainUniforms.uShowBrush.value = 0.0;
        });
      });

      document.querySelectorAll('.preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          pushUndoSnapshot();
          state.preset = btn.dataset.preset;
          document.querySelectorAll('.preset-btn').forEach((b) => b.classList.toggle('active', b === btn));
          generateTerrain(state.seed, state.preset);
        });
      });

      document.getElementById('btn-random').addEventListener('click', () => {
        pushUndoSnapshot();
        state.seed = Math.floor(Math.random() * 9000) + 1000;
        document.getElementById('seed-label').textContent = `Seed: ${state.seed}`;
        generateTerrain(state.seed, state.preset);
      });

      document.getElementById('btn-undo').addEventListener('click', () => {
        if (state.undoStack.length === 0) return;
        const snap = state.undoStack.pop();
        state.heights = snap.heights;
        state.vegetation = snap.vegetation;
        document.getElementById('btn-undo').disabled = state.undoStack.length === 0;
        syncTerrainToMesh();
      });

      document.getElementById('slider-radius').addEventListener('input', (e) => {
        state.brushRadius = parseFloat(e.target.value);
        terrainUniforms.uBrushRadius.value = state.brushRadius;
        document.getElementById('val-radius').textContent = state.brushRadius.toFixed(1);
      });

      document.getElementById('slider-strength').addEventListener('input', (e) => {
        state.brushStrength = parseFloat(e.target.value);
        document.getElementById('val-strength').textContent = state.brushStrength.toFixed(2);
      });

      document.getElementById('chk-3d-contours').addEventListener('change', (e) => {
        state.show3DContours = e.target.checked;
        terrainUniforms.uShowContours.value = state.show3DContours ? 1.0 : 0.0;
      });

      document.getElementById('chk-water').addEventListener('change', (e) => {
        state.showWater = e.target.checked;
        updateWaterVisual();
      });

      document.getElementById('slider-interval').addEventListener('input', (e) => {
        state.contourInterval = parseFloat(e.target.value);
        terrainUniforms.uContourInterval.value = state.contourInterval;
        document.getElementById('val-interval').textContent = `${state.contourInterval} m`;
        render2DContours();
      });

      document.getElementById('slider-sea').addEventListener('input', (e) => {
        state.seaLevel = parseFloat(e.target.value);
        document.getElementById('val-sea').textContent = `${state.seaLevel} m`;
        updateWaterVisual();
        computePrecipitation();
        computeHydrology();
        updateDynWaterMesh();
        updateTreeInstances();
        render2DContours();
      });

      document.getElementById('slider-snow').addEventListener('input', (e) => {
        state.snowLine = parseFloat(e.target.value);
        terrainUniforms.uSnowLine.value = state.snowLine;
        document.getElementById('val-snow').textContent = `${state.snowLine} m`;
        computeHydrology();
        updateDynWaterMesh();
        updateTreeInstances();
        render2DContours();
      });

      document.getElementById('slider-melt').addEventListener('input', (e) => {
        state.meltRate = parseFloat(e.target.value);
        document.getElementById('val-melt').textContent = `${state.meltRate.toFixed(1)}x`;
        computeHydrology();
        updateDynWaterMesh();
        render2DContours();
      });

      const btnTopRivers = document.getElementById('btn-top-rivers');
      btnTopRivers.addEventListener('click', () => {
        state.showRivers = !state.showRivers;
        btnTopRivers.classList.toggle('active', state.showRivers);
        terrainUniforms.uShowRivers.value = state.showRivers ? 1.0 : 0.0;
        dynWaterUniforms.uShowRivers.value = state.showRivers ? 1.0 : 0.0;
        render2DContours();
      });

      document.getElementById('btn-reset-cam').addEventListener('click', () => camCtrl.reset());

      document.getElementById('btn-drain-water').addEventListener('click', () => {
        playSfx('water');
        state.waterDepth.fill(0);
        state.waterSource.fill(0);
        terrainGeo.attributes.aDynWater.array.fill(0);
        terrainGeo.attributes.aDynWater.needsUpdate = true;
        computeHydrology();
        updateDynWaterMesh();
        render2DContours();
      });

      document.getElementById('btn-flat-terrain').addEventListener('click', () => {
        pushUndoSnapshot();
        state.heights.fill(5);
        state.vegetation.fill(0);
        syncTerrainToMesh();
      });

      const btnTopErosion = document.getElementById('btn-top-erosion');
      btnTopErosion.addEventListener('click', () => {
        state.erosionActive = !state.erosionActive;
        btnTopErosion.classList.toggle('active', state.erosionActive);
      });
      document.getElementById('btn-auto-forest').addEventListener('click', () => {
        playSfx('plant');
        pushUndoSnapshot();
        populateNaturalForest();
      });
      document.getElementById('btn-storm-erosion').addEventListener('click', () => {
        playSfx('storm');
        pushUndoSnapshot();
        for (let k = 0; k < 5; k++) runSoilErosionStep(1.8);
      });

      const settingsPanel = document.getElementById('settings-panel');
      const contourPanel = document.getElementById('contour-panel');
      const btnToggleSettings = document.getElementById('btn-toggle-settings');
      const btnToggle2d = document.getElementById('btn-toggle-2d');

      function setSettingsVisible(visible) {
        settingsPanel.classList.toggle('hidden', !visible);
        btnToggleSettings.classList.toggle('active', visible);
      }
      function setContourVisible(visible) {
        contourPanel.classList.toggle('hidden', !visible);
        btnToggle2d.classList.toggle('active', visible);
        if (visible && contour2DDirty) render2DContours();
      }

      btnToggleSettings.addEventListener('click', () => {
        setSettingsVisible(settingsPanel.classList.contains('hidden'));
      });
      document.getElementById('btn-close-settings').addEventListener('click', () => {
        setSettingsVisible(false);
      });

      btnToggle2d.addEventListener('click', () => {
        setContourVisible(contourPanel.classList.contains('hidden'));
      });
      document.getElementById('btn-close-2d').addEventListener('click', () => {
        setContourVisible(false);
      });
      document.getElementById('btn-toggle-2d-contours').addEventListener('click', (e) => {
        state.show2DContours = !state.show2DContours;
        e.currentTarget.classList.toggle('active', state.show2DContours);
        render2DContours();
      });

      if (window.innerWidth < 768) {
        settingsPanel.classList.add('hidden');
        document.getElementById('btn-toggle-settings').classList.remove('active');
      } else {
        document.getElementById('btn-toggle-settings').classList.add('active');
      }

      // ==========================================
      // 11. 窗口缩放与渲染循环
      // ==========================================
      window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
      });

      document.getElementById('btn-undo').disabled = true;
      updateWaterVisual();
      generateTerrain(state.seed, state.preset);

      function getCompassName(deg) {
        const dirs = (typeof I18N !== 'undefined' && I18N[currentLang]) ? I18N[currentLang].compass : ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
        return dirs[Math.round(deg / 45) % 8];
      }

      const btnTopWind = document.getElementById('btn-top-wind');
      const btnTopPrecip = document.getElementById('btn-top-precip');
      const chkWindAnim = document.getElementById('chk-wind-anim');
      const chk3dPrecip = document.getElementById('chk-3d-precip');

      function setWindVisible(visible) {
        if (!visible && state.showWindAnim) {
          // 季风停止时，把当前已降落并汇聚在河湖里的水保留进动态水体，而不是瞬间消失
          for (let i = 0; i < state.heights.length; i++) {
            if (state.heights[i] > state.seaLevel) {
              const existingPool = Math.max(
                state.lakeDepth[i],
                state.flow[i] > 0.82 ? (state.flow[i] - 0.82) * 0.42 : 0
              );
              if (existingPool > state.waterDepth[i]) {
                state.waterDepth[i] = existingPool;
              }
            }
          }
        }
        state.showWindAnim = visible;
        chkWindAnim.checked = visible;
        btnTopWind.classList.toggle('active', visible);
        computePrecipitation();
        computeHydrology();
        updateDynWaterMesh();
        render2DContours();
      }
      function setPrecip3DVisible(visible) {
        state.show3DPrecip = visible;
        chk3dPrecip.checked = visible;
        btnTopPrecip.classList.toggle('active', visible);
        terrainUniforms.uShowPrecip.value = visible ? 1.0 : 0.0;
      }

      btnTopWind.addEventListener('click', () => setWindVisible(!state.showWindAnim));
      chkWindAnim.addEventListener('change', (e) => setWindVisible(e.target.checked));
      const btnTopClouds = document.getElementById('btn-top-clouds');
      const btnTopRainAnim = document.getElementById('btn-top-rain-anim');
      const chkClouds = document.getElementById('chk-clouds');
      const chkRainAnim = document.getElementById('chk-rain-anim');

      function setCloudsVisible(v) {
        state.showClouds = v;
        chkClouds.checked = v;
        btnTopClouds.classList.toggle('active', v);
      }
      function setRainAnimVisible(v) {
        state.showRainAnim = v;
        chkRainAnim.checked = v;
        btnTopRainAnim.classList.toggle('active', v);
      }
      btnTopClouds.addEventListener('click', () => setCloudsVisible(!state.showClouds));
      chkClouds.addEventListener('change', (e) => setCloudsVisible(e.target.checked));
      btnTopRainAnim.addEventListener('click', () => setRainAnimVisible(!state.showRainAnim));
      chkRainAnim.addEventListener('change', (e) => setRainAnimVisible(e.target.checked));

      btnTopPrecip.addEventListener('click', () => setPrecip3DVisible(!state.show3DPrecip));
      chk3dPrecip.addEventListener('change', (e) => setPrecip3DVisible(e.target.checked));
      function setWindDirection(deg) {
        state.windFromDeg = ((deg % 360) + 360) % 360;
        const name = getCompassName(state.windFromDeg);
        document.getElementById('slider-wind-dir').value = state.windFromDeg;
        document.getElementById('val-wind-dir').textContent = `${state.windFromDeg}° ${name}`;
        document.getElementById('top-wind-dir-label').textContent = name;
        computePrecipitation();
        render2DContours();
      }

      document.getElementById('slider-wind-dir').addEventListener('input', (e) => {
        setWindDirection(parseFloat(e.target.value));
      });
      document.getElementById('btn-top-wind-dir').addEventListener('click', () => {
        const nextDeg = (Math.round(state.windFromDeg / 45) * 45 + 45) % 360;
        setWindDirection(nextDeg);
      });
      document.getElementById('slider-wind-str').addEventListener('input', (e) => {
        state.windStrength = parseFloat(e.target.value);
        document.getElementById('val-wind-str').textContent = `${state.windStrength.toFixed(1)}x`;
        computePrecipitation();
        render2DContours();
      });
      document.getElementById('slider-precip-int').addEventListener('input', (e) => {
        state.precipInterval = parseFloat(e.target.value);
        terrainUniforms.uPrecipInterval.value = state.precipInterval;
        document.getElementById('val-precip-int').textContent = `${state.precipInterval} mm`;
        render2DContours();
      });

      const tabElev = document.getElementById('tab-map-elev');
      const tabPrecip = document.getElementById('tab-map-precip');
      const tabBiome = document.getElementById('tab-map-biome');
      const legendEl = document.getElementById('contour-legend');

      function setMapTab(mode) {
        state.mapMode = mode;
        tabElev.classList.toggle('active', mode === 'elev');
        tabPrecip.classList.toggle('active', mode === 'precip');
        tabBiome.classList.toggle('active', mode === 'biome');
        if (mode === 'elev') {
          legendEl.innerHTML = '<span>细线: 1x 等高距</span><span class="font-bold text-slate-900">粗线: 5x 主等高线</span>';
          document.getElementById('contour-hover-elev').textContent = '-- m';
        } else if (mode === 'precip') {
          legendEl.innerHTML = '<span>黄: 干燥雨影</span><span class="font-bold text-sky-700">蓝: 迎风多雨</span>';
          document.getElementById('contour-hover-elev').textContent = '-- mm';
        } else {
          legendEl.innerHTML = '<span>黄: 荒漠/草原</span><span class="font-bold text-emerald-700">深绿: 森林 · 白: 冰川</span>';
          document.getElementById('contour-hover-elev').textContent = '--';
        }
        render2DContours();
      }
      tabElev.addEventListener('click', () => setMapTab('elev'));
      tabPrecip.addEventListener('click', () => setMapTab('precip'));
      tabBiome.addEventListener('click', () => setMapTab('biome'));

      document.getElementById('slider-temp').addEventListener('input', (e) => {
        state.globalTemp = parseFloat(e.target.value);
        terrainUniforms.uGlobalTemp.value = state.globalTemp;
        document.getElementById('val-temp').textContent = `${state.globalTemp}°C`;
        // 气温自动联动雪线高度 (冰期雪线下降，暖期雪线上升)
        const autoSnow = Math.max(10, Math.min(105, Math.round(state.seaLevel + (state.globalTemp + 10) * 2.4)));
        state.snowLine = autoSnow;
        terrainUniforms.uSnowLine.value = autoSnow;
        document.getElementById('slider-snow').value = autoSnow;
        document.getElementById('val-snow').textContent = `${autoSnow} m`;
        computeHydrology();
        updateDynWaterMesh();
        updateTreeInstances();
        render2DContours();
      });

      document.getElementById('chk-auto-eco').addEventListener('change', (e) => {
        state.autoEcosystem = e.target.checked;
      });

      function setTimeScale(val) {
        state.timeScale = Math.max(0, Math.min(5, val));
        document.getElementById('slider-timescale').value = state.timeScale;
        const label = state.timeScale === 0 ? '⏸️ 暂停' : `${state.timeScale}x`;
        document.getElementById('val-timescale').textContent = label;
        document.getElementById('top-timescale-label').textContent = state.timeScale === 0 ? '暂停' : `${state.timeScale}x`;
      }

      document.getElementById('slider-timescale').addEventListener('input', (e) => {
        setTimeScale(parseFloat(e.target.value));
      });
      document.getElementById('btn-top-timescale').addEventListener('click', () => {
        const presets = [1, 2, 4, 0.5, 0];
        const idx = presets.indexOf(state.timeScale);
        setTimeScale(presets[(idx + 1) % presets.length]);
      });

      // ==========================================
      // 11. v0.3 推演与导演工作室 (图钉 / 动态路线 / 剖面图 / 关键帧运镜 / 纯净录屏)
      // ==========================================
      const pinsGroup = new THREE.Group();
      scene.add(pinsGroup);
      const pinsList = [];
      const pinLabelsLayer = document.getElementById('pin-labels-layer');

      function addMapPin(wx, wz) {
        const elev = sampleElevationAtWorld(wx, wz);
        const y = Math.max(elev, state.seaLevel) * HEIGHT_SCALE;
        const nameInput = document.getElementById('input-pin-name');
        const labelText = (nameInput.value || '').trim() || `地标 ${pinsList.length + 1}`;

        const pinObj = new THREE.Group();
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6),
          new THREE.MeshBasicMaterial({ color: 0x0f172a })
        );
        pole.position.y = 1.1;
        const head = new THREE.Mesh(
          new THREE.SphereGeometry(0.42, 10, 10),
          new THREE.MeshBasicMaterial({ color: 0xef4444 })
        );
        head.position.y = 2.25;
        const headOutline = new THREE.Mesh(
          new THREE.SphereGeometry(0.49, 10, 10),
          new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.BackSide })
        );
        headOutline.position.y = 2.25;
        pinObj.add(pole, head, headOutline);
        pinObj.position.set(wx, y, wz);
        pinsGroup.add(pinObj);

        const tagEl = document.createElement('div');
        tagEl.className = 'absolute px-2 py-0.5 rounded-md bg-white/95 border-2 border-slate-900 shadow text-[11px] font-bold text-slate-900 whitespace-nowrap -translate-x-1/2 -translate-y-full';
        tagEl.textContent = `📍 ${labelText} (${Math.round(elev)}m)`;
        pinLabelsLayer.appendChild(tagEl);

        pinsList.push({ wx, wz, obj: pinObj, tagEl, labelText });
      }

      const _pinVec = new THREE.Vector3();
      function updatePinLabels() {
        if (pinsList.length === 0) return;
        const w = window.innerWidth;
        const h = window.innerHeight;
        const v = _pinVec;
        for (const p of pinsList) {
          const elev = sampleElevationAtWorld(p.wx, p.wz);
          p.obj.position.y = Math.max(elev, state.seaLevel) * HEIGHT_SCALE;
          v.set(p.wx, p.obj.position.y + 2.9, p.wz);
          v.project(camera);
          if (v.z > 1) {
            if (p._vis !== false) { p.tagEl.style.display = 'none'; p._vis = false; }
          } else {
            const sx = Math.round((v.x * 0.5 + 0.5) * w);
            const sy = Math.round((-v.y * 0.5 + 0.5) * h);
            if (p._vis !== true) { p.tagEl.style.display = 'block'; p._vis = true; }
            if (p._sx !== sx || p._sy !== sy) {
              p.tagEl.style.left = `${sx}px`;
              p.tagEl.style.top = `${sy}px`;
              p._sx = sx; p._sy = sy;
            }
          }
        }
      }

      document.getElementById('btn-clear-pins').addEventListener('click', () => {
        while (pinsGroup.children.length) pinsGroup.remove(pinsGroup.children[0]);
        pinLabelsLayer.innerHTML = '';
        pinsList.length = 0;
      });

      // --- 3D 动态路线箭头 ---
      const routeNodes = [];
      const routeGroup = new THREE.Group();
      scene.add(routeGroup);
      let routeCurve = null;
      const routeBeads = [];

      function rebuildRouteVisual() {
        while (routeGroup.children.length) routeGroup.remove(routeGroup.children[0]);
        routeBeads.length = 0;
        routeCurve = null;
        document.getElementById('route-count-label').textContent = `🚩 路线节点: ${routeNodes.length}`;
        if (routeNodes.length === 0) return;

        const pts3D = routeNodes.map((n) => {
          const y = Math.max(sampleElevationAtWorld(n.x, n.z), state.seaLevel) * HEIGHT_SCALE + 0.55;
          return new THREE.Vector3(n.x, y, n.z);
        });

        // 节点小圆球
        const nodeGeo = new THREE.SphereGeometry(0.28, 8, 8);
        const nodeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
        for (const pt of pts3D) {
          const m = new THREE.Mesh(nodeGeo, nodeMat);
          m.position.copy(pt);
          routeGroup.add(m);
        }

        if (pts3D.length >= 2) {
          routeCurve = new THREE.CatmullRomCurve3(pts3D);
          const tubeGeo = new THREE.TubeGeometry(routeCurve, Math.max(24, pts3D.length * 16), 0.16, 6, false);
          const tubeMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
          routeGroup.add(new THREE.Mesh(tubeGeo, tubeMat));

          const beadGeo = new THREE.ConeGeometry(0.32, 0.78, 6);
          beadGeo.rotateX(Math.PI / 2);
          const beadMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
          const beadCount = Math.min(12, Math.max(3, pts3D.length * 2));
          for (let i = 0; i < beadCount; i++) {
            const cone = new THREE.Mesh(beadGeo, beadMat);
            routeGroup.add(cone);
            routeBeads.push({ mesh: cone, offset: i / beadCount });
          }
        }
      }

      function addRouteNode(wx, wz) {
        playSfx('pin');
        routeNodes.push({ x: wx, z: wz });
        rebuildRouteVisual();
      }

      const _routeLook = new THREE.Vector3();
      function updateRouteAnimation(timeSec) {
        if (!routeCurve || routeBeads.length === 0) return;
        const speed = 0.18 * Math.max(0.4, state.timeScale);
        for (const b of routeBeads) {
          const t = (b.offset + timeSec * speed) % 1.0;
          const pos = routeCurve.getPointAt(t);
          const tan = routeCurve.getTangentAt(t);
          b.mesh.position.set(pos.x, pos.y + 0.25, pos.z);
          _routeLook.set(pos.x + tan.x, pos.y + tan.y, pos.z + tan.z);
          b.mesh.lookAt(_routeLook);
        }
      }

      document.getElementById('btn-clear-route').addEventListener('click', () => {
        routeNodes.length = 0;
        rebuildRouteVisual();
      });

      // --- 地形剖面图工具 ---
      const profilePts = [];
      const profileLineGroup = new THREE.Group();
      scene.add(profileLineGroup);
      const profilePopup = document.getElementById('profile-popup');
      const profileCanvas = document.getElementById('profile-canvas');
      const pCtx = profileCanvas.getContext('2d');

      function drawCrossSection() {
        while (profileLineGroup.children.length) profileLineGroup.remove(profileLineGroup.children[0]);
        if (profilePts.length === 0) return;

        const mkDot = (pt, col) => {
          const y = Math.max(sampleElevationAtWorld(pt.x, pt.z), state.seaLevel) * HEIGHT_SCALE + 0.45;
          const m = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), new THREE.MeshBasicMaterial({ color: col }));
          m.position.set(pt.x, y, pt.z);
          profileLineGroup.add(m);
        };
        mkDot(profilePts[0], 0xfacc15);
        if (profilePts.length < 2) {
          profilePopup.classList.remove('hidden');
          document.getElementById('profile-stats').textContent = '请再点击终点完成切线';
          return;
        }
        mkDot(profilePts[1], 0xef4444);

        const SAMPLES = 80;
        const p0 = profilePts[0], p1 = profilePts[1];
        const linePts = [];
        const elevs = [];
        let minH = Infinity, maxH = -Infinity;
        for (let i = 0; i <= SAMPLES; i++) {
          const t = i / SAMPLES;
          const wx = p0.x + (p1.x - p0.x) * t;
          const wz = p0.z + (p1.z - p0.z) * t;
          const h = sampleElevationAtWorld(wx, wz);
          elevs.push(h);
          if (h < minH) minH = h;
          if (h > maxH) maxH = h;
          linePts.push(new THREE.Vector3(wx, Math.max(h, state.seaLevel) * HEIGHT_SCALE + 0.35, wz));
        }
        const geo = new THREE.BufferGeometry().setFromPoints(linePts);
        profileLineGroup.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xfacc15 })));

        // 绘制 2D 剖面图
        profilePopup.classList.remove('hidden');
        const distKm = (Math.hypot(p1.x - p0.x, p1.z - p0.z) * 0.5).toFixed(1);
        document.getElementById('profile-stats').textContent = `距 ${distKm}km · ${Math.round(minH)}m~${Math.round(maxH)}m`;

        const W = 300, H = 128;
        profileCanvas.width = W;
        profileCanvas.height = H;
        pCtx.fillStyle = '#e0f2fe';
        pCtx.fillRect(0, 0, W, H);

        const yMin = Math.min(-35, minH - 8);
        const yMax = Math.max(state.snowLine + 10, maxH + 12);
        const toY = (val) => H - 14 - ((val - yMin) / (yMax - yMin)) * (H - 26);

        // 海平面水体填充
        const seaPy = toY(state.seaLevel);
        pCtx.fillStyle = 'rgba(56, 189, 248, 0.55)';
        pCtx.fillRect(0, seaPy, W, H - seaPy);

        // 地形岩石/土壤剖面填充
        pCtx.beginPath();
        pCtx.moveTo(0, H);
        for (let i = 0; i <= SAMPLES; i++) {
          pCtx.lineTo((i / SAMPLES) * W, toY(elevs[i]));
        }
        pCtx.lineTo(W, H);
        pCtx.closePath();
        const grad = pCtx.createLinearGradient(0, toY(maxH), 0, H);
        grad.addColorStop(0, '#4ade80');
        grad.addColorStop(0.35, '#854d0e');
        grad.addColorStop(1, '#334155');
        pCtx.fillStyle = grad;
        pCtx.fill();

        // 黑色描边轮廓线
        pCtx.beginPath();
        for (let i = 0; i <= SAMPLES; i++) {
          const x = (i / SAMPLES) * W, y = toY(elevs[i]);
          if (i === 0) pCtx.moveTo(x, y); else pCtx.lineTo(x, y);
        }
        pCtx.strokeStyle = '#0f172a';
        pCtx.lineWidth = 2.2;
        pCtx.stroke();

        // 雪线虚线参考
        const snowPy = toY(state.snowLine);
        if (snowPy > 4 && snowPy < H - 4) {
          pCtx.save();
          pCtx.setLineDash([4, 4]);
          pCtx.strokeStyle = '#64748b';
          pCtx.lineWidth = 1;
          pCtx.beginPath();
          pCtx.moveTo(0, snowPy);
          pCtx.lineTo(W, snowPy);
          pCtx.stroke();
          pCtx.fillStyle = '#334155';
          pCtx.font = 'bold 9px Inter, sans-serif';
          pCtx.fillText(`雪线 ${state.snowLine}m`, 4, snowPy - 3);
          pCtx.restore();
        }
      }

      function addProfilePoint(wx, wz) {
        if (profilePts.length >= 2) profilePts.length = 0;
        profilePts.push({ x: wx, z: wz });
        drawCrossSection();
      }

      document.getElementById('btn-close-profile').addEventListener('click', () => {
        profilePopup.classList.add('hidden');
        profilePts.length = 0;
        while (profileLineGroup.children.length) profileLineGroup.remove(profileLineGroup.children[0]);
      });

      // --- 导演室：关键帧运镜 + 9:16 竖屏框 + 纯净录屏 ---
      const keyframes = [];
      let playingKf = false;
      let kfTime = 0;
      const directorPanel = document.getElementById('director-panel');
      const btnToggleDirector = document.getElementById('btn-toggle-director');
      const btnPlayKf = document.getElementById('btn-play-kf');

      btnToggleDirector.addEventListener('click', () => {
        const hidden = directorPanel.classList.toggle('hidden');
        btnToggleDirector.classList.toggle('active', !hidden);
      });
      document.getElementById('btn-close-director').addEventListener('click', () => {
        directorPanel.classList.add('hidden');
        btnToggleDirector.classList.remove('active');
      });

      const subtitleBanner = document.getElementById('subtitle-banner');
      const inputKfSub = document.getElementById('input-kf-sub');

      function updateSubtitleDisplay(text) {
        if (text && text.trim()) {
          subtitleBanner.textContent = text.trim();
          subtitleBanner.classList.remove('hidden');
        } else {
          subtitleBanner.classList.add('hidden');
        }
      }

      document.getElementById('btn-add-kf').addEventListener('click', () => {
        const sub = (inputKfSub.value || '').trim();
        keyframes.push({ theta: camCtrl.theta, phi: camCtrl.phi, radius: camCtrl.radius, subtitle: sub });
        inputKfSub.value = '';
        document.getElementById('keyframe-count').textContent = `${keyframes.length} 帧`;
      });
      document.getElementById('btn-clear-kf').addEventListener('click', () => {
        keyframes.length = 0;
        playingKf = false;
        btnPlayKf.textContent = '▶ 播运镜';
        document.getElementById('keyframe-count').textContent = '0 帧';
        updateSubtitleDisplay('');
      });
      btnPlayKf.addEventListener('click', () => {
        if (keyframes.length < 2) {
          const demoSubs = [
            '🌍 欢迎来到 GeoToon-3D 立体地理沙盘',
            '🌬️ 季风迎风坡抬升成雨，背风坡形成雨影区',
            '❄️ 高山冰川刨蚀谷地，融水汇成绿洲河流',
            '🎬 支持 9:16 竖屏与纯净无 UI 录屏出片'
          ];
          keyframes.length = 0;
          keyframes.push({ theta: camCtrl.theta, phi: 0.55, radius: 52, subtitle: demoSubs[0] });
          keyframes.push({ theta: camCtrl.theta + Math.PI * 0.65, phi: 0.42, radius: 42, subtitle: demoSubs[1] });
          keyframes.push({ theta: camCtrl.theta + Math.PI * 1.35, phi: 0.62, radius: 56, subtitle: demoSubs[2] });
          keyframes.push({ theta: camCtrl.theta + Math.PI * 2.0, phi: 0.55, radius: 52, subtitle: demoSubs[3] });
          document.getElementById('keyframe-count').textContent = `${keyframes.length} 帧`;
        }
        playingKf = !playingKf;
        kfTime = 0;
        btnPlayKf.textContent = playingKf ? '⏹ 停运镜' : '▶ 播运镜';
        if (!playingKf) updateSubtitleDisplay('');
      });

      function stepCameraKeyframes(dt) {
        if (!playingKf || keyframes.length < 2) return;
        const segDur = 2.8;
        const totalDur = (keyframes.length - 1) * segDur;
        kfTime = (kfTime + dt) % totalDur;
        const segIdx = Math.floor(kfTime / segDur);
        const localT = (kfTime - segIdx * segDur) / segDur;
        const smoothT = localT * localT * (3 - 2 * localT);
        const a = keyframes[segIdx];
        const b = keyframes[segIdx + 1];
        camCtrl.theta = a.theta + (b.theta - a.theta) * smoothT;
        camCtrl.phi = a.phi + (b.phi - a.phi) * smoothT;
        camCtrl.radius = a.radius + (b.radius - a.radius) * smoothT;
        camCtrl.update();
        updateSubtitleDisplay(localT < 0.85 ? a.subtitle : (b.subtitle || a.subtitle));
      }

      // --- 地质构造运动 (板块挤压褶皱 & 断层裂谷) ---
      document.getElementById('btn-tec-fold').addEventListener('click', () => {
        playSfx('tectonic');
        pushUndoSnapshot();
        const angle = Math.random() * Math.PI;
        const ca = Math.cos(angle), sa = Math.sin(angle);
        const n = new Noise2D(Math.floor(Math.random() * 9999));
        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            const nx = (c / (GRID_SIZE - 1)) * 2 - 1;
            const nz = (r / (GRID_SIZE - 1)) * 2 - 1;
            const dAxis = nx * ca + nz * sa + n.noise(nx * 2.5, nz * 2.5) * 0.22;
            const env = Math.exp(-Math.pow(dAxis * 3.1, 2));
            const folds = (0.65 + 0.35 * Math.cos(dAxis * 22.0)) * env * 28.0;
            const idx = r * GRID_SIZE + c;
            state.heights[idx] = Math.min(115, state.heights[idx] + folds);
            state.rockHardness[idx] = Math.min(1.0, state.rockHardness[idx] + env * 0.3);
          }
        }
        syncTerrainToMesh();
      });

      document.getElementById('btn-tec-fault').addEventListener('click', () => {
        playSfx('tectonic');
        pushUndoSnapshot();
        const angle = Math.random() * Math.PI;
        const ca = Math.cos(angle), sa = Math.sin(angle);
        const n = new Noise2D(Math.floor(Math.random() * 9999));
        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            const nx = (c / (GRID_SIZE - 1)) * 2 - 1;
            const nz = (r / (GRID_SIZE - 1)) * 2 - 1;
            const dAxis = nx * ca + nz * sa + n.noise(nx * 3.0, nz * 3.0) * 0.18;
            const graben = Math.exp(-Math.pow(dAxis * 6.5, 2)) * 32.0;
            const horst = Math.exp(-Math.pow((Math.abs(dAxis) - 0.22) * 6.5, 2)) * 14.0;
            const idx = r * GRID_SIZE + c;
            state.heights[idx] = Math.max(-35, Math.min(115, state.heights[idx] + horst - graben));
          }
        }
        syncTerrainToMesh();
      });

      // --- 真实地形高度图 PNG/JPG 导入 ---
      document.getElementById('input-heightmap').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const img = new Image();
          img.onload = () => {
            pushUndoSnapshot();
            const off = document.createElement('canvas');
            off.width = GRID_SIZE;
            off.height = GRID_SIZE;
            const octx = off.getContext('2d');
            octx.drawImage(img, 0, 0, GRID_SIZE, GRID_SIZE);
            const pixels = octx.getImageData(0, 0, GRID_SIZE, GRID_SIZE).data;
            for (let i = 0; i < GRID_SIZE * GRID_SIZE; i++) {
              const lum = (pixels[i * 4] * 0.299 + pixels[i * 4 + 1] * 0.587 + pixels[i * 4 + 2] * 0.114) / 255;
              state.heights[i] = -22 + lum * 118;
              state.rockHardness[i] = 0.4 + lum * 0.5;
              state.lavaDepth[i] = 0;
              state.glacierIce[i] = 0;
            }
            syncTerrainToMesh();
            populateNaturalForest();
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
        e.target.value = '';
      });

      // --- 沙盘快照 JSON 导出与导入 ---
      document.getElementById('btn-export-json').addEventListener('click', () => {
        const payload = {
          version: '1.0.0',
          gridSize: GRID_SIZE,
          seed: state.seed,
          preset: state.preset,
          seaLevel: state.seaLevel,
          snowLine: state.snowLine,
          globalTemp: state.globalTemp,
          windFromDeg: state.windFromDeg,
          windStrength: state.windStrength,
          meltRate: state.meltRate,
          heights: Array.from(state.heights, (v) => Number(v.toFixed(2))),
          vegetation: Array.from(state.vegetation, (v) => Number(v.toFixed(2))),
          rockHardness: Array.from(state.rockHardness, (v) => Number(v.toFixed(2))),
          pins: pinsList.map((p) => ({ wx: p.wx, wz: p.wz, labelText: p.labelText })),
          routeNodes: routeNodes.slice(),
          keyframes: keyframes.slice()
        };
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `geotoon-sandbox-${state.seed}.json`;
        a.click();
      });

      document.getElementById('input-import-json').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          try {
            const data = JSON.parse(ev.target.result);
            if (!data || !Array.isArray(data.heights) || data.heights.length !== GRID_SIZE * GRID_SIZE) return;
            pushUndoSnapshot();
            state.seed = data.seed || state.seed;
            state.seaLevel = typeof data.seaLevel === 'number' ? data.seaLevel : state.seaLevel;
            state.snowLine = typeof data.snowLine === 'number' ? data.snowLine : state.snowLine;
            state.globalTemp = typeof data.globalTemp === 'number' ? data.globalTemp : state.globalTemp;
            state.heights.set(data.heights);
            if (Array.isArray(data.vegetation) && data.vegetation.length === state.vegetation.length) {
              state.vegetation.set(data.vegetation);
            }
            if (Array.isArray(data.rockHardness) && data.rockHardness.length === state.rockHardness.length) {
              state.rockHardness.set(data.rockHardness);
            }
            document.getElementById('slider-sea').value = state.seaLevel;
            document.getElementById('val-sea').textContent = `${state.seaLevel} m`;
            document.getElementById('slider-snow').value = state.snowLine;
            document.getElementById('val-snow').textContent = `${state.snowLine} m`;
            document.getElementById('slider-temp').value = state.globalTemp;
            document.getElementById('val-temp').textContent = `${state.globalTemp}°C`;
            terrainUniforms.uSnowLine.value = state.snowLine;
            terrainUniforms.uGlobalTemp.value = state.globalTemp;
            if (typeof data.windFromDeg === 'number') setWindDirection(data.windFromDeg);
            updateWaterVisual();
            syncTerrainToMesh();

            if (Array.isArray(data.pins)) {
              document.getElementById('btn-clear-pins').click();
              for (const p of data.pins) {
                document.getElementById('input-pin-name').value = p.labelText || '地标';
                addMapPin(p.wx, p.wz);
              }
            }
            if (Array.isArray(data.routeNodes)) {
              routeNodes.length = 0;
              data.routeNodes.forEach((n) => routeNodes.push(n));
              rebuildRouteVisual();
            }
            if (Array.isArray(data.keyframes)) {
              keyframes.length = 0;
              data.keyframes.forEach((k) => keyframes.push(k));
              document.getElementById('keyframe-count').textContent = `${keyframes.length} 帧`;
            }
          } catch (err) {
            console.warn('Invalid sandbox JSON', err);
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });

      const portraitOverlay = document.getElementById('portrait-frame-overlay');
      document.getElementById('btn-portrait-916').addEventListener('click', (e) => {
        const hidden = portraitOverlay.classList.toggle('hidden');
        e.currentTarget.classList.toggle('active', !hidden);
      });

      let cleanMode = false;
      const btnExitClean = document.getElementById('btn-exit-clean');
      const uiChromeIds = ['settings-panel', 'contour-panel', 'status-bar', 'studio-dock'];
      let savedVisibility = {};
      function setCleanMode(enable) {
        cleanMode = enable;
        const headerEl = document.querySelector('header');
        if (cleanMode) {
          savedVisibility = {};
          uiChromeIds.forEach((id) => {
            const el = document.getElementById(id);
            savedVisibility[id] = !el.classList.contains('hidden');
            el.classList.add('hidden');
          });
          headerEl.classList.add('hidden');
          btnExitClean.classList.remove('hidden');
        } else {
          headerEl.classList.remove('hidden');
          uiChromeIds.forEach((id) => {
            const el = document.getElementById(id);
            if (savedVisibility[id]) el.classList.remove('hidden');
          });
          btnExitClean.classList.add('hidden');
        }
      }
      document.getElementById('btn-clean-mode').addEventListener('click', () => setCleanMode(true));
      btnExitClean.addEventListener('click', () => setCleanMode(false));
      window.addEventListener('keydown', (e) => {
        if ((e.key === 'h' || e.key === 'H') && document.activeElement.tagName !== 'INPUT') {
          setCleanMode(!cleanMode);
        }
      });

      // ==========================================
      // 11B. 多语言国际化支持 (简体中文 / English / 日本語)
      // ==========================================
      var I18N = {
        zh: {
          code: 'zh-CN', label: '中文', title: 'GeoToon-3D 地理沙盘',
          tools: {
            'tool-orbit': ['👆', '旋转'], 'tool-raise': ['⛰️', '隆起'], 'tool-lower': ['🕳️', '下陷'],
            'tool-smooth': ['〰️', '平滑'], 'tool-flatten': ['📏', '夷平'], 'tool-volcano': ['🌋', '火山'],
            'tool-plant': ['🌲', '植树'], 'tool-clear-veg': ['🪓', '砍伐'], 'tool-rain': ['💧', '生成水'],
            'tool-lake': ['🏞️', '造湖'], 'btn-undo': ['↩️', '撤销'], 'btn-random': ['🎲', '随机'],
            'btn-top-wind': ['🌬️', '季风'], 'btn-top-clouds': ['☁️', '云层'], 'btn-top-rain-anim': ['☔', '降雨'],
            'btn-top-precip': ['🌧️', '降水量'], 'btn-top-rivers': ['🏞️', '河湖'], 'btn-top-erosion': ['🌊', '水土流失'],
            'btn-toggle-settings': ['⚙️', '参数'], 'btn-toggle-2d': ['🗺️', '总地图'],
            'tool-pin': ['📍', '图钉'], 'tool-route': ['🚩', '路线'], 'tool-profile': ['📐', '剖面'],
            'btn-toggle-director': ['🎬', '导演室']
          },
          presets: {
            archipelago: '🏝️ 群岛山脉', volcano: '🌋 孤峰火山', canyon: '🏜️ 峡谷盆地',
            hills: '🌿 丘陵平原', corridor: '🏔️ 河西走廊', rift: '⚡ 东非裂谷'
          },
          buttons: {
            'btn-tec-fold': '⛰️ 板块挤压', 'btn-tec-fault': '⚡ 断层张裂',
            'btn-export-json': '💾 导出', 'btn-auto-forest': '🌳 自然生林', 'btn-storm-erosion': '⛈️ 暴雨冲刷',
            'btn-drain-water': '🧹 排积水', 'btn-reset-cam': '🎯 复位', 'btn-flat-terrain': '⬜ 平地',
            'btn-toggle-2d-contours': '等值线', 'tab-map-elev': '⛰️ 等高线', 'tab-map-precip': '🌧️ 降水',
            'tab-map-biome': '🌿 生态', 'btn-clear-pins': '清钉', 'btn-clear-route': '清空路线',
            'btn-add-kf': '+ 记机位', 'btn-play-kf': '▶ 播运镜', 'btn-stop-kf': '⏹ 停运镜',
            'btn-clear-kf': '清空帧', 'btn-portrait-916': '📱 9:16 竖屏框', 'btn-clean-mode': '👁️ 纯净录屏',
            'btn-exit-clean': '👁️ 退出纯净录屏 (H)'
          },
          compass: ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'],
          biomes: {
            '海洋': '海洋', '冰川雪原': '冰川雪原', '寒带冻原': '寒带冻原', '高山裸岩': '高山裸岩',
            '热带荒漠': '热带荒漠', '温带戈壁': '温带戈壁', '稀树草原': '稀树草原', '温带草原': '温带草原',
            '热带雨林': '热带雨林', '寒温针叶林': '寒温针叶林', '温带阔叶林': '温带阔叶林'
          },
          labels: {
            presetTitle: '地貌预设', heightmapBtn: '📥 高度图', importBtn: '📂 导入',
            brushRadius: '笔刷半径', brushStrength: '笔刷强度',
            chk3dContours: '3D 表面等高线', chkWater: '海平面',
            contourInt: '等高距', seaLevel: '海平面高度', globalTemp: '🌡️ 全球气温',
            snowLine: '雪线高度', meltRate: '❄️ 冰雪融水速率',
            chkWind: '🌬️ 季风粒子', chk3dPrecip: '3D 降水分布', chkClouds: '☁️ 3D 云层', chkRain: '☔ 降水动画',
            windDir: '季风来向', windStr: '季风强度', precipInt: '等降水量距',
            timeScale: '⏱️ 模拟时间倍率', chkAutoEco: '🌱 生态自动演替', erosionRate: '水土流失速率',
            mapTitle: '🗺️ 总地图', profileTitle: '📐 地形剖面图', directorTitle: '🎬 科普导演与标注室',
            pinLabel: '📍 新图钉地名', kfTitle: '🎥 运镜与解说字幕',
            hintBar: '左键操作 · 右键旋转 · 滚轮缩放',
            elevPrefix: '海拔', cursorPrefix: '指针', covPrefix: '覆盖',
            routePrefix: '🚩 路线节点', kfUnit: '帧', paused: '暂停',
            pinPlaceholder: '主峰关隘', subPlaceholder: '输入当前机位解说词(可选)...',
            installPwa: '安装到主屏幕 (PWA 离线版)',
            legendElev: '<span>细线: 1x 等高距</span><span class="font-bold text-slate-900">粗线: 5x 主等高线</span>',
            legendPrecip: '<span>黄: 干燥雨影</span><span class="font-bold text-sky-700">蓝: 迎风多雨</span>',
            legendBiome: '<span>黄: 荒漠/草原</span><span class="font-bold text-emerald-700">深绿: 森林 · 白: 冰川</span>',
            menuBtn: '菜单',
            menuSubtitle: '3D 卡通地理与地球系统演化沙盘',
            menuPlay: '进入沙盘',
            menuResume: '继续沙盘',
            menuPresets: '选择起始地貌',
            menuQuality: '画质与性能模式',
            qualLow: '⚡ 流畅', qualMed: '⚖️ 均衡', qualHigh: '✨ 极致',
            menuRandom: '🎲 随机地形', menuImportJson: '📂 导入存档', menuImportDem: '📥 高度图',
            chkDayNight: '☀️ 昼夜交替',
            todDawn: '🌅 黎明', todNoon: '☀️ 正午', todDusk: '🌇 黄昏', todNight: '🌙 夜晚',
            soundOn: '音效', soundOff: '静音',
            menuSurprise: '灵感', menuStories: '创意开局剧本（一键切换地貌+气候+天色）',
            storyVolcano: '🌋 星夜火山', storyIce: '❄️ 冰川时代', storyCanyon: '🌇 落日峡谷',
            menuMood: '天色氛围',
            menuStyle: '画面风格（参考低模微缩图鉴）',
            styleClassic: '🎨 经典卡通', styleLowPoly: '💎 微缩低模', stylePastel: '🖌️ 绘本水彩',
            styleShortClassic: '卡通', styleShortLowPoly: '低模', styleShortPastel: '水彩'
          }
        },
        en: {
          code: 'en', label: 'EN', title: 'GeoToon-3D Geography Sandbox',
          tools: {
            'tool-orbit': ['👆', 'Orbit'], 'tool-raise': ['⛰️', 'Raise'], 'tool-lower': ['🕳️', 'Lower'],
            'tool-smooth': ['〰️', 'Smooth'], 'tool-flatten': ['📏', 'Flatten'], 'tool-volcano': ['🌋', 'Volcano'],
            'tool-plant': ['🌲', 'Plant'], 'tool-clear-veg': ['🪓', 'Clear'], 'tool-rain': ['💧', 'Water'],
            'tool-lake': ['🏞️', 'Lake'], 'btn-undo': ['↩️', 'Undo'], 'btn-random': ['🎲', 'Seed'],
            'btn-top-wind': ['🌬️', 'Wind'], 'btn-top-clouds': ['☁️', 'Clouds'], 'btn-top-rain-anim': ['☔', 'Rain'],
            'btn-top-precip': ['🌧️', 'Precip'], 'btn-top-rivers': ['🏞️', 'Rivers'], 'btn-top-erosion': ['🌊', 'Erosion'],
            'btn-toggle-settings': ['⚙️', 'Panel'], 'btn-toggle-2d': ['🗺️', 'Map'],
            'tool-pin': ['📍', 'Pin'], 'tool-route': ['🚩', 'Route'], 'tool-profile': ['📐', 'Profile'],
            'btn-toggle-director': ['🎬', 'Studio']
          },
          presets: {
            archipelago: '🏝️ Archipelago', volcano: '🌋 Volcano', canyon: '🏜️ Canyon',
            hills: '🌿 Hills', corridor: '🏔️ Hexi Corridor', rift: '⚡ Rift Valley'
          },
          buttons: {
            'btn-tec-fold': '⛰️ Plate Fold', 'btn-tec-fault': '⚡ Rift Fault',
            'btn-export-json': '💾 Save', 'btn-auto-forest': '🌳 Auto Forest', 'btn-storm-erosion': '⛈️ Storm',
            'btn-drain-water': '🧹 Drain', 'btn-reset-cam': '🎯 Reset', 'btn-flat-terrain': '⬜ Flat',
            'btn-toggle-2d-contours': 'Lines', 'tab-map-elev': '⛰️ Elev', 'tab-map-precip': '🌧️ Rain',
            'tab-map-biome': '🌿 Biome', 'btn-clear-pins': 'Clear', 'btn-clear-route': 'Clear Route',
            'btn-add-kf': '+ Keyframe', 'btn-play-kf': '▶ Play', 'btn-stop-kf': '⏹ Stop',
            'btn-clear-kf': 'Clear', 'btn-portrait-916': '📱 9:16 Frame', 'btn-clean-mode': '👁️ Clean View',
            'btn-exit-clean': '👁️ Exit Clean View (H)'
          },
          compass: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
          biomes: {
            '海洋': 'Ocean', '冰川雪原': 'Glacier', '寒带冻原': 'Tundra', '高山裸岩': 'Alpine Rock',
            '热带荒漠': 'Desert', '温带戈壁': 'Cold Steppe', '稀树草原': 'Savanna', '温带草原': 'Grassland',
            '热带雨林': 'Rainforest', '寒温针叶林': 'Taiga', '温带阔叶林': 'Forest'
          },
          labels: {
            presetTitle: 'Presets', heightmapBtn: '📥 DEM PNG', importBtn: '📂 Load',
            brushRadius: 'Brush Radius', brushStrength: 'Brush Strength',
            chk3dContours: '3D Contours', chkWater: 'Sea Level',
            contourInt: 'Contour Step', seaLevel: 'Sea Level', globalTemp: '🌡️ Global Temp',
            snowLine: 'Snow Line', meltRate: '❄️ Snowmelt Rate',
            chkWind: '🌬️ Wind Arrows', chk3dPrecip: '3D Precip Map', chkClouds: '☁️ 3D Clouds', chkRain: '☔ Rainfall',
            windDir: 'Monsoon From', windStr: 'Wind Speed', precipInt: 'Isohyet Step',
            timeScale: '⏱️ Time Scale', chkAutoEco: '🌱 Auto Ecosystem', erosionRate: 'Erosion Rate',
            mapTitle: '🗺️ Overview Map', profileTitle: '📐 Elevation Profile', directorTitle: '🎬 Director Studio',
            pinLabel: '📍 New Pin Label', kfTitle: '🎥 Keyframes & Subtitles',
            hintBar: 'Left: Sculpt · Right: Orbit · Wheel: Zoom',
            elevPrefix: 'Elev', cursorPrefix: 'Cursor', covPrefix: 'Cover',
            routePrefix: '🚩 Route Nodes', kfUnit: 'KF', paused: 'Paused',
            pinPlaceholder: 'Peak Pass', subPlaceholder: 'Optional narration subtitle...',
            installPwa: 'Install App (Offline PWA)',
            legendElev: '<span>Thin: 1x Step</span><span class="font-bold text-slate-900">Bold: 5x Index</span>',
            legendPrecip: '<span>Yellow: Rain Shadow</span><span class="font-bold text-sky-700">Blue: Heavy Rain</span>',
            legendBiome: '<span>Yellow: Arid</span><span class="font-bold text-emerald-700">Green: Forest · White: Ice</span>',
            menuBtn: 'Menu',
            menuSubtitle: 'Procedural 3D Cel-Shaded Geography Sandbox',
            menuPlay: 'Enter Sandbox',
            menuResume: 'Resume Sandbox',
            menuPresets: 'Choose Starting Terrain',
            menuQuality: 'Quality Mode',
            qualLow: '⚡ Fast', qualMed: '⚖️ Balanced', qualHigh: '✨ Ultra',
            menuRandom: '🎲 Random', menuImportJson: '📂 Load Save', menuImportDem: '📥 DEM Map',
            chkDayNight: '☀️ Day-Night',
            todDawn: '🌅 Dawn', todNoon: '☀️ Noon', todDusk: '🌇 Dusk', todNight: '🌙 Night',
            soundOn: 'Sound', soundOff: 'Muted',
            menuSurprise: 'Surprise', menuStories: 'Starter Scenarios (Terrain + Climate + Sky)',
            storyVolcano: '🌋 Night Volcano', storyIce: '❄️ Ice Age', storyCanyon: '🌇 Sunset Canyon',
            menuMood: 'Sky Mood',
            menuStyle: 'Art Style (Low-Poly Diorama & More)',
            styleClassic: '🎨 Classic Toon', styleLowPoly: '💎 Low-Poly', stylePastel: '🖌️ Pastel',
            styleShortClassic: 'Toon', styleShortLowPoly: 'Low-Poly', styleShortPastel: 'Pastel'
          }
        },
        ja: {
          code: 'ja', label: '日本語', title: 'GeoToon-3D 地理サンドボックス',
          tools: {
            'tool-orbit': ['👆', '回転'], 'tool-raise': ['⛰️', '隆起'], 'tool-lower': ['🕳️', '沈降'],
            'tool-smooth': ['〰️', '平滑'], 'tool-flatten': ['📏', '平坦'], 'tool-volcano': ['🌋', '火山'],
            'tool-plant': ['🌲', '植林'], 'tool-clear-veg': ['🪓', '伐採'], 'tool-rain': ['💧', '水源'],
            'tool-lake': ['🏞️', '造湖'], 'btn-undo': ['↩️', '戻す'], 'btn-random': ['🎲', '生成'],
            'btn-top-wind': ['🌬️', '季節風'], 'btn-top-clouds': ['☁️', '雲'], 'btn-top-rain-anim': ['☔', '降水'],
            'btn-top-precip': ['🌧️', '雨量'], 'btn-top-rivers': ['🏞️', '河川'], 'btn-top-erosion': ['🌊', '浸食'],
            'btn-toggle-settings': ['⚙️', '設定'], 'btn-toggle-2d': ['🗺️', '全体図'],
            'tool-pin': ['📍', 'ピン'], 'tool-route': ['🚩', '経路'], 'tool-profile': ['📐', '断面'],
            'btn-toggle-director': ['🎬', '撮影']
          },
          presets: {
            archipelago: '🏝️ 群島山脈', volcano: '🌋 火山島', canyon: '🏜️ 渓谷盆地',
            hills: '🌿 丘陵平原', corridor: '🏔️ 河西回廊', rift: '⚡ 大地溝帯'
          },
          buttons: {
            'btn-tec-fold': '⛰️ 造山運動', 'btn-tec-fault': '⚡ 断層裂谷',
            'btn-export-json': '💾 保存', 'btn-auto-forest': '🌳 自然林', 'btn-storm-erosion': '⛈️ 豪雨浸食',
            'btn-drain-water': '🧹 排水', 'btn-reset-cam': '🎯 視点', 'btn-flat-terrain': '⬜ 平地',
            'btn-toggle-2d-contours': '等値線', 'tab-map-elev': '⛰️ 等高線', 'tab-map-precip': '🌧️ 雨量',
            'tab-map-biome': '🌿 植生', 'btn-clear-pins': '消去', 'btn-clear-route': '経路消去',
            'btn-add-kf': '+ 視点登録', 'btn-play-kf': '▶ 再生', 'btn-stop-kf': '⏹ 停止',
            'btn-clear-kf': '消去', 'btn-portrait-916': '📱 9:16 縦枠', 'btn-clean-mode': '👁️ 録画モード',
            'btn-exit-clean': '👁️ UI を戻す (H)'
          },
          compass: ['北風', '北東風', '東風', '南東風', '南風', '南西風', '西風', '北西風'],
          biomes: {
            '海洋': '海洋', '冰川雪原': '氷河雪原', '寒带冻原': 'ツンドラ', '高山裸岩': '高山岩場',
            '热带荒漠': '砂漠', '温带戈壁': 'ステップ', '稀树草原': 'サバナ', '温带草原': '草原',
            '热带雨林': '熱帯雨林', '寒温针叶林': '針葉樹林', '温带阔叶林': '広葉樹林'
          },
          labels: {
            presetTitle: '地形プリセット', heightmapBtn: '📥 高度図', importBtn: '📂 読込',
            brushRadius: 'ブラシ半径', brushStrength: 'ブラシ強度',
            chk3dContours: '3D 等高線', chkWater: '海面',
            contourInt: '等高線間隔', seaLevel: '海面高度', globalTemp: '🌡️ 地球気温',
            snowLine: '雪線高度', meltRate: '❄️ 融雪速度',
            chkWind: '🌬️ 季節風矢印', chk3dPrecip: '3D 降水量', chkClouds: '☁️ 3D 雲', chkRain: '☔ 降水演出',
            windDir: '風向き', windStr: '風力', precipInt: '等雨量間隔',
            timeScale: '⏱️ 時間倍率', chkAutoEco: '🌱 植生自動遷移', erosionRate: '浸食速度',
            mapTitle: '🗺️ 全体地図', profileTitle: '📐 地形断面図', directorTitle: '🎬 撮影スタジオ',
            pinLabel: '📍 ピン地名', kfTitle: '🎥 カメラ軌道と字幕',
            hintBar: '左: 編集 · 右: 回転 · ホイール: 拡大縮小',
            elevPrefix: '標高', cursorPrefix: 'カーソル', covPrefix: '森林率',
            routePrefix: '🚩 経路点', kfUnit: '枠', paused: '一時停止',
            pinPlaceholder: '主峰・関所', subPlaceholder: '字幕テキスト (任意)...',
            installPwa: 'ホーム画面に追加 (PWA)',
            legendElev: '<span>細線: 1x 間隔</span><span class="font-bold text-slate-900">太線: 5x 計曲線</span>',
            legendPrecip: '<span>黄: 雨陰乾燥</span><span class="font-bold text-sky-700">青: 多雨帯</span>',
            legendBiome: '<span>黄: 乾燥帯</span><span class="font-bold text-emerald-700">緑: 森林 · 白: 氷河</span>',
            menuBtn: 'メニュー',
            menuSubtitle: '3D トゥーン地理・地球システムサンドボックス',
            menuPlay: 'サンドボックスへ',
            menuResume: '続きから再開',
            menuPresets: '開始地形を選択',
            menuQuality: '画質・パフォーマンス設定',
            qualLow: '⚡ 軽量', qualMed: '⚖️ 標準', qualHigh: '✨ 高画質',
            menuRandom: '🎲 ランダム', menuImportJson: '📂 読込', menuImportDem: '📥 高度図',
            chkDayNight: '☀️ 昼夜変化',
            todDawn: '🌅 朝', todNoon: '☀️ 昼', todDusk: '🌇 夕方', todNight: '🌙 夜',
            soundOn: '効果音', soundOff: '消音',
            menuSurprise: 'おまかせ', menuStories: 'おすすめシナリオ（地形＋気候＋空）',
            storyVolcano: '🌋 星夜火山', storyIce: '❄️ 氷河期', storyCanyon: '🌇 夕暮れ渓谷',
            menuMood: '空の雰囲気',
            menuStyle: '画風スタイル（ジオラマ風など）',
            styleClassic: '🎨 定番トゥーン', styleLowPoly: '💎 ローポリ模型', stylePastel: '🖌️ 絵本水彩',
            styleShortClassic: '定番', styleShortLowPoly: 'ローポリ', styleShortPastel: '水彩'
          }
        }
      };

      var currentLang = 'zh';
      try {
        const saved = localStorage.getItem('geotoon_lang');
        if (saved && I18N[saved]) {
          currentLang = saved;
        } else {
          const navL = (navigator.language || '').toLowerCase();
          if (navL.startsWith('ja')) currentLang = 'ja';
          else if (!navL.startsWith('zh')) currentLang = 'en';
        }
      } catch (e) {}

      function applyLanguage(lang) {
        if (!I18N[lang]) return;
        currentLang = lang;
        try { localStorage.setItem('geotoon_lang', lang); } catch (e) {}
        const t = I18N[lang];
        document.documentElement.lang = t.code;
        document.title = t.title;
        const langLbl = document.getElementById('lang-label');
        if (langLbl) langLbl.textContent = t.label;

        // Top toolbar & studio dock icon+text buttons
        Object.entries(t.tools).forEach(([id, [ico, txt]]) => {
          const el = document.getElementById(id);
          if (!el) return;
          const spans = el.querySelectorAll('span');
          if (spans.length >= 2) {
            spans[0].textContent = ico;
            spans[1].textContent = txt;
          } else {
            el.textContent = `${ico} ${txt}`;
          }
        });

        // Preset buttons
        document.querySelectorAll('.preset-btn').forEach((btn) => {
          const key = btn.dataset.preset;
          if (t.presets[key]) btn.textContent = t.presets[key];
        });

        // Simple text buttons
        Object.entries(t.buttons).forEach(([id, txt]) => {
          const el = document.getElementById(id);
          if (!el) return;
          if (id === 'btn-play-kf') {
            el.textContent = playingKf ? t.buttons['btn-stop-kf'] : txt;
          } else {
            el.textContent = txt;
          }
        });

        // Helper for setting label text nodes cleanly while preserving <input>
        const setLabelFor = (inputId, text) => {
          const lbl = document.querySelector(`label[for="${inputId}"]`);
          if (!lbl) return;
          const inp = lbl.querySelector('input');
          if (inp) {
            lbl.textContent = '';
            lbl.appendChild(inp);
            lbl.appendChild(document.createTextNode(' ' + text));
          } else {
            lbl.textContent = text;
          }
        };
        setLabelFor('chk-3d-contours', t.labels.chk3dContours);
        setLabelFor('chk-water', t.labels.chkWater);
        setLabelFor('chk-wind-anim', t.labels.chkWind);
        setLabelFor('chk-3d-precip', t.labels.chk3dPrecip);
        setLabelFor('chk-clouds', t.labels.chkClouds);
        setLabelFor('chk-rain-anim', t.labels.chkRain);
        setLabelFor('chk-auto-eco', t.labels.chkAutoEco);
        setLabelFor('input-pin-name', t.labels.pinLabel);

        // Slider row titles (sibling before value span)
        const setBeforeVal = (valId, text) => {
          const v = document.getElementById(valId);
          if (v && v.previousElementSibling) v.previousElementSibling.textContent = text;
        };
        setBeforeVal('seed-label', t.labels.presetTitle);
        setBeforeVal('val-radius', t.labels.brushRadius);
        setBeforeVal('val-strength', t.labels.brushStrength);
        setBeforeVal('val-interval', t.labels.contourInt);
        setBeforeVal('val-sea', t.labels.seaLevel);
        setBeforeVal('val-temp', t.labels.globalTemp);
        setBeforeVal('val-snow', t.labels.snowLine);
        setBeforeVal('val-melt', t.labels.meltRate);
        setBeforeVal('val-wind-dir', t.labels.windDir);
        setBeforeVal('val-wind-str', t.labels.windStr);
        setBeforeVal('val-precip-int', t.labels.precipInt);
        setBeforeVal('val-timescale', t.labels.timeScale);
        setBeforeVal('val-erosion-rate', t.labels.erosionRate);
        setBeforeVal('keyframe-count', t.labels.kfTitle);

        // File input labels
        const hmInput = document.getElementById('input-heightmap');
        if (hmInput && hmInput.parentElement) {
          hmInput.parentElement.childNodes[0].nodeValue = t.labels.heightmapBtn + ' ';
        }
        const impInput = document.getElementById('input-import-json');
        if (impInput && impInput.parentElement) {
          impInput.parentElement.childNodes[0].nodeValue = t.labels.importBtn + ' ';
        }

        // Panel headers & placeholders
        const mapTitleEl = document.querySelector('#contour-panel span.truncate');
        if (mapTitleEl) mapTitleEl.textContent = t.labels.mapTitle;
        const profTitleEl = document.querySelector('#profile-popup span.text-xs.font-bold');
        if (profTitleEl) profTitleEl.textContent = t.labels.profileTitle;
        const dirTitleEl = document.querySelector('#director-panel span.text-xs.font-bold');
        if (dirTitleEl) dirTitleEl.textContent = t.labels.directorTitle;
        const pinInp = document.getElementById('input-pin-name');
        if (pinInp && (pinInp.value === '主峰关隘' || pinInp.value === 'Peak Pass' || pinInp.value === '主峰・関所')) {
          pinInp.value = t.labels.pinPlaceholder;
        }
        const subInp = document.getElementById('input-kf-sub');
        if (subInp) subInp.placeholder = t.labels.subPlaceholder;

        const hintSpan = document.querySelector('#status-bar span.text-slate-500');
        if (hintSpan) hintSpan.textContent = t.labels.hintBar;

        const pwaBtn = document.querySelector('[data-pwa-install]');
        if (pwaBtn) {
          const sp = pwaBtn.querySelectorAll('span');
          if (sp.length >= 2) sp[1].textContent = t.labels.installPwa;
        }

        // Refresh dynamic values in current language
        const compName = t.compass[Math.round(state.windFromDeg / 45) % 8];
        document.getElementById('val-wind-dir').textContent = `${state.windFromDeg}° ${compName}`;
        document.getElementById('top-wind-dir-label').textContent = compName;
        document.getElementById('stat-range').textContent = `${t.labels.elevPrefix}: ${Math.round(state.minElev)}m ~ ${Math.round(state.maxElev)}m`;
        document.getElementById('stat-cursor').textContent = `${t.labels.cursorPrefix}: --`;
        document.getElementById('route-count-label').textContent = `${t.labels.routePrefix}: ${routeNodes.length}`;
        document.getElementById('keyframe-count').textContent = `${keyframes.length} ${t.labels.kfUnit}`;
        document.getElementById('top-timescale-label').textContent = state.timeScale === 0 ? t.labels.paused : `${state.timeScale}x`;

        const legEl = document.getElementById('contour-legend');
        if (legEl) {
          legEl.innerHTML = state.mapMode === 'elev' ? t.labels.legendElev : (state.mapMode === 'precip' ? t.labels.legendPrecip : t.labels.legendBiome);
        }
        // Main Menu translations
        const menuLangLbl = document.getElementById('menu-lang-label');
        if (menuLangLbl) menuLangLbl.textContent = t.label;
        const menuBtnEl = document.getElementById('btn-main-menu');
        if (menuBtnEl) {
          const sp = menuBtnEl.querySelectorAll('span');
          if (sp.length >= 2) sp[1].textContent = t.labels.menuBtn;
        }
        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        setTxt('menu-subtitle', t.labels.menuSubtitle);
        setTxt('menu-play-label', hasEnteredWorld ? t.labels.menuResume : t.labels.menuPlay);
        setTxt('menu-presets-label', t.labels.menuPresets);
        setTxt('menu-quality-label', t.labels.menuQuality);
        setTxt('btn-menu-random', t.labels.menuRandom);
        setTxt('btn-menu-import-json', t.labels.menuImportJson);
        setTxt('btn-menu-import-dem', t.labels.menuImportDem);
        document.querySelectorAll('.menu-preset-btn').forEach((btn) => {
          const key = btn.dataset.preset;
          if (t.presets[key]) btn.textContent = t.presets[key];
        });
        document.querySelectorAll('.quality-btn').forEach((btn) => {
          const q = btn.dataset.quality;
          if (q === 'low') btn.textContent = t.labels.qualLow;
          else if (q === 'medium') btn.textContent = t.labels.qualMed;
          else if (q === 'high') btn.textContent = t.labels.qualHigh;
        });
        const dnLbl = document.querySelector('label[for="chk-daynight"] span');
        if (dnLbl) dnLbl.textContent = t.labels.chkDayNight;
        document.querySelectorAll('.tod-preset-btn').forEach((btn) => {
          const tod = Number(btn.dataset.tod);
          if (tod < 9) btn.textContent = t.labels.todDawn;
          else if (tod < 15) btn.textContent = t.labels.todNoon;
          else if (tod < 20) btn.textContent = t.labels.todDusk;
          else btn.textContent = t.labels.todNight;
        });
        setTxt('menu-surprise-label', t.labels.menuSurprise);
        setTxt('menu-stories-label', t.labels.menuStories);
        setTxt('menu-mood-label', t.labels.menuMood);
        document.querySelectorAll('.menu-story-btn').forEach((btn) => {
          const st = btn.dataset.story;
          if (st === 'night-volcano') btn.textContent = t.labels.storyVolcano;
          else if (st === 'ice-age') btn.textContent = t.labels.storyIce;
          else if (st === 'golden-canyon') btn.textContent = t.labels.storyCanyon;
        });
        setTxt('menu-style-label', t.labels.menuStyle);
        document.querySelectorAll('.art-style-btn').forEach((btn) => {
          const st = btn.dataset.style;
          if (st === 'classic') btn.textContent = t.labels.styleClassic;
          else if (st === 'lowpoly') btn.textContent = t.labels.styleLowPoly;
          else if (st === 'pastel') btn.textContent = t.labels.stylePastel;
        });
        if (typeof syncArtStyleUI === 'function') syncArtStyleUI();
        if (typeof syncSoundUI === 'function') syncSoundUI();

        updateTreeInstances();
      }

      // ==========================================
      // 11C. 画质与性能模式 + 主菜单控制
      // ==========================================
      const QUALITY_PRESETS = {
        low:    { maxDpr: 1.0,  maxSubSteps: 2, map2dInterval: 0.45, windRatio: 0.45, cloudRatio: 0.50, rainRatio: 0.35 },
        medium: { maxDpr: 1.35, maxSubSteps: 4, map2dInterval: 0.28, windRatio: 0.75, cloudRatio: 0.78, rainRatio: 0.65 },
        high:   { maxDpr: 1.75, maxSubSteps: 6, map2dInterval: 0.22, windRatio: 1.00, cloudRatio: 1.00, rainRatio: 1.00 }
      };
      let currentQuality = window.innerWidth < 768 ? 'medium' : 'high';
      try {
        const savedQ = localStorage.getItem('geotoon_quality');
        if (savedQ && QUALITY_PRESETS[savedQ]) currentQuality = savedQ;
      } catch (e) {}

      function applyQuality(mode) {
        if (!QUALITY_PRESETS[mode]) return;
        currentQuality = mode;
        try { localStorage.setItem('geotoon_quality', mode); } catch (e) {}
        const cfg = QUALITY_PRESETS[mode];
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.maxDpr));
        renderer.setSize(window.innerWidth, window.innerHeight);
        activeWindCount = Math.max(16, Math.round(WIND_COUNT * cfg.windRatio));
        activeCloudCount = Math.max(8, Math.round(CLOUD_COUNT * cfg.cloudRatio));
        activeRainCount = Math.max(80, Math.round(RAIN_COUNT * cfg.rainRatio));
        windInstanced.count = activeWindCount;
        cloudInstanced.count = activeCloudCount;
        cloudOutlines.count = activeCloudCount;
        rainGeo.setDrawRange(0, activeRainCount * 2);
        document.querySelectorAll('.quality-btn').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.quality === mode);
        });
      }

      let mainMenuOpen = true;
      let hasEnteredWorld = false;
      let _rafId = null;
      const mainMenuOverlay = document.getElementById('main-menu-overlay');
      const viewportEl = document.getElementById('viewport-container');
      const pinLayerEl = document.getElementById('pin-labels-layer');
      const menuChromeIds = ['settings-panel', 'contour-panel', 'status-bar', 'studio-dock'];
      let savedMenuVisibility = { 'settings-panel': true, 'contour-panel': true, 'status-bar': true, 'studio-dock': true };

      function startSimLoop() {
        if (_rafId === null && !mainMenuOpen) {
          lastTime = performance.now();
          _rafId = requestAnimationFrame(animate);
        }
      }

      function stopSimLoop() {
        if (_rafId !== null) {
          cancelAnimationFrame(_rafId);
          _rafId = null;
        }
      }

      function setMainMenu(open) {
        mainMenuOpen = open;
        const headerEl = document.querySelector('header');
        if (open) {
          stopSimLoop();
          if (cleanMode) setCleanMode(false);
          if (hasEnteredWorld) {
            savedMenuVisibility = {};
            menuChromeIds.forEach((id) => {
              const el = document.getElementById(id);
              if (el) savedMenuVisibility[id] = !el.classList.contains('hidden');
            });
          }
          menuChromeIds.forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.classList.add('hidden');
          });
          if (headerEl) headerEl.classList.add('hidden');
          if (viewportEl) viewportEl.classList.add('hidden');
          if (pinLayerEl) pinLayerEl.classList.add('hidden');
          mainMenuOverlay.classList.remove('hidden');
          const t = I18N[currentLang];
          const playLbl = document.getElementById('menu-play-label');
          if (playLbl && t) playLbl.textContent = hasEnteredWorld ? t.labels.menuResume : t.labels.menuPlay;
          updateAmbientAudio();
        } else {
          hasEnteredWorld = true;
          mainMenuOverlay.classList.add('hidden');
          if (viewportEl) viewportEl.classList.remove('hidden');
          if (pinLayerEl) pinLayerEl.classList.remove('hidden');
          if (headerEl) headerEl.classList.remove('hidden');
          if (savedMenuVisibility) {
            menuChromeIds.forEach((id) => {
              const el = document.getElementById(id);
              if (el && savedMenuVisibility[id]) el.classList.remove('hidden');
            });
          }
          camera.aspect = window.innerWidth / window.innerHeight;
          camera.updateProjectionMatrix();
          renderer.setSize(window.innerWidth, window.innerHeight);
          if (contour2DDirty) render2DContours();
          updatePinLabels();
          renderer.render(scene, camera);
          updateAmbientAudio();
          startSimLoop();
        }
      }

      const cycleLang = () => {
        const order = ['zh', 'en', 'ja'];
        const next = order[(order.indexOf(currentLang) + 1) % order.length];
        applyLanguage(next);
      };
      document.getElementById('btn-lang').addEventListener('click', cycleLang);
      document.getElementById('btn-menu-lang').addEventListener('click', cycleLang);
      document.getElementById('btn-main-menu').addEventListener('click', () => setMainMenu(true));
      document.getElementById('btn-menu-play').addEventListener('click', () => { unlockAudio(); playSfx('ui'); setMainMenu(false); });

      document.querySelectorAll('.menu-preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = btn.dataset.preset;
          document.querySelectorAll('.menu-preset-btn').forEach((b) => b.classList.toggle('active', b === btn));
          playSfx('ui');
          const panelBtn = document.querySelector(`.preset-btn[data-preset="${preset}"]`);
          if (panelBtn) panelBtn.click();
          updateMenuTelemetry();
        });
      });

      document.querySelectorAll('.quality-btn').forEach((btn) => {
        btn.addEventListener('click', () => applyQuality(btn.dataset.quality));
      });

      function updateMenuTelemetry() {
        const coordEl = document.getElementById('menu-telemetry-coord');
        const elevEl = document.getElementById('menu-telemetry-elev');
        if (coordEl) {
          const lat = ((state.seed * 37) % 68) + 8;
          const lon = ((state.seed * 73) % 165) + 10;
          const ns = (state.seed % 2 === 0) ? 'N' : 'S';
          const ew = (state.seed % 3 === 0) ? 'W' : 'E';
          coordEl.textContent = `🧭 ${lat}°${ns} · ${lon}°${ew}  ·  #${state.seed}`;
        }
        if (elevEl) {
          elevEl.textContent = `⛰️ ${Math.round(state.minElev)}m ~ ${Math.round(state.maxElev)}m`;
        }
      }

      document.querySelectorAll('.menu-tod-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          playSfx('ui');
          state.timeOfDay = parseFloat(btn.dataset.tod);
          document.querySelectorAll('.menu-tod-btn').forEach((b) => b.classList.toggle('active', b === btn));
          updateDayNightLighting();
        });
      });

      document.querySelectorAll('.menu-story-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          playSfx('ui');
          const st = btn.dataset.story;
          document.querySelectorAll('.menu-story-btn').forEach((b) => b.classList.toggle('active', b === btn));
          if (st === 'night-volcano') {
            document.querySelector('.preset-btn[data-preset="volcano"]')?.click();
            state.globalTemp = 24; state.timeOfDay = 22.5;
          } else if (st === 'ice-age') {
            document.querySelector('.preset-btn[data-preset="corridor"]')?.click();
            state.globalTemp = -5; state.timeOfDay = 6.5;
          } else if (st === 'golden-canyon') {
            document.querySelector('.preset-btn[data-preset="canyon"]')?.click();
            state.globalTemp = 28; state.timeOfDay = 17.8;
          }
          const slTemp = document.getElementById('slider-temp');
          if (slTemp) { slTemp.value = state.globalTemp; slTemp.dispatchEvent(new Event('input')); }
          document.querySelectorAll('.menu-preset-btn').forEach((b) => b.classList.toggle('active', b.dataset.preset === state.preset));
          updateDayNightLighting();
          updateMenuTelemetry();
        });
      });

      document.getElementById('btn-menu-surprise').addEventListener('click', () => {
        playSfx('pin');
        const presets = ['archipelago', 'volcano', 'canyon', 'hills', 'corridor', 'rift'];
        const pickP = presets[Math.floor(Math.random() * presets.length)];
        const newSeed = Math.floor(Math.random() * 9000) + 100;
        const tods = [6.2, 10.5, 14.0, 17.8, 22.5];
        state.timeOfDay = tods[Math.floor(Math.random() * tods.length)];
        state.seed = newSeed;
        document.getElementById('seed-label').textContent = `Seed: ${newSeed}`;
        document.querySelectorAll('.preset-btn').forEach((b) => b.classList.toggle('active', b.dataset.preset === pickP));
        document.querySelectorAll('.menu-preset-btn').forEach((b) => b.classList.toggle('active', b.dataset.preset === pickP));
        generateTerrain(newSeed, pickP);
        updateDayNightLighting();
        updateMenuTelemetry();
      });

      document.getElementById('btn-menu-random').addEventListener('click', () => {
        playSfx('ui');
        document.getElementById('btn-random').click();
        updateMenuTelemetry();
      });
      document.getElementById('btn-menu-import-json').addEventListener('click', () => {
        const inp = document.getElementById('input-import-json');
        if (inp) {
          inp.addEventListener('change', () => setMainMenu(false), { once: true });
          inp.click();
        }
      });
      document.getElementById('btn-menu-import-dem').addEventListener('click', () => {
        const inp = document.getElementById('input-heightmap');
        if (inp) {
          inp.addEventListener('change', () => setMainMenu(false), { once: true });
          inp.click();
        }
      });

      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.activeElement.tagName !== 'INPUT') {
          if (mainMenuOpen && hasEnteredWorld) setMainMenu(false);
          else if (!mainMenuOpen) setMainMenu(true);
        }
      });

      let artStyle = 'classic';
      try {
        const savedStyle = localStorage.getItem('geotoon_art_style');
        if (savedStyle === 'classic' || savedStyle === 'lowpoly' || savedStyle === 'pastel') artStyle = savedStyle;
      } catch (e) {}

      function syncArtStyleUI() {
        const t = (typeof I18N !== 'undefined' && I18N[currentLang]) ? I18N[currentLang] : null;
        const ico = artStyle === 'lowpoly' ? '💎' : (artStyle === 'pastel' ? '🖌️' : '🎨');
        const shortTxt = t
          ? (artStyle === 'lowpoly' ? t.labels.styleShortLowPoly : (artStyle === 'pastel' ? t.labels.styleShortPastel : t.labels.styleShortClassic))
          : (artStyle === 'lowpoly' ? '低模' : (artStyle === 'pastel' ? '水彩' : '卡通'));
        const icoEl = document.getElementById('art-style-ico');
        const lblEl = document.getElementById('art-style-label');
        if (icoEl) icoEl.textContent = ico;
        if (lblEl) lblEl.textContent = shortTxt;
        document.querySelectorAll('.art-style-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.style === artStyle);
        });
      }

      function applyArtStyle(style) {
        if (style !== 'classic' && style !== 'lowpoly' && style !== 'pastel') return;
        artStyle = style;
        try { localStorage.setItem('geotoon_art_style', style); } catch (e) {}
        const val = style === 'lowpoly' ? 1.0 : (style === 'pastel' ? 2.0 : 0.0);
        terrainUniforms.uArtStyle.value = val;
        skirtUniforms.uArtStyle.value = val;
        syncArtStyleUI();
        if (typeof updateDayNightLighting === 'function') updateDayNightLighting();
      }

      document.querySelectorAll('.art-style-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          playSfx('ui');
          applyArtStyle(btn.dataset.style);
        });
      });
      const btnTopArtStyle = document.getElementById('btn-art-style');
      if (btnTopArtStyle) {
        btnTopArtStyle.addEventListener('click', () => {
          playSfx('ui');
          const order = ['classic', 'lowpoly', 'pastel'];
          applyArtStyle(order[(order.indexOf(artStyle) + 1) % order.length]);
        });
      }

      const _skyNight = new THREE.Color(0x0b132b);
      const _skyDawn = new THREE.Color(0xfdba74);
      const _skyDay = new THREE.Color(0xdbeafe);
      const _skyDayLowPoly = new THREE.Color(0xebe6d5);
      const _skyDayPastel = new THREE.Color(0xf4efe6);
      const _skyDusk = new THREE.Color(0xf97316);
      const _skyTmp = new THREE.Color();

      const _sunDay = new THREE.Color(1.08, 1.05, 0.98);
      const _sunGolden = new THREE.Color(1.14, 0.84, 0.60);
      const _sunNight = new THREE.Color(0.56, 0.68, 0.95);
      const _shadDay = new THREE.Color(0.75, 0.79, 0.90);
      const _shadGolden = new THREE.Color(0.58, 0.48, 0.68);
      const _shadNight = new THREE.Color(0.28, 0.34, 0.54);

      let _lastClockStr = '';
      const _valTodEl = document.getElementById('val-time-of-day');
      const _sliderTodEl = document.getElementById('slider-time-of-day');
      const _topDnIcoEl = document.getElementById('top-daynight-ico');
      const _topDnLblEl = document.getElementById('top-daynight-label');
      const _topDnBtnEl = document.getElementById('btn-top-daynight');
      const _waterDay = new THREE.Color(1.0, 1.0, 1.0);
      const _waterGolden = new THREE.Color(1.02, 0.82, 0.70);
      const _waterNight = new THREE.Color(0.40, 0.50, 0.76);

      function formatClock(hours) {
        const h = ((hours % 24) + 24) % 24;
        const hh = Math.floor(h);
        const mm = Math.floor((h - hh) * 60);
        return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      }

      function updateDayNightLighting() {
        const h = ((state.timeOfDay % 24) + 24) % 24;
        const phase = ((h - 6) / 24) * Math.PI * 2;
        const sunY = Math.sin(phase);
        const sunX = Math.cos(phase) * 0.88;
        const sunZ = 0.42;

        const orbR = 115;
        sunOrbMesh.position.set(sunX * orbR, sunY * orbR, sunZ * orbR);
        moonOrbMesh.position.set(-sunX * orbR, -sunY * orbR, -sunZ * orbR);
        sunOrbMesh.visible = sunY > -0.15;
        moonOrbMesh.visible = sunY < 0.15;

        const dayWeight = Math.max(0, Math.min(1, (sunY + 0.08) / 0.38));
        const goldenWeight = Math.exp(-Math.pow((sunY - 0.04) / 0.22, 2));
        const nightWeight = 1 - dayWeight;

        const daySkyCol = (artStyle === 'lowpoly') ? _skyDayLowPoly : (artStyle === 'pastel' ? _skyDayPastel : _skyDay);
        if (sunY >= 0) {
          _skyTmp.copy(daySkyCol).lerp(h < 12 ? _skyDawn : _skyDusk, goldenWeight * 0.72);
        } else {
          _skyTmp.copy(_skyNight).lerp(h < 12 ? _skyDawn : _skyDusk, goldenWeight * 0.65);
        }
        scene.background.copy(_skyTmp);

        starsMat.opacity = Math.max(0, Math.min(0.95, (nightWeight - 0.25) / 0.65));
        starsPoints.visible = starsMat.opacity > 0.02;

        if (sunY > -0.05) {
          terrainUniforms.uLightDir.value.set(sunX, Math.max(0.14, sunY), sunZ).normalize();
        } else {
          terrainUniforms.uLightDir.value.set(-sunX * 0.6, Math.max(0.32, -sunY * 0.85), -sunZ * 0.5).normalize();
        }
        dirLight.position.copy(terrainUniforms.uLightDir.value).multiplyScalar(42);

        terrainUniforms.uSunTint.value.copy(_sunDay).lerp(_sunNight, nightWeight).lerp(_sunGolden, goldenWeight * 0.82);
        terrainUniforms.uShadowTint.value.copy(_shadDay).lerp(_shadNight, nightWeight).lerp(_shadGolden, goldenWeight * 0.72);
        waterUniforms.uSkyTint.value.copy(_waterDay).lerp(_waterNight, nightWeight).lerp(_waterGolden, goldenWeight * 0.68);

        dirLight.color.copy(terrainUniforms.uSunTint.value);
        dirLight.intensity = 0.42 + dayWeight * 0.52;
        ambientLight.color.copy(terrainUniforms.uShadowTint.value).lerp(_waterDay, 0.35);
        ambientLight.intensity = 0.36 + dayWeight * 0.24;

        const clockStr = formatClock(h);
        if (clockStr !== _lastClockStr) {
          _lastClockStr = clockStr;
          const ico = (h >= 5.5 && h < 8) ? '🌅' : (h >= 8 && h < 17) ? '☀️' : (h >= 17 && h < 19.5) ? '🌇' : '🌙';
          if (_valTodEl) _valTodEl.textContent = `${clockStr} ${ico}`;
          if (_sliderTodEl && Math.abs(parseFloat(_sliderTodEl.value) - h) > 0.12) _sliderTodEl.value = h.toFixed(2);
          if (_topDnIcoEl) _topDnIcoEl.textContent = ico;
          if (_topDnLblEl) _topDnLblEl.textContent = clockStr;
        }
        if (_topDnBtnEl) _topDnBtnEl.classList.toggle('active', state.dayNightAuto);
        if (mainMenuOpen && mainMenuOverlay) {
          mainMenuOverlay.style.background = nightWeight > 0.55
            ? 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 55%, #1e293b 100%)'
            : (goldenWeight > 0.45
              ? 'linear-gradient(135deg, #fef3c7 0%, #fed7aa 52%, #fecdd3 100%)'
              : (artStyle === 'lowpoly'
                ? 'linear-gradient(135deg, #f3efe2 0%, #e7e1cd 55%, #dbeafe 100%)'
                : 'linear-gradient(135deg, #dbeafe 0%, #eff6ff 52%, #fef9c3 100%)'));
        }
      }

      const chkDayNight = document.getElementById('chk-daynight');
      const sliderTodEl = document.getElementById('slider-time-of-day');
      const btnTopDayNight = document.getElementById('btn-top-daynight');

      function setDayNightAuto(on) {
        state.dayNightAuto = !!on;
        if (chkDayNight) chkDayNight.checked = state.dayNightAuto;
        if (btnTopDayNight) btnTopDayNight.classList.toggle('active', state.dayNightAuto);
      }

      if (chkDayNight) {
        chkDayNight.addEventListener('change', (e) => setDayNightAuto(e.target.checked));
      }
      if (btnTopDayNight) {
        btnTopDayNight.addEventListener('click', () => setDayNightAuto(!state.dayNightAuto));
      }
      if (sliderTodEl) {
        sliderTodEl.addEventListener('input', (e) => {
          state.timeOfDay = parseFloat(e.target.value);
          updateDayNightLighting();
        });
      }
      document.querySelectorAll('.tod-preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.timeOfDay = parseFloat(btn.dataset.tod);
          updateDayNightLighting();
        });
      });

      applyArtStyle(artStyle);
      updateDayNightLighting();
      applyQuality(currentQuality);
      applyLanguage(currentLang);
      updateMenuTelemetry();
      setMainMenu(true);

      // ==========================================
      // 11D. 零资产 Web Audio 程序化音效引擎
      // ==========================================
      var soundEnabled = true;
      try {
        const savedSnd = localStorage.getItem('geotoon_sound');
        if (savedSnd === '0') soundEnabled = false;
      } catch (e) {}

      var audioCtx = null;
      var masterGain = null;
      let noiseBuffer = null;
      let windGain = null, windFilter = null;
      let rainGain = null, rainFilter = null;
      let waterGain = null, waterFilter = null;
      const _sfxLastTime = {};

      function initAudioEngine() {
        if (audioCtx) return;
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        try {
          audioCtx = new AC();
          masterGain = audioCtx.createGain();
          masterGain.gain.value = soundEnabled ? 0.55 : 0.0;
          masterGain.connect(audioCtx.destination);

          // 2-second reusable pink-ish noise buffer
          const len = audioCtx.sampleRate * 2;
          noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
          const data = noiseBuffer.getChannelData(0);
          let b0 = 0, b1 = 0, b2 = 0;
          for (let i = 0; i < len; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.997 * b0 + white * 0.029;
            b1 = 0.985 * b1 + white * 0.032;
            b2 = 0.950 * b2 + white * 0.048;
            data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
          }

          const mkLoop = (type, freq, q) => {
            const src = audioCtx.createBufferSource();
            src.buffer = noiseBuffer;
            src.loop = true;
            const flt = audioCtx.createBiquadFilter();
            flt.type = type;
            flt.frequency.value = freq;
            flt.Q.value = q;
            const gn = audioCtx.createGain();
            gn.gain.value = 0.0;
            src.connect(flt);
            flt.connect(gn);
            gn.connect(masterGain);
            src.start();
            return { flt, gn };
          };

          const wLoop = mkLoop('bandpass', 420, 1.4);
          windFilter = wLoop.flt; windGain = wLoop.gn;
          const rLoop = mkLoop('bandpass', 2400, 0.8);
          rainFilter = rLoop.flt; rainGain = rLoop.gn;
          const aqLoop = mkLoop('lowpass', 580, 0.7);
          waterFilter = aqLoop.flt; waterGain = aqLoop.gn;
        } catch (e) {
          audioCtx = null;
        }
      }

      function unlockAudio() {
        if (!soundEnabled) return;
        initAudioEngine();
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
      }

      window.addEventListener('pointerdown', unlockAudio, { passive: true });
      window.addEventListener('keydown', unlockAudio, { passive: true });

      function updateAmbientAudio() {
        if (!audioCtx || audioCtx.state !== 'running') return;
        const now = audioCtx.currentTime;
        const activeWorld = soundEnabled && !mainMenuOpen && !document.hidden && state.timeScale > 0;
        const wTarget = activeWorld && state.showWindAnim ? Math.min(0.08, 0.015 + state.windStrength * 0.024) : 0.0;
        const rTarget = activeWorld && state.showWindAnim && state.showRainAnim ? Math.min(0.055, 0.012 + state.windStrength * 0.015) : 0.0;
        const aqTarget = activeWorld && state.showWater ? 0.022 : 0.0;
        windGain.gain.setTargetAtTime(wTarget, now, 0.25);
        windFilter.frequency.setTargetAtTime(320 + state.windStrength * 140, now, 0.25);
        rainGain.gain.setTargetAtTime(rTarget, now, 0.25);
        waterGain.gain.setTargetAtTime(aqTarget, now, 0.30);
      }

      function playSfx(kind) {
        if (!soundEnabled) return;
        initAudioEngine();
        if (!audioCtx) return;
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
        const nowMs = performance.now();
        const cooldown = (kind === 'plant') ? 95 : (kind === 'volcano') ? 140 : (kind === 'ui' || kind === 'pin') ? 35 : 115;
        if (_sfxLastTime[kind] && nowMs - _sfxLastTime[kind] < cooldown) return;
        _sfxLastTime[kind] = nowMs;

        const t = audioCtx.currentTime;
        if (kind === 'raise' || kind === 'lower' || kind === 'smooth' || kind === 'flatten') {
          const osc = audioCtx.createOscillator();
          const gn = audioCtx.createGain();
          osc.type = 'triangle';
          const baseF = kind === 'raise' ? 135 : (kind === 'lower' ? 95 : 175);
          osc.frequency.setValueAtTime(baseF + Math.random() * 25, t);
          osc.frequency.exponentialRampToValueAtTime(kind === 'raise' ? baseF * 1.35 : baseF * 0.72, t + 0.09);
          gn.gain.setValueAtTime(0.09, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.10);
          osc.connect(gn); gn.connect(masterGain);
          osc.start(t); osc.stop(t + 0.11);
        } else if (kind === 'volcano') {
          const osc = audioCtx.createOscillator();
          const gn = audioCtx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(78 + Math.random() * 18, t);
          osc.frequency.exponentialRampToValueAtTime(42, t + 0.18);
          const flt = audioCtx.createBiquadFilter();
          flt.type = 'lowpass'; flt.frequency.value = 260;
          gn.gain.setValueAtTime(0.14, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
          osc.connect(flt); flt.connect(gn); gn.connect(masterGain);
          osc.start(t); osc.stop(t + 0.21);
        } else if (kind === 'plant') {
          const notes = [523.25, 587.33, 659.25, 783.99, 880.0];
          const f = notes[Math.floor(Math.random() * notes.length)];
          const osc = audioCtx.createOscillator();
          const gn = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t);
          osc.frequency.exponentialRampToValueAtTime(f * 1.12, t + 0.07);
          gn.gain.setValueAtTime(0.10, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
          osc.connect(gn); gn.connect(masterGain);
          osc.start(t); osc.stop(t + 0.15);
        } else if (kind === 'clear-veg') {
          if (!noiseBuffer) return;
          const src = audioCtx.createBufferSource();
          src.buffer = noiseBuffer;
          const flt = audioCtx.createBiquadFilter();
          flt.type = 'bandpass'; flt.frequency.value = 1100; flt.Q.value = 1.6;
          const gn = audioCtx.createGain();
          gn.gain.setValueAtTime(0.11, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
          src.connect(flt); flt.connect(gn); gn.connect(masterGain);
          src.start(t, Math.random(), 0.09);
        } else if (kind === 'rain' || kind === 'lake' || kind === 'water') {
          const osc = audioCtx.createOscillator();
          const gn = audioCtx.createGain();
          osc.type = 'sine';
          const f0 = kind === 'lake' ? 280 : 420 + Math.random() * 140;
          osc.frequency.setValueAtTime(f0, t);
          osc.frequency.exponentialRampToValueAtTime(f0 * 1.75, t + 0.09);
          gn.gain.setValueAtTime(0.11, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
          osc.connect(gn); gn.connect(masterGain);
          osc.start(t); osc.stop(t + 0.12);
        } else if (kind === 'tectonic' || kind === 'storm') {
          if (noiseBuffer) {
            const src = audioCtx.createBufferSource();
            src.buffer = noiseBuffer;
            const flt = audioCtx.createBiquadFilter();
            flt.type = 'lowpass'; flt.frequency.value = kind === 'storm' ? 950 : 240;
            const gn = audioCtx.createGain();
            gn.gain.setValueAtTime(0.24, t);
            gn.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
            src.connect(flt); flt.connect(gn); gn.connect(masterGain);
            src.start(t, 0, 0.58);
          }
          const osc = audioCtx.createOscillator();
          const gn = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(kind === 'storm' ? 110 : 85, t);
          osc.frequency.exponentialRampToValueAtTime(34, t + 0.45);
          gn.gain.setValueAtTime(0.22, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
          osc.connect(gn); gn.connect(masterGain);
          osc.start(t); osc.stop(t + 0.50);
        } else if (kind === 'pin') {
          const osc = audioCtx.createOscillator();
          const gn = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(660, t);
          osc.frequency.exponentialRampToValueAtTime(990, t + 0.08);
          gn.gain.setValueAtTime(0.12, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
          osc.connect(gn); gn.connect(masterGain);
          osc.start(t); osc.stop(t + 0.13);
        } else {
          // Soft UI click
          const osc = audioCtx.createOscillator();
          const gn = audioCtx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(520, t);
          osc.frequency.exponentialRampToValueAtTime(740, t + 0.04);
          gn.gain.setValueAtTime(0.07, t);
          gn.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
          osc.connect(gn); gn.connect(masterGain);
          osc.start(t); osc.stop(t + 0.06);
        }
      }

      function syncSoundUI() {
        const t = (typeof I18N !== 'undefined' && I18N[currentLang]) ? I18N[currentLang] : null;
        const ico = soundEnabled ? '🔊' : '🔇';
        const lbl = t ? (soundEnabled ? t.labels.soundOn : t.labels.soundOff) : (soundEnabled ? '音效' : '静音');
        const btnTop = document.getElementById('btn-sound');
        const icoTop = document.getElementById('sound-ico');
        const lblTop = document.getElementById('sound-label');
        const icoMenu = document.getElementById('menu-sound-ico');
        if (icoTop) icoTop.textContent = ico;
        if (lblTop) lblTop.textContent = lbl;
        if (btnTop) btnTop.classList.toggle('active', soundEnabled);
        if (icoMenu) icoMenu.textContent = ico;
        if (masterGain && audioCtx) {
          masterGain.gain.setTargetAtTime(soundEnabled ? 0.55 : 0.0, audioCtx.currentTime, 0.05);
        }
      }

      function toggleSound() {
        soundEnabled = !soundEnabled;
        try { localStorage.setItem('geotoon_sound', soundEnabled ? '1' : '0'); } catch (e) {}
        if (soundEnabled) unlockAudio();
        syncSoundUI();
        updateAmbientAudio();
        if (soundEnabled) playSfx('ui');
      }

      const btnSoundTop = document.getElementById('btn-sound');
      const btnSoundMenu = document.getElementById('btn-menu-sound');
      if (btnSoundTop) btnSoundTop.addEventListener('click', toggleSound);
      if (btnSoundMenu) btnSoundMenu.addEventListener('click', toggleSound);
      syncSoundUI();

      // ==========================================
      // 12. 高性能主渲染循环
      // ==========================================
      let lastTime = performance.now();
      let erosionAccum = 0;
      let ecoAccum = 0;
      let map2dAccum = 0;
      let fpsFrames = 0;
      let fpsAccum = 0;
      const statFpsEl = document.getElementById('stat-fps');

      function animate(now) {
        if (mainMenuOpen) {
          _rafId = null;
          return;
        }
        _rafId = requestAnimationFrame(animate);
        if (document.hidden) {
          lastTime = now;
          return;
        }
        const rawDt = Math.min(0.05, (now - lastTime) / 1000 || 0.016);
        lastTime = now;

        fpsFrames++;
        fpsAccum += rawDt;
        if (fpsAccum >= 0.5) {
          if (statFpsEl) {
            statFpsEl.textContent = `${Math.round(fpsFrames / fpsAccum)} FPS`;
          }
          updateAmbientAudio();
          fpsFrames = 0;
          fpsAccum = 0;
        }

        const qCfg = QUALITY_PRESETS[currentQuality] || QUALITY_PRESETS.high;

        if (state.dayNightAuto && state.timeScale > 0) {
          state.timeOfDay = (state.timeOfDay + rawDt * 0.75 * Math.max(0.5, state.timeScale)) % 24;
          updateDayNightLighting();
        }

        const simDt = rawDt * state.timeScale;
        const animStep = rawDt * Math.max(0.3, state.timeScale);
        waterUniforms.uTime.value += animStep;
        dynWaterUniforms.uTime.value += animStep;
        terrainUniforms.uTime.value += animStep;

        const visualDt = state.timeScale === 0 ? 0 : rawDt * Math.max(0.35, state.timeScale);
        updateWindParticles(visualDt);
        updateClouds(visualDt);
        updateRainAnimation(visualDt);

        if (simDt > 0) {
          stepLavaAndGlaciers(simDt);
          const subSteps = Math.max(1, Math.min(qCfg.maxSubSteps, Math.ceil(state.timeScale * 1.5)));
          let movedWater = false;
          for (let sIdx = 0; sIdx < subSteps; sIdx++) {
            if (stepDynamicWater(simDt * 4.5 / subSteps, true)) movedWater = true;
          }
          if (movedWater) {
            const dynAttr = terrainGeo.attributes.aDynWater;
            dynAttr.array.set(state.waterDepth);
            dynAttr.needsUpdate = true;
            updateDynWaterMesh();
            map2dAccum += rawDt;
            if (map2dAccum > qCfg.map2dInterval) {
              map2dAccum = 0;
              render2DContours();
            }
          }
        }

        if (state.autoEcosystem && simDt > 0) {
          ecoAccum += simDt;
          if (ecoAccum >= 0.45) {
            stepAutonomousEcosystem(ecoAccum);
            ecoAccum = 0;
          }
        }

        if (state.erosionActive && simDt > 0) {
          erosionAccum += simDt;
          if (erosionAccum >= 0.18) {
            erosionAccum = 0;
            runSoilErosionStep(1.0);
          }
        }
        stepCameraKeyframes(rawDt);
        updateRouteAnimation(now * 0.001);
        updatePinLabels();
        renderer.render(scene, camera);
      }
      if (!mainMenuOpen) startSimLoop();

      // ==========================================
      // 12. PWA 离线缓存注册与主屏幕安装引导
      // ==========================================
      if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
          navigator.serviceWorker.register('./sw.js').catch(() => {});
        });
      }

      const btnInstallPwa = document.getElementById('btn-install-pwa');
      const pwaIosToast = document.getElementById('pwa-ios-toast');
      const btnClosePwaToast = document.getElementById('btn-close-pwa-toast');
      let deferredInstallPrompt = null;

      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      if (isStandalone && btnInstallPwa) {
        btnInstallPwa.classList.add('hidden');
      }

      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
      });

      if (btnInstallPwa) {
        btnInstallPwa.addEventListener('click', async () => {
          if (deferredInstallPrompt) {
            deferredInstallPrompt.prompt();
            await deferredInstallPrompt.userChoice;
            deferredInstallPrompt = null;
          } else if (pwaIosToast) {
            pwaIosToast.classList.remove('hidden');
          }
        });
      }
      if (btnClosePwaToast && pwaIosToast) {
        btnClosePwaToast.addEventListener('click', () => {
          pwaIosToast.classList.add('hidden');
        });
      }
