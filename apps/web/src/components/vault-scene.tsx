import { Button } from '@ch/ui/components/button';
import { cn } from 'cn';
import { PauseIcon, PlayIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

// The overview's one moment: the agent vault drawn as a live technical drawing. A coin (the funds) sits
// inside three rule rings; the agent orbits inside them, and the outer ring (the daily limit) lights up
// whenever the agent reaches it. Raymarched in WebGL2 and shaded with an ordered dither in the theme's inks,
// so it reads as print on the drafting paper rather than as a 3D render.

type Vec3 = [number, number, number];

interface Ring {
  radius: number;
  tube: number;
  tiltX: number;
  tiltZ: number;
  beads: number;
  spin: number;
  /** Which way the ring's callout anchor leans: positive picks a point higher on screen. */
  lean: number;
}

const RINGS: readonly Ring[] = [
  { radius: 0.64, tube: 0.024, tiltX: 1.18, tiltZ: 0.4, beads: 5, spin: 0.42, lean: 0.9 },
  { radius: 0.92, tube: 0.028, tiltX: -0.7, tiltZ: -0.5, beads: 7, spin: -0.28, lean: 0.05 },
  { radius: 1.2, tube: 0.032, tiltX: 0.2, tiltZ: 0.06, beads: 10, spin: 0.14, lean: -0.9 },
];
const LIMIT_RING = 2;
const BOUND_RADIUS = 1.34;
const SCENE_RADIUS = 1.26;
const CAMERA_DISTANCE = 4.2;
/** CSS pixels per rendered pixel: large enough that the dither reads as a printed screen. */
const PIXEL = 2;
const STILL_TIME = 6.2;

const CALLOUTS = [
  { title: 'Venues', value: 'Minswap V2 · Sundae V4' },
  { title: 'Tokens', value: 'ADA · tUSD' },
  { title: 'Sample daily limit', value: '500 ADA' },
  { title: 'Vault funds', value: 'Held by the script' },
] as const;

function rotX([x, y, z]: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [x, c * y - s * z, s * y + c * z];
}

function rotY([x, y, z]: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * x + s * z, y, -s * x + c * z];
}

function rotZ([x, y, z]: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * x - s * y, s * x + c * y, z];
}

/** Where the agent is at time t, and how far it has pushed out (1.1 touches the limit ring). */
function agentAt(time: number): { position: Vec3; reach: number } {
  const reach = 0.46 + 0.66 * (0.5 + 0.5 * Math.sin(time * 0.8));
  const angle = time * 0.55;
  return { position: [reach * Math.cos(angle), 0.16 * Math.sin(time * 1.3 + 1), reach * Math.sin(angle)], reach };
}

function glslFloat(value: number): string {
  return value.toFixed(4);
}

const VERTEX_SHADER = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

function fragmentShader(): string {
  const rings = RINGS.map(
    (ring, index) => `
  {
    vec3 q = rotX(rotZ(p, ${glslFloat(ring.tiltZ)}), ${glslFloat(ring.tiltX)});
    float d = min(
      sdTorus(q, ${glslFloat(ring.radius)}, ${glslFloat(ring.tube)}),
      sdBeads(q, ${glslFloat(ring.radius)}, ${glslFloat(ring.tube * 2.6)}, ${glslFloat(ring.beads)}, uTime * ${glslFloat(ring.spin)})
    );
    if (d < res.x) res = vec2(d, ${glslFloat(2 + index)});
  }`,
  ).join('');

  return `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uView;
uniform vec2 uCenter;
uniform float uFocal;
uniform float uLimit;
uniform vec3 uAgent;
out vec4 outColor;

const vec3 PAPER = vec3(0.961, 0.949, 0.918);
const vec3 KHAKI = vec3(0.788, 0.745, 0.639);
const vec3 INK = vec3(0.106, 0.102, 0.090);
const vec3 SIGNAL = vec3(1.0, 0.416, 0.075);
const vec3 EMBER = vec3(0.545, 0.2, 0.02);

vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 rotZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }

float sdTorus(vec3 p, float radius, float tube) {
  return length(vec2(length(p.xz) - radius, p.y)) - tube;
}

// Nodes spaced around a ring, like checkpoints on an orbit; they make each ring's spin visible.
float sdBeads(vec3 p, float radius, float size, float count, float spin) {
  float sector = 6.2831853 / count;
  float angle = atan(p.z, p.x) + spin;
  angle = mod(angle + 0.5 * sector, sector) - 0.5 * sector;
  float rho = length(p.xz);
  return length(vec3(rho * cos(angle) - radius, p.y, rho * sin(angle))) - size;
}

float sdCoin(vec3 p) {
  vec3 q = rotX(rotY(p, uTime * 0.3), 1.5708);
  float rho = length(q.xz);
  vec2 d = vec2(rho - 0.34, abs(q.y) - 0.05);
  float body = min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - 0.012;
  float groove = length(vec2(rho - 0.25, abs(q.y) - 0.062)) - 0.016;
  return max(body, -groove);
}

vec2 scene(vec3 p) {
  vec2 res = vec2(sdCoin(p), 1.0);
  ${rings}
  float agent = length(p - uAgent) - 0.08;
  if (agent < res.x) res = vec2(agent, 5.0);
  return res;
}

vec3 normalAt(vec3 p) {
  const vec2 k = vec2(1.0, -1.0);
  const float e = 0.0015;
  return normalize(
    k.xyy * scene(p + k.xyy * e).x + k.yyx * scene(p + k.yyx * e).x +
    k.yxy * scene(p + k.yxy * e).x + k.xxx * scene(p + k.xxx * e).x
  );
}

float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }

vec3 toObject(vec3 p) { return rotX(rotY(p, uView.x), uView.y); }

// Three inks, ordered-dithered: shadow, mid tone and the paper itself.
vec3 dither3(float tone, float threshold, vec3 dark, vec3 mid, vec3 bright) {
  if (tone < 0.5) return threshold < tone * 2.0 ? mid : dark;
  return threshold < (tone - 0.5) * 2.0 ? bright : mid;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y - uCenter;
  vec3 ro = vec3(0.0, 0.0, ${glslFloat(CAMERA_DISTANCE)});
  vec3 rd = normalize(vec3(uv, -uFocal));

  float b = dot(ro, rd);
  float disc = b * b - (dot(ro, ro) - ${glslFloat(BOUND_RADIUS * BOUND_RADIUS)});
  if (disc < 0.0) { outColor = vec4(0.0); return; }
  float t = max(0.0, -b - sqrt(disc));
  float tMax = -b + sqrt(disc);

  ro = toObject(ro);
  rd = toObject(rd);
  vec2 hit = vec2(1.0, 0.0);
  for (int i = 0; i < 96; i++) {
    hit = scene(ro + rd * t);
    if (hit.x < 0.0012 || t > tMax) break;
    t += hit.x * 0.9;
  }
  if (t > tMax) { outColor = vec4(0.0); return; }

  vec3 p = ro + rd * t;
  vec3 n = normalAt(p);
  vec3 light = toObject(normalize(vec3(-0.55, 0.75, 0.55)));
  float diffuse = max(dot(n, light), 0.0);
  float facing = max(dot(n, -rd), 0.0);
  float tone = (0.06 + 0.94 * pow(diffuse, 1.4)) * smoothstep(0.08, 0.5, facing);
  float threshold = bayer8(gl_FragCoord.xy);

  vec3 colour;
  if (hit.y > 4.5) {
    colour = dither3(tone + 0.2, threshold, EMBER, SIGNAL, PAPER);
  } else if (hit.y > 3.5 && bayer8(gl_FragCoord.xy + 3.0) < uLimit) {
    colour = dither3(tone, threshold, EMBER, SIGNAL, PAPER);
  } else {
    colour = dither3(tone, threshold, INK, KHAKI, PAPER);
  }
  outColor = vec4(colour, 1.0);
}`;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  console.warn('Vault drawing shader failed to compile', gl.getShaderInfoLog(shader));
  gl.deleteShader(shader);
  return null;
}

function buildProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentShader());
  if (!vertex || !fragment) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  console.warn('Vault drawing program failed to link', gl.getProgramInfoLog(program));
  gl.deleteProgram(program);
  return null;
}

interface Layout {
  width: number;
  height: number;
  narrow: boolean;
  /** Scene centre in height-normalised uv units, as the shader uses it. */
  centerU: number;
  centerV: number;
  focal: number;
  labelX: number;
  labelRows: number[];
}

function computeLayout(width: number, height: number): Layout {
  const narrow = width < 520;
  const radiusPx = narrow ? Math.min(height * 0.4, width * 0.42) : Math.min(height * 0.4, width * 0.3);
  const centerX = narrow ? width * 0.5 : width * 0.36;
  const centerY = height * 0.54;
  return {
    width,
    height,
    narrow,
    centerU: (centerX - width / 2) / height,
    centerV: (height / 2 - centerY) / height,
    focal: (radiusPx / height) * (CAMERA_DISTANCE / SCENE_RADIUS),
    labelX: Math.min(centerX + radiusPx + 32, width - 184),
    labelRows: [0.24, 0.43, 0.62, 0.81].map((row) => Math.round(height * row)),
  };
}

function project(point: Vec3, layout: Layout, yaw: number, pitch: number): { x: number; y: number } {
  const [x, y, z] = rotY(rotX(point, -pitch), -yaw);
  const scale = layout.focal / (CAMERA_DISTANCE - z);
  return {
    x: (x * scale + layout.centerU) * layout.height + layout.width / 2,
    y: layout.height / 2 - (y * scale + layout.centerV) * layout.height,
  };
}

/** The point on a ring that sits furthest towards its callout, so leader lines never cross the drawing. */
function ringAnchor(ring: Ring, layout: Layout, yaw: number, pitch: number): { x: number; y: number } {
  let best = { x: 0, y: 0 };
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let step = 0; step < 72; step += 1) {
    const angle = (step / 72) * Math.PI * 2;
    const local: Vec3 = [ring.radius * Math.cos(angle), 0, ring.radius * Math.sin(angle)];
    const screen = project(rotZ(rotX(local, -ring.tiltX), -ring.tiltZ), layout, yaw, pitch);
    const score = screen.x + ring.lean * (layout.height / 2 - screen.y);
    if (score > bestScore) {
      bestScore = score;
      best = screen;
    }
  }
  return best;
}

export function VaultScene({ className }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const leaders = useRef<(SVGPolylineElement | null)[]>([]);
  const anchors = useRef<(SVGCircleElement | null)[]>([]);
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const agentTag = useRef<HTMLDivElement>(null);
  const control = useRef<((playing: boolean) => void) | null>(null);
  const [fallback, setFallback] = useState(false);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (fallback) return;
    const container = box.current;
    const surface = canvas.current;
    if (!container || !surface) return;
    const gl = surface.getContext('webgl2', { antialias: false, alpha: true, powerPreference: 'low-power' });
    const program = gl ? buildProgram(gl) : null;
    if (!gl || !program) {
      setFallback(true);
      return;
    }
    const vao = gl.createVertexArray();
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const u = {
      res: uniform('uRes'),
      time: uniform('uTime'),
      view: uniform('uView'),
      center: uniform('uCenter'),
      focal: uniform('uFocal'),
      limit: uniform('uLimit'),
      agent: uniform('uAgent'),
    };

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let layout = computeLayout(container.clientWidth, container.clientHeight);
    let playingNow = !reducedMotion.matches;
    let visible = true;
    let time = STILL_TIME;
    let last = performance.now();
    let frame = 0;
    let lit = false;
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
    setPlaying(playingNow);

    function placeLabels() {
      container?.toggleAttribute('data-narrow', layout.narrow);
      labels.current.forEach((label, index) => {
        if (label) label.style.transform = `translate(${layout.labelX}px, ${(layout.labelRows[index] ?? 0) - 16}px)`;
      });
    }

    function resize() {
      if (!container || !surface) return;
      layout = computeLayout(container.clientWidth, container.clientHeight);
      surface.width = Math.max(1, Math.round(layout.width / PIXEL));
      surface.height = Math.max(1, Math.round(layout.height / PIXEL));
      placeLabels();
      draw();
    }

    function draw() {
      if (!gl) return;
      pointer.x += (pointer.targetX - pointer.x) * 0.06;
      pointer.y += (pointer.targetY - pointer.y) * 0.06;
      const yaw = 0.5 + 0.16 * Math.sin(time * 0.12) + pointer.x * 0.35;
      const pitch = -0.42 + pointer.y * 0.2;
      const agent = agentAt(time);
      const limit = Math.min(1, Math.max(0, (agent.reach - 0.98) / 0.12));

      gl.viewport(0, 0, surface?.width ?? 1, surface?.height ?? 1);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniform2f(u.res, surface?.width ?? 1, surface?.height ?? 1);
      gl.uniform1f(u.time, time);
      gl.uniform2f(u.view, yaw, pitch);
      gl.uniform2f(u.center, layout.centerU, layout.centerV);
      gl.uniform1f(u.focal, layout.focal);
      gl.uniform1f(u.limit, limit);
      gl.uniform3f(u.agent, ...agent.position);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Callouts follow the drawing: rings, then the coin at the centre.
      const points = [
        ...RINGS.map((ring) => ringAnchor(ring, layout, yaw, pitch)),
        project([0, 0, 0], layout, yaw, pitch),
      ];
      points.forEach((point, index) => {
        const row = layout.labelRows[index] ?? 0;
        leaders.current[index]?.setAttribute(
          'points',
          `${point.x.toFixed(1)},${point.y.toFixed(1)} ${layout.labelX - 18},${row} ${layout.labelX - 6},${row}`,
        );
        anchors.current[index]?.setAttribute('cx', point.x.toFixed(1));
        anchors.current[index]?.setAttribute('cy', point.y.toFixed(1));
      });
      const agentPoint = project(agent.position, layout, yaw, pitch);
      if (agentTag.current)
        agentTag.current.style.transform = `translate(${agentPoint.x + 12}px, ${agentPoint.y - 30}px)`;
      const nextLit = limit > 0.5;
      if (nextLit !== lit) {
        lit = nextLit;
        container?.toggleAttribute('data-limit', lit);
      }
    }

    function tick(now: number) {
      const delta = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += delta;
      draw();
      frame = requestAnimationFrame(tick);
    }

    function sync() {
      const shouldRun = playingNow && visible && !document.hidden;
      if (shouldRun && !frame) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      } else if (!shouldRun && frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    }

    control.current = (next: boolean) => {
      playingNow = next;
      sync();
    };

    function onPointer(event: PointerEvent) {
      if (!container) return;
      const rect = container.getBoundingClientRect();
      pointer.targetX = (event.clientX - rect.left) / rect.width - 0.5;
      pointer.targetY = (event.clientY - rect.top) / rect.height - 0.5;
    }
    function onLeave() {
      pointer.targetX = 0;
      pointer.targetY = 0;
    }
    function onMotionPreference() {
      playingNow = !reducedMotion.matches;
      setPlaying(playingNow);
      sync();
    }

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      sync();
    });
    visibility.observe(container);
    container.addEventListener('pointermove', onPointer);
    container.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', sync);
    reducedMotion.addEventListener('change', onMotionPreference);
    const onContextLost = () => setFallback(true);
    surface.addEventListener('webglcontextlost', onContextLost);
    resize();
    sync();

    return () => {
      cancelAnimationFrame(frame);
      frame = 0;
      control.current = null;
      resizeObserver.disconnect();
      visibility.disconnect();
      container.removeEventListener('pointermove', onPointer);
      container.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', sync);
      reducedMotion.removeEventListener('change', onMotionPreference);
      surface.removeEventListener('webglcontextlost', onContextLost);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
  }, [fallback]);

  function toggle() {
    const next = !playing;
    setPlaying(next);
    control.current?.(next);
  }

  return (
    <div ref={box} className={cn('group/scene paper-grid relative overflow-hidden', className)}>
      <div className="absolute inset-x-0 top-0 z-10 flex h-11 items-center justify-between border-b border-dashed px-4 text-[11px] text-muted-foreground uppercase">
        <span>Fig. 01 · Agent vault</span>
        <span className="flex items-center gap-3">
          <span className="hidden sm:inline">Demo rules</span>
          {fallback ? null : (
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={toggle}
              aria-label={playing ? 'Pause the drawing' : 'Play the drawing'}
              title={playing ? 'Pause the drawing' : 'Play the drawing'}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </Button>
          )}
        </span>
      </div>
      {fallback ? (
        <StillVault />
      ) : (
        <>
          <canvas
            ref={canvas}
            className="absolute inset-0 size-full [image-rendering:pixelated]"
            role="img"
            aria-label="A coin held inside three rule rings, with the agent orbiting inside them"
          />
          <svg
            className="pointer-events-none absolute inset-0 size-full group-data-narrow/scene:hidden"
            aria-hidden="true"
          >
            {CALLOUTS.map((callout, index) => (
              <g key={callout.title}>
                <polyline
                  ref={(element) => {
                    leaders.current[index] = element;
                  }}
                  fill="none"
                  strokeWidth="1"
                  className={cn(
                    'stroke-foreground/55',
                    index === LIMIT_RING && 'group-data-limit/scene:stroke-primary',
                  )}
                />
                <circle
                  ref={(element) => {
                    anchors.current[index] = element;
                  }}
                  r="2.5"
                  className={cn('fill-foreground', index === LIMIT_RING && 'group-data-limit/scene:fill-primary')}
                />
              </g>
            ))}
          </svg>
          {CALLOUTS.map((callout, index) => (
            <div
              key={callout.title}
              ref={(element) => {
                labels.current[index] = element;
              }}
              className="pointer-events-none absolute top-0 left-0 flex w-44 flex-col gap-0.5 text-[11px] leading-tight group-data-narrow/scene:hidden"
            >
              <span
                className={cn('text-foreground uppercase', index === LIMIT_RING && 'group-data-limit/scene:text-link')}
              >
                {callout.title}
              </span>
              <span className="text-muted-foreground">{callout.value}</span>
            </div>
          ))}
          <div
            ref={agentTag}
            className="pointer-events-none absolute top-0 left-0 rounded-sm bg-foreground px-1.5 py-0.5 text-[10px] text-background uppercase"
          >
            Agent key
          </div>
        </>
      )}
    </div>
  );
}

/** Shown when WebGL2 is unavailable: the same drawing, still. */
function StillVault() {
  return (
    <svg
      viewBox="0 0 400 300"
      className="absolute inset-0 m-auto h-3/4 w-3/4"
      role="img"
      aria-label="A coin held inside three rule rings, with the agent inside them"
    >
      <g fill="none" stroke="#1b1a17" strokeWidth="1.5">
        <ellipse cx="200" cy="160" rx="160" ry="48" />
        <ellipse cx="200" cy="160" rx="118" ry="70" transform="rotate(-28 200 160)" />
        <ellipse cx="200" cy="160" rx="84" ry="34" transform="rotate(48 200 160)" />
      </g>
      <circle cx="200" cy="160" r="30" fill="#c9bea3" stroke="#1b1a17" strokeWidth="1.5" />
      <circle cx="318" cy="150" r="7" fill="#ff6a13" />
    </svg>
  );
}
