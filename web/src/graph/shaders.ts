// GLSL for the living map. Everything glows by adding light, so no post-processing pass is needed.

export const pointVertex = /* glsl */ `
  attribute vec3 tint;
  attribute float radius;
  attribute float fade;
  attribute float shape;
  attribute float phase;
  attribute float turn;
  attribute float ring;
  uniform float time;
  uniform float dpr;
  varying vec3 vTint;
  varying float vFade;
  varying float vShape;
  varying float vTurn;
  varying float vRing;
  void main() {
    vTurn = turn;
    vRing = ring;
    // Working points (shape 3) pulse.
    float beat = shape > 2.5 ? 1.0 + 0.45 * sin(time * 4.0 + phase) : 1.0 + 0.08 * sin(time * 1.3 + phase);
    vTint = tint;
    vFade = fade;
    vShape = shape;
    gl_PointSize = radius * 7.0 * beat * dpr;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const pointFragment = /* glsl */ `
  varying vec3 vTint;
  varying float vFade;
  varying float vShape;
  varying float vTurn;
  varying float vRing;
  void main() {
    vec2 p = (gl_PointCoord - 0.5) * 7.0; // 1.0 is the node's radius
    float d = length(p);
    float halo = exp(-d * d * 0.55) * 0.45;
    float core = smoothstep(1.0, 0.7, d);
    // Shape tells status apart without colour: a ring needs the user, a diamond has failed.
    if (vShape > 0.5 && vShape < 1.5) core = smoothstep(0.35, 0.1, abs(d - 1.15)) + smoothstep(0.5, 0.3, d) + 0.35 * smoothstep(1.0, 0.7, d);
    if (vShape > 1.5 && vShape < 2.5) core = smoothstep(1.35, 1.1, abs(p.x) + abs(p.y));
    // Two bright heads with tails, turning round it: the busier, the faster and the brighter.
    float sweep = fract((atan(-p.y, p.x) - vTurn) / 6.2831853 * 2.0);
    float orbit = smoothstep(0.32, 0.08, abs(d - 1.9)) * (0.12 + pow(sweep, 3.0)) * vRing;
    float light = (core + halo + orbit) * vFade * smoothstep(3.5, 2.6, d);
    vec3 colour = mix(vTint, vec3(1.0), smoothstep(0.55, 0.0, d) * 0.55);
    gl_FragColor = vec4(colour * light, light);
  }
`;

export const threadVertex = /* glsl */ `
  attribute vec3 tint;
  attribute float along;
  attribute float fade;
  attribute float flow;
  attribute float phase;
  varying vec3 vTint;
  varying float vAlong;
  varying float vFade;
  varying float vFlow;
  varying float vPhase;
  void main() {
    vTint = tint;
    vAlong = along;
    vFade = fade;
    vFlow = flow;
    vPhase = phase;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const threadFragment = /* glsl */ `
  uniform float time;
  varying vec3 vTint;
  varying float vAlong;
  varying float vFade;
  varying float vFlow;
  varying float vPhase;
  void main() {
    // A comet of light running from the core outwards; busier threads run brighter and faster.
    float speed = 0.18 + vFlow * 0.4;
    float head = fract(vAlong * 1.8 - time * speed + vPhase);
    float pulse = pow(head, 7.0) * (0.85 + vFlow);
    // A faint shimmer keeps even a quiet thread alive.
    float shimmer = 0.08 * sin(vAlong * 26.0 - time * 2.2 + vPhase * 6.28);
    float light = (0.44 + shimmer + vFlow * 0.25 + pulse) * vFade;
    gl_FragColor = vec4(mix(vTint, vec3(1.0), pulse * 0.5) * light, light);
  }
`;

export const coreVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** A layered plasma orb. 1.0 in vUv is 2.4 orb radii; its rings stay within 1.56 radii. */
export const coreFragment = /* glsl */ `
  uniform float time;
  uniform float energy;
  uniform float inward;
  uniform float speak;
  uniform float work;
  uniform float turn;
  uniform vec3 tint;
  uniform vec3 hot;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; }
    return v;
  }
  float ring(float r, float at, float wide) { return smoothstep(wide, 0.0, abs(r - at)); }
  void main() {
    float d = length(vUv) * 2.4;
    float angle = atan(vUv.y, vUv.x);
    float breath = 1.0 + 0.045 * sin(time * 1.05) + speak * 0.08 * sin(time * 9.0) * sin(time * 3.7);
    float r = d / breath;
    // A sphere's surface, turning.
    float z = sqrt(max(0.0, 1.0 - r * r));
    vec2 surface = vUv * 2.4 / (breath * (0.55 + z));
    float swirl = fbm(surface * 2.2 + vec2(time * (0.14 + energy * 0.5), -time * 0.11));
    float veins = fbm(surface * 3.6 - vec2(time * 0.22, time * (0.16 + energy * 0.4)) + swirl * 2.4);
    float body = smoothstep(1.02, 0.96, r);
    float rim = pow(1.0 - z, 2.2) * body;
    // Slow currents of energy winding through it, and a warm heart.
    float current = pow(1.0 - abs(fbm(surface * 1.7 + swirl * 3.0 + time * 0.07) * 2.0 - 1.0), 9.0);
    float light = body * (0.14 + 0.75 * pow(veins, 2.6) + 0.25 * swirl + 0.45 * current) + rim * 0.95;
    light += exp(-r * r * 5.0) * (0.3 + 0.12 * sin(time * 1.7) + energy * 0.25);
    // Soft glow with slow rays.
    float rays = 0.75 + 0.25 * fbm(vec2(angle * 3.0, time * 0.25));
    light += exp(-max(0.0, r - 1.0) * 2.4) * (1.0 - body) * (0.42 + energy * 0.35) * rays;
    // Rings. Listening pulls them in, speaking shakes them, load spins them with a bright head.
    float pull = inward * 0.07 * fract(-time * 1.2);
    float shake = speak * 0.045 * sin(angle * 9.0 + time * 12.0) * sin(time * 5.0);
    light += ring(r, 1.2 + pull + shake, 0.022) * (0.25 + 0.75 * smoothstep(0.0, 0.9, sin(angle * 3.0 + turn)));
    light += ring(r, 1.36 + pull * 1.5 - shake, 0.016) * (0.12 + 0.6 * smoothstep(-0.2, 0.9, sin(angle * 2.0 - turn * 0.7)));
    float comet = pow(fract((angle - turn) / 6.2831853), 8.0);
    light += ring(r, 1.5 + shake, 0.012) * (0.1 + comet * (0.5 + work));
    // Waves: drawn in while listening, sent out while speaking.
    float wave = fract(r * 2.2 + time * (inward > 0.5 ? 1.2 : -1.5));
    light += max(speak, inward) * pow(wave, 6.0) * smoothstep(1.7, 1.0, r) * (1.0 - body) * 0.6;
    light *= smoothstep(2.4, 1.8, d);
    vec3 colour = mix(tint, hot, clamp(pow(veins, 3.0) * body * 1.6 + current * 0.5 + rim * 0.4, 0.0, 1.0));
    gl_FragColor = vec4(colour * light, light);
  }
`;

/** A shell of specks turning round the core. */
export const shellVertex = /* glsl */ `
  uniform float time;
  uniform float turn;
  uniform float energy;
  uniform float radius;
  uniform float dpr;
  varying float vDepth;
  void main() {
    float spin = turn * 0.3 + position.y * 1.7;
    mat2 around = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));
    vec3 p = position;
    p.xz = around * p.xz;
    float swell = 1.0 + 0.06 * sin(time * 1.4 + position.x * 9.0) + energy * 0.14 * sin(time * 8.0 + position.y * 7.0);
    vDepth = p.z;
    gl_PointSize = (1.6 + 1.4 * (p.z + 1.0)) * dpr;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p.xy * radius * swell, 0.0, 1.0);
  }
`;

export const shellFragment = /* glsl */ `
  uniform vec3 hot;
  varying float vDepth;
  void main() {
    float light = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)) * (0.18 + 0.32 * (vDepth + 1.0));
    gl_FragColor = vec4(hot * light, light);
  }
`;
