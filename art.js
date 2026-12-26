// One canvas shared by all empty conversation views.
export const sky = document.createElement("canvas");
sky.className = "sky";
sky.setAttribute("aria-hidden", "true");

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const count = 12288,
  width = 1000,
  height = 446;
const vector = () => new Float32Array(count);
const x = vector(),
  y = vector(),
  z = vector();
const vx = vector(),
  vy = vector(),
  vz = vector();
const ax = vector(),
  ay = vector(),
  az = vector();
const size = vector(),
  phase = vector(),
  scatter = vector(),
  tilt = vector();
const { sin, cos, sqrt, max, min, PI } = Math;

// Start with a folded sheet of birds. Depth foreshortens the distant wing.
function seed() {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * 2 * PI;
    const r = 0.19 + Math.random() ** 0.68 * 0.94;
    scatter[i] = r;
    tilt[i] = Math.random() + Math.random() - 1;
    const spread = Math.random() + Math.random() + Math.random() - 1.5;
    x[i] = 368 * r * cos(a);
    z[i] = 132 * r * sin(a);
    y[i] = 69 * sin(2 * a + 0.48) - 44 * sin(a) + spread * (60 + 37 * sin(a + 0.2));
    vx[i] = -204 * sin(a);
    vz[i] = 78 * cos(a);
    vy[i] = 80 * cos(2 * a + 0.48);
    size[i] = 0.62 + 0.73 * Math.random();
    phase[i] = Math.random() * 2 * PI;
  }
}

// Fixed cells keep the neighbourhood search local even at high densities.
const cell = 10,
  nx = 108,
  ny = 58,
  plane = nx * ny;
const grid = new Int32Array(plane * 52);
const next = new Int32Array(count),
  cells = new Int32Array(count);
const offsets = [];
for (let k = -1; k <= 1; k++)
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) offsets.push(k * plane + j * nx + i);

let time = 0,
  pointer,
  wave,
  frameIndex = 0;
function advance(dt) {
  time += dt;
  frameIndex++;
  grid.fill(-1);
  for (let i = 0; i < count; i++) {
    const index =
      Math.floor(x[i] / cell) +
      54 +
      nx * (Math.floor(y[i] / cell) + 29) +
      plane * (Math.floor(z[i] / cell) + 26);
    cells[i] = index;
    next[i] = grid[index];
    grid[index] = i;
  }

  // Curling air currents turn the flock in depth, with rising and falling
  // thermals crossing the two sides of the formation at different rates.
  const yaw = 0.55 + 0.13 * sin(time * 1.04);
  const roll = 0.8 * sin(time * 0.92) + 0.36;
  const pitch = 0.17 * sin(time * 0.65);
  if (wave && time - wave.time > 1.3) wave = null;
  // Stagger neighbour sampling over four frames. Integrate every bird every
  // frame using its last steering force, so movement stays continuous.
  for (let i = frameIndex % 4; i < count; i += 4) {
    const px = x[i],
      py = y[i],
      pz = z[i];
    let sx = 0,
      sy = 0,
      sz = 0,
      mx = 0,
      my = 0,
      mz = 0,
      weight = 0;
    let rx = 0,
      ry = 0,
      rz = 0;
    for (let n = 0; n < offsets.length; n++) {
      let j = grid[cells[i] + offsets[n]];
      while (j >= 0) {
        const dx = x[j] - px,
          dy = y[j] - py,
          dz = z[j] - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 0 && d2 < cell * cell) {
          const w = 1 - d2 / (cell * cell);
          weight += w;
          sx += w * dx;
          sy += w * dy;
          sz += w * dz;
          mx += w * vx[j];
          my += w * vy[j];
          mz += w * vz[j];
          if (d2 < 36) {
            const push = (6 / sqrt(d2) - 1) * 62;
            rx -= push * dx;
            ry -= push * dy;
            rz -= push * dz;
          }
        }
        j = next[j];
      }
    }
    // Cohesion, velocity matching and close-range separation. All birds read
    // the previous state before any velocities or positions are updated.
    const norm = 1 / max(1, weight);
    let fx = rx + norm * (9 * sx + 3 * (mx - weight * vx[i]));
    let fy = ry + norm * (9 * sy + 3 * (my - weight * vy[i]));
    let fz = rz + norm * (9 * sz + 3 * (mz - weight * vz[i]));
    const gust = sin(px * 0.011 + time * 1.08) * 92;
    const drift = sin(pz * 0.012 - time * 0.76) * 36;
    const radius = sqrt((px * px) / 115600 + (pz * pz) / 15876);
    const pressure = 0.92 * (scatter[i] - radius) - 0.11;
    fx += 2.4 * (-yaw * pz * 2.7 - pitch * py * 2 + pressure * px - vx[i]);
    fy += 2.4 * (gust + drift + pitch * px + roll * pz - 0.78 * py + 86 * tilt[i] - vy[i]);
    fz += 2.4 * ((yaw * px) / 2.7 - roll * py * 0.38 + pressure * pz - vz[i]);
    fx -= 8 * (max(0, px - 365) + min(0, px + 365));
    fy -= 13 * (max(0, py - 136) + min(0, py + 136));
    fz -= 10 * (max(0, pz - 145) + min(0, pz + 145));

    if (pointer || wave) {
      const scale = 1 + pz * 0.001;
      const repel = (p, range, strength, ring) => {
        const dx = px * scale - p.x,
          dy = py * scale - p.y;
        const dist = sqrt(dx * dx + dy * dy) + 1;
        const falloff = max(0, 1 - Math.abs(dist - ring) / range);
        const f = (strength * falloff * falloff) / dist;
        fx += f * dx;
        fy += f * dy;
        fz += f * 0.2 * pz;
      };
      if (pointer) repel(pointer, 116, 1850, 0);
      if (wave) repel(wave, 78, 2100 * (1 - (time - wave.time) / 1.3), (time - wave.time) * 425);
    }
    ax[i] = fx;
    ay[i] = fy;
    az[i] = fz;
  }

  for (let i = 0; i < count; i++) {
    vx[i] += ax[i] * dt;
    vy[i] += ay[i] * dt;
    vz[i] += az[i] * dt;
    const speed = sqrt(vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]);
    const k = min(1, 340 / speed);
    vx[i] *= k;
    vy[i] *= k;
    vz[i] *= k;
    // Leave a one-cell guard band around the spatial grid even on a click.
    x[i] = max(-512, min(512, x[i] + vx[i] * dt));
    y[i] = max(-260, min(260, y[i] + vy[i] * dt));
    z[i] = max(-236, min(236, z[i] + vz[i] * dt));
  }
}

// Each instance is a bird. Render both wings in one GPU draw call without
// creating thousands of canvas paths. The same simulation also runs on
// systems where hardware acceleration or WebGL is unavailable.
function gpuRenderer(gl) {
  const program = gl.createProgram();
  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  shader(
    gl.VERTEX_SHADER,
    `#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec2 velocity;
    layout(location=2) in vec2 bird;
    uniform float time;
    uniform bool light;
    out vec3 color;
    void main() {
      float depth = position.z;
      float span = (2.08 + depth * 0.005) * bird.x;
      vec2 dir = velocity * (span * inversesqrt(1.0 + dot(velocity,velocity)));
      float beat = 0.68 + 0.36 * sin(time * (19.0 + bird.x * 4.0) + bird.y);
      vec2 wing = vec2(-dir.y,dir.x) * beat;
      vec2 p = position.xy * (1.0 + depth * 0.001);
      if (gl_VertexID == 0) p -= dir * 0.88 + wing;
      if (gl_VertexID == 1) p += dir;
      if (gl_VertexID == 2) p -= dir * 0.28;
      if (gl_VertexID == 3) p += wing - dir * 0.88;
      gl_Position = vec4(p / vec2(500.0,-223.0), -depth / 256.0, 1.0);
      float k = smoothstep(-195.0,195.0,depth);
      color = light ? mix(vec3(0.22,0.35,0.67),vec3(0.012,0.04,0.13),sqrt(k))
                    : mix(vec3(0.28,0.45,0.76),vec3(0.96,0.98,1.0),k);
    }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `#version 300 es
    precision mediump float;
    in vec3 color;
    out vec4 pixel;
    void main() { pixel = vec4(color,1.0); }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error("Cannot link flock shaders");
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const data = new Float32Array(count * 7);
  for (let i = 0; i < count; i++) {
    data[7 * i + 5] = size[i];
    data[7 * i + 6] = phase[i];
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  function attribute(slot, length, offset) {
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot, length, gl.FLOAT, false, 28, offset);
    gl.vertexAttribDivisor(slot, 1);
  }
  attribute(0, 3, 0);
  attribute(1, 2, 12);
  attribute(2, 2, 20);
  const clock = gl.getUniformLocation(program, "time");
  const theme = gl.getUniformLocation(program, "light");
  return () => {
    for (let i = 0; i < count; i++) {
      const j = 7 * i;
      data[j] = x[i];
      data[j + 1] = y[i];
      data[j + 2] = z[i];
      data[j + 3] = vx[i];
      data[j + 4] = vy[i];
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(clock, time);
    gl.uniform1i(theme, document.body.classList.contains("light"));
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  };
}

let ctx, render;
const lightColors = [
  "#4967a6",
  "#3a519a",
  "#263c84",
  "#122971",
  "#0b1e5c",
  "#07174b",
  "#051338",
  "#030f2b",
];
const darkColors = [
  "#5676ae",
  "#6695df",
  "#7dacf1",
  "#9cbfff",
  "#b4d2fe",
  "#d6e7ff",
  "#e2f3ff",
  "#f6fbff",
];
const layers = new Int32Array(8);
function renderCanvas() {
  const light = document.body.classList.contains("light");
  const palette = light ? lightColors : darkColors;
  ctx.setTransform(sky.width / width, 0, 0, sky.height / height, sky.width / 2, sky.height / 2);
  ctx.clearRect(-width / 2, -height / 2, width, height);
  layers.fill(-1);
  for (let i = 0; i < count; i++) {
    const layer = min(7, max(0, Math.floor(z[i] / 44) + 4));
    next[i] = layers[layer];
    layers[layer] = i;
  }
  for (let layer = 0; layer < 8; layer++) {
    ctx.fillStyle = palette[layer];
    ctx.beginPath();
    let batch = 0;
    for (let i = layers[layer]; i >= 0; i = next[i]) {
      const scale = 1 + z[i] * 0.001;
      const px = x[i] * scale,
        py = y[i] * scale;
      const span = (2.08 + z[i] * 0.005) * size[i];
      const beat = 0.68 + 0.36 * sin(time * (19 + size[i] * 4) + phase[i]);
      const inv = span / sqrt(1 + vx[i] * vx[i] + vy[i] * vy[i]);
      const u = vx[i] * inv,
        v = vy[i] * inv;
      ctx.moveTo(px + u, py + v);
      ctx.lineTo(px - 0.88 * u + beat * v, py - 0.88 * v - beat * u);
      ctx.lineTo(px - 0.28 * u, py - 0.28 * v);
      ctx.lineTo(px - 0.88 * u - beat * v, py - 0.88 * v + beat * u);
      ctx.closePath();
      // A single path of 12k overlapping silhouettes is expensive to tessellate.
      if (++batch === 64) {
        ctx.fill();
        ctx.beginPath();
        batch = 0;
      }
    }
    ctx.fill();
  }
}
let frame,
  last,
  visible = false,
  lost = false;
function draw(now) {
  frame = 0;
  if (!sky.isConnected || !visible || lost || document.hidden || reduced.matches) return;
  const dt = (now - last) / 1000;
  if (dt > (ctx ? 0.024 : 0.013)) {
    advance(min(dt, 0.04));
    last = now;
    render();
  }
  frame = requestAnimationFrame(draw);
}
function schedule() {
  cancelAnimationFrame(frame);
  pointer = null;
  wave = null;
  if (!visible || !sky.isConnected || lost || document.hidden) return;
  if (!render) {
    seed();
    sky.width = 1600;
    sky.height = 714;
    const gl = sky.getContext("webgl2", { antialias: true, failIfMajorPerformanceCaveat: true });
    if (gl) {
      render = gpuRenderer(gl);
      sky.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        lost = true;
        cancelAnimationFrame(frame);
      });
      sky.addEventListener("webglcontextrestored", () => {
        lost = false;
        render = gpuRenderer(gl);
        schedule();
      });
    } else {
      ctx = sky.getContext("2d");
      render = renderCanvas;
    }
  }
  render();
  last = performance.now();
  if (!reduced.matches) frame = requestAnimationFrame(draw);
}
new IntersectionObserver((entries) => {
  visible = entries.at(-1).isIntersecting;
  schedule();
}).observe(sky);
// A still frame also needs to switch palettes on a theme change.
new MutationObserver(() => {
  if (reduced.matches) schedule();
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });
document.addEventListener("visibilitychange", schedule);
reduced.addEventListener("change", schedule);

function point(e) {
  const r = sky.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) / r.width - 0.5) * width,
    y: ((e.clientY - r.top) / r.height - 0.5) * height,
  };
}
sky.onpointermove = (e) => {
  if (!reduced.matches) pointer = point(e);
};
sky.onpointerleave = sky.onpointercancel = () => {
  pointer = null;
};
sky.onpointerdown = (e) => {
  if (!reduced.matches) wave = { ...point(e), time };
};
