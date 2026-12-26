const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D photo;
uniform vec2 size;
uniform vec2 span;
uniform vec2 origin;
uniform float mirrored;
uniform float turn;
uniform float wind;
uniform float framed;
uniform vec2 calm;
uniform float lift;
uniform float hue;
uniform float unit;
uniform float time;
uniform float shot;
uniform float night;
uniform float burn;
out vec4 result;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 look(vec2 at, float blur) {
  at.x = mix(at.x, 1.0 - at.x, mirrored);
  if (turn == 1.0) at = vec2(1.0 - at.y, at.x);
  if (turn == 2.0) at = 1.0 - at;
  return textureLod(photo, at, blur).rgb;
}
vec3 drifting(vec2 at, float blur) {
  float swell = noise(at * 4.0 + 3.0);
  vec2 gust = wind * (vec2(0.012, -0.002) * (0.5 + swell) + vec2(noise(at * 7.0), noise(at * 7.0 + 19.0)) * 0.008 - 0.004);
  float first = fract(time / 36.0);
  float second = fract(first + 0.5);
  return mix(look(at - gust * (first - 0.5), blur), look(at - gust * (second - 0.5), blur), abs(first - 0.5) * 2.0);
}
float speck(vec2 pixel, float grain, float turn) {
  vec2 p = pixel / grain + vec2(hash(vec2(shot, turn)), hash(vec2(turn, shot))) * 731.0;
  return noise(p) + noise(p * 1.7 + 41.0) - 1.0;
}

void main() {
  vec2 pixel = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 st = pixel / size;
  float push = 0.965 + 0.025 * sin(time / 24.0);
  vec2 at = origin + (0.5 + (st - 0.5) * push) * span;

  vec3 c = drifting(at, 0.5);
  vec3 soft = drifting(at, 3.0);
  vec3 glow = look(at, 6.0);
  c = mix(c, soft, 0.22);

  vec2 inside = smoothstep(0.0, 0.14, at) * smoothstep(0.0, 0.05, 1.0 - at);
  float open = mix(1.0, inside.x * inside.y, framed);
  float beyond = length(max(-at, 0.0) + max(at - 1.0, 0.0)) * framed;
  vec3 rim = mix(look(clamp(at, 0.05, 0.95), 8.0), textureLod(photo, calm, 7.0).rgb, smoothstep(0.0, 0.25, beyond)) * (1.0 - 0.55 * smoothstep(0.0, 0.55, beyond));
  c = mix(rim, c, open);
  soft = mix(rim, soft, open);
  glow = mix(rim, glow, open);

  float tall = smoothstep(1.15, 0.75, size.x / size.y);
  float side = smoothstep(0.75, 0.0, st.x) * smoothstep(-0.25, 0.45, st.y);
  float foot = smoothstep(0.32, 0.66, st.y) * 1.35;
  float held = 1.0 - burn * mix(side, foot, tall);
  vec3 shadow = mix(vec3(0.80, 0.95, 1.12), vec3(1.0), held);
  c *= held * shadow;
  soft *= held;

  vec3 day = pow(c, vec3(1.3)) * 1.08;
  day = mix(vec3(luma(day)), day, 1.12);
  float tone = luma(day);
  day = mix(day, day * vec3(0.90, 1.02, 1.06), 1.0 - smoothstep(0.1, 0.6, tone));
  day = mix(day, day * vec3(1.03, 0.99, 0.915), smoothstep(0.35, 0.9, tone));
  day += smoothstep(0.55, 0.95, luma(glow)) * held * vec3(0.075, 0.026, 0.004);
  day = day * 0.92 + vec3(0.030, 0.042, 0.060);

  vec3 lit = min(c * lift, 1.0);
  float moon = pow(luma(lit), 2.1);
  vec3 dark = mix(vec3(0.020, 0.032, 0.058), vec3(0.50, 0.58, 0.68), moon);
  dark = mix(dark, pow(lit, vec3(1.5)) * vec3(0.50, 0.60, 0.86) + vec3(0.012, 0.018, 0.040), hue);
  dark += pow(luma(soft), 4.0) * vec3(0.10, 0.075, 0.045);

  vec3 shade = mix(day, dark, night);
  vec2 edge = st - 0.5;
  shade *= 1.0 - dot(edge, edge) * 0.55;

  float bright = luma(shade);
  float bite = mix(0.10, 0.045, smoothstep(0.45, 1.0, bright)) * mix(0.75, 1.0, smoothstep(0.0, 0.18, bright));
  float fine = speck(pixel, 1.15 * unit, 1.0);
  float coarse = speck(pixel, 2.3 * unit, 2.0);
  vec3 tint = vec3(speck(pixel, 1.5 * unit, 3.0), 0.0, speck(pixel, 1.5 * unit, 4.0));
  shade += (fine * 0.75 + coarse * 0.45 + tint * 0.16) * bite;

  result = vec4(shade, 1.0);
}`;

const UNIFORMS = ['size', 'span', 'origin', 'mirrored', 'turn', 'wind', 'framed', 'calm', 'lift', 'hue', 'unit', 'time', 'shot', 'night', 'burn'];

function cover(width, height, image, focus) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const span = { x: width / (image.naturalWidth * scale), y: height / (image.naturalHeight * scale) };
  return { turn: 0, span, origin: { x: (1 - span.x) * focus.x, y: (1 - span.y) * focus.y } };
}

function placed(width, height, image, frames) {
  const aspect = width / height;
  const after = frames.findIndex(f => f.aspect >= aspect);
  const to = frames[after < 0 ? frames.length - 1 : after];
  const from = after > 0 && frames[after - 1].turn === to.turn ? frames[after - 1] : to;
  const t = from === to ? 0 : (aspect - from.aspect) / (to.aspect - from.aspect);
  const mix = (key) => from[key] + (to[key] - from[key]) * t;
  const spanX = 1 / mix('width');
  const spanY = spanX / aspect;
  return { turn: to.turn, span: { x: spanX, y: spanY }, origin: { x: -mix('left') * spanX, y: mix('middle') - spanY / 2 } };
}

function link(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

export function createFilm(canvas, image) {
  const options = { antialias: false, alpha: false };
  const quick = canvas.getContext('webgl2', { ...options, failIfMajorPerformanceCaveat: true });
  const gl = quick || canvas.getContext('webgl2', options);
  if (!gl) return null;

  const program = link(gl);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const at = Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(program, name)]));

  return {
    moving: !!quick,
    resize(width, height, ratio, { focus, frames, mirrored, burn, wind, lift, hue, calm }) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      const { turn, span, origin } = frames ? placed(width, height, image, frames) : cover(width, height, image, focus);
      gl.uniform2f(at.size, width, height);
      gl.uniform2f(at.span, span.x, span.y);
      gl.uniform2f(at.origin, origin.x, origin.y);
      gl.uniform1f(at.turn, turn);
      gl.uniform1f(at.wind, wind);
      gl.uniform1f(at.framed, frames ? 1 : 0);
      if (calm) gl.uniform2f(at.calm, calm.x, calm.y);
      gl.uniform1f(at.lift, lift);
      gl.uniform1f(at.hue, hue);
      gl.uniform1f(at.mirrored, mirrored ? 1 : 0);
      gl.uniform1f(at.burn, burn);
      gl.uniform1f(at.unit, ratio);
    },
    paint(time, shot, night) {
      gl.uniform1f(at.time, time);
      gl.uniform1f(at.shot, shot);
      gl.uniform1f(at.night, night);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  };
}