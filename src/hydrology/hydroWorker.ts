export function createHydrologyWorker(onResult: (data: {
  flow: Float32Array;
  lakeDepth: Float32Array;
  meltShare: Float32Array;
  flowNext: Int32Array;
}) => void): Worker | null {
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
    const w = new Worker(URL.createObjectURL(blob));
    w.onmessage = (e) => onResult(e.data);
    return w;
  } catch {
    return null;
  }
}
