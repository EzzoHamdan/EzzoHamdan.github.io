/**
 * One WebGL surface shared by the five galaxies. The original emission map sits in the plane of
 * the galaxy. Its star-forming knots also light the moving dust above it.
 * Both passes share a camera, an origin and the same scroll-driven assembly.
 */
import { MW, type GalaxyKind } from './galaxies';

type Surface = OffscreenCanvas | HTMLCanvasElement;

// The pitch follows paint-space.mjs. Edge-on systems have their own
// particle distributions, the dust ring of M104 and the bipolar wind of M82.
const profiles = {
  triangulum: { id: 0, pitch: .33, power: 1 },
  andromeda: { id: 1, pitch: .135, power: .63 },
  milkyway: { id: 2, pitch: MW.pitch, power: .87 },
  sombrero: { id: 3, pitch: 0, power: .52 },
  cigar: { id: 4, pitch: 0, power: .79 },
} satisfies Record<GalaxyKind, { id: number; pitch: number; power: number }>;

// Sample the mouse at a fixed cadence. Each position eases in and out
// independently, so a fast jump never sweeps dust across the gap.
const samples = 16;
const interval = .06;
const rise = 3 * interval;
const duration = samples * interval;

const vertex = `#version 300 es
precision highp float;
uniform float time, travel, resolution, density, assembly;
uniform float bearing, tilt, pitch;
uniform vec3 touches[${samples}]; // projected xy and weight
uniform int touchCount;
uniform float radius;
uniform int galaxy;
const int ANDROMEDA = 1, MILKY_WAY = 2, SOMBRERO = 3, CIGAR = 4;
uniform bool disc;
uniform sampler2D atlas;
out vec2 uv;
out vec3 light;
const float PI = 3.14159265;
mat2 rotate(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c,s,-s,c);
}
float random(inout uint seed) {
  seed = seed * 747796405u + 2891336453u;
  uint n = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u;
  return float((n >> 22u) ^ n) / 4294967296.;
}
// Invert the bearing and inclination baked into paint-space.mjs for the
// gas plane. The particles use the forward transform to sample that map.
vec2 portrait(vec2 p) {
  return rotate(bearing) * vec2(p.x, p.y * tilt);
}
vec4 project(vec3 p) {
  // Keep the Solar System marker registered with the Orion Arm. The
  // camera can rock very slightly over the more distant galaxies.
  float depth = galaxy == MILKY_WAY ? 0. : tilt / .64;
  float rock = .18*(travel-.33) + .055*sin(time*.27);
  p.yz = rotate(acos(tilt) + depth*rock) * p.yz;
  p.xy = rotate(bearing) * p.xy;
  return vec4(p.x,-p.y,0.,1. - p.z * .12 * depth);
}
void main() {
  if (disc) {
    uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
    vec2 surface = rotate(-bearing) * (uv * 2. - 1.);
    gl_Position = project(vec3(surface.x, surface.y / tilt, 0.));
    light = vec3(0.);
    return;
  }
  uv = vec2(0.);
  uint seed = uint(gl_VertexID) + 335u + uint(galaxy) * 137351u;
  float r = .003 + .90 * pow(random(seed), .8);
  float phase = random(seed) * 2. * PI;
  float grain = random(seed);
  float pop = random(seed);
  float spread = random(seed) + random(seed) + random(seed) - 1.5;
  float lift = random(seed) + random(seed) - 1.;
  float arm = float(gl_VertexID % 2) * PI;
  bool ribbon = pop > .82;
  bool core = pop < .045;
  if (core) r *= .16 * (.32 + .68 * grain);
  float lane = floor(random(seed) * 9.) - 4.;
  float z = lift * (.039 + .07 * exp(-r * 13.) + .12 * step(pop,.25));
  float az = phase;
  if (galaxy == SOMBRERO) {
    // The bright rim surrounds a dark foreground band. Trace the rim
    // in narrow concentric threads instead of winding it into a spiral.
    if (pop > .53) r = .602 + lane * .012 + spread * .038;
    z *= .46;
  } else if (galaxy == CIGAR) {
    // A narrow, turbulent bar of young stars under the two outflows.
    r *= .94;
    z = lift * .063 + .023 * sin(6.*r*cos(az));
  } else {
    float winding = log(1.25*r + .023) / pitch + 2.4*PI;
    float strand = lane * .046 + .042 * sin(25. * r + lane * 1.6 + arm);
    float width = pop < .25 ? 2.5 : (pop < .63 ? .55 : .12);
    az = winding + arm + strand + width * spread;
    az += .085 * sin(17.*r + arm) + .025 * sin(49.*r + lane);
    if (ribbon) {
      // Fine filaments peel away from the arms and weave above and below them.
      float twist = 14.*r - .43*time + arm + lane*.16;
      az = winding + .42 + arm + .044*lane + .13*sin(twist) + .009*spread;
      z = .047*sin(twist + 1.4) + .004*lift;
    }
  }
  if (core) {
    az = phase;
    z = lift * (.016 + .58*r);
  }
  // Remember the birthplace, so grains carry local color into the scatter.
  vec2 site = portrait(rotate(az) * vec2(r,0.));
  // Particles shear at different rates. A ripple of light runs along
  // the arms, lifting grains slightly out of the plane as it passes.
  float wave = sin(10.*r - .88*time + .4*arm + .45*spread);
  float crest = pow(.5 + .5 * wave, 12.);
  z += smoothstep(.02,.22,r) * (.014 * wave + .012 * sin(az * 3. + r * 15. + time * .45));
  az += .15 * (travel - .3) + .075 * sin(.29*time - 3.*r) + (ribbon ? .004 : .02)*sin(time*.53 + phase);
  // At the two ends of the pass, lift the outer grains first.
  float loose = 1. - assembly;
  float drift = loose * (.3 + .7 * grain) * (.4 + r);
  az += drift * (spread + .46);
  z += drift * lift * .93;
  r *= 1. + drift * (.46 + .35 * cos(phase));
  vec3 p = vec3(rotate(az) * vec2(r, 0.), z);
  bool wind = galaxy == CIGAR && pop > .46;
  if (wind) {
    // Dust streams up and down the walls of M82's widening wind cones.
    float height = fract(phase/(2.*PI) + time*.036);
    float side = cos(arm);
    float across = .77*cos(lane*1.96) + spread*.44;
    float x = (.104 + .51*height)*across - .12*side*height;
    site = rotate(bearing) * vec2(x,side*height);
    p = vec3(x + .024*sin(height*14. + lane + time*.55), lift*height*.34, -side*height);
    p += drift * vec3(spread, lift, sin(phase)) * .48;
    r = height;
  }
  vec3 gas = textureLod(atlas, site*.5 + .5, 2.).rgb;
  gl_Position = project(p);
  float perspective = 1. / gl_Position.w;
  vec2 pos = gl_Position.xy * perspective;
  // A small turn around the weighted center preserves the density of the
  // arm. Grains at different depths catch the light a little differently.
  float stirred = 0.;
  vec2 moment = vec2(0.);
  for (int i = 0; i < touchCount; i++) {
    vec2 local = (pos - touches[i].xy) / radius;
    float falloff = max(0., 1. - dot(local,local));
    float weight = touches[i].z * falloff * falloff;
    moment += weight * local;
    stirred += weight;
  }
  if (stirred > .0001) {
    vec2 local = moment / stirred;
    // Give a passing stroke some presence without widening the circle.
    stirred = assembly * (1. - pow(max(0.,1. - stirred),1.8)) * (.48 + .52*grain);
    vec2 turn = rotate(1.21*stirred) * local - local;
    vec2 shimmer = vec2(cos(phase),sin(phase)) * (.086*stirred);
    pos += radius * (turn + shimmer);
    gl_Position.xy = pos * gl_Position.w;
  }
  float edge = 1. - smoothstep(.79,.985,max(abs(pos.x),abs(pos.y)));
  float fade = 1. - smoothstep(.68,.96,r);
  if (wind) fade *= smoothstep(0.,.12,r) * (1. - smoothstep(.2,.86,r));
  float knot = .76 + .24*sin(az * 6. - r * 30. + arm);
  float pulse = .82 + .18*sin(phase + time * (1. + grain));
  float jewel = pow(grain, 52.);
  float size = (1.25 + 1.2*grain + 3.6*jewel) * perspective * resolution / 1024.;
  if (ribbon) size *= .72;
  if (core) size *= .71;
  gl_PointSize = max(1.,size);
  vec3 cyan = mix(vec3(.045,.38,1.),vec3(.12,1.,.98),.48+.48*sin(lane*.8+az*2.+wave));
  vec3 color = mix(cyan,vec3(1.,.18,.63),.76 * step(.77,pop));
  if (ribbon) color = mix(vec3(.2,.31,1.),vec3(.12,1.,.94),.5+.5*sin(az*2.+time*.33));
  if (galaxy == SOMBRERO) {
    color = mix(vec3(1.,.39,.09),vec3(1.,.85,.51),.5+.5*wave);
    // Leave the shadow of the near side clear as the ring settles.
    fade *= 1. - assembly * .9 * smoothstep(0.,.32,p.y) * (1. - smoothstep(.01,.22,gas.r));
  } else if (galaxy == CIGAR) {
    color = wind ? mix(vec3(.88,.035,.17),vec3(1.,.22,.4),crest) : mix(vec3(.58,.69,1.),vec3(1.,.31,.48),grain);
  } else if (galaxy == ANDROMEDA) {
    color = mix(vec3(.25,.21,1.),vec3(.84,.6,1.),.5+.5*sin(az*2.+wave));
  } else if (galaxy == MILKY_WAY) {
    color = mix(vec3(.15,.31,.94),vec3(.93,.82,1.),.5+.5*sin(lane+az));
  }
  color = mix(color, vec3(.86,1.,1.), .74*jewel + .25*crest);
  if (!wind) color = mix(vec3(1.,.61,.22),color,smoothstep(.055,.16,r));
  if (ribbon) knot *= 1.7;
  // A sparse population of larger grains carries soft halos.
  float beacon = smoothstep(.998,1.,grain);
  gl_PointSize *= 1. + 2.1 * beacon;
  knot *= 1. - .59 * beacon;
  // A handful of bright grains trace the turn above the softer gas.
  // Let the core keep its color even when the mouse passes over it.
  float sheen = stirred * (.28 + .72*smoothstep(.03,.14,length(pos)));
  float glint = sheen * smoothstep(.68,.99,grain);
  gl_PointSize *= 1. + .18*sheen + .45*glint;
  color = mix(color, vec3(1.), .18*glint);
  float emission = smoothstep(.04,.65,galaxy >= SOMBRERO ? gas.r : gas.b);
  color = mix(color, gas / max(.12,max(gas.r,gas.b)), .24);
  // Thread scarlet grains through M82's white bar and both plumes.
  // Keep the choice stable as a grain moves and picks up light.
  if (galaxy == CIGAR && random(seed) < (wind ? .60 : .36)) {
    color = mix(vec3(1.,.012,.046),vec3(1.,.095,.07),crest);
    knot *= 1.55;
    gl_PointSize *= 1.14;
  }
  // Let the warm nucleus show through without clipping it to white.
  float glimmer = mix(1., .36 + .33*emission + .13*jewel, assembly);
  glimmer *= mix(1.,.27 + .73*smoothstep(.05,.17,r),assembly);
  glimmer *= 1. + .45*sheen + .5*glint;
  light = color * density * glimmer * edge * fade * pulse * knot * (.65 + .6*crest + jewel);
}`;

const fragment = `#version 300 es
precision highp float;
uniform float assembly, resolution;
uniform bool disc;
uniform sampler2D atlas;
in vec2 uv;
in vec3 light;
out vec4 pixel;
void main() {
  if (disc) {
    vec3 gas = texture(atlas,uv).rgb;
    float radius = length(uv * 2. - 1.);
    // Dense knots condense first and linger after the outer haze lifts.
    float bound = smoothstep(.46,.97,assembly + .28*(.38-radius) + .10*gas.b);
    vec2 edge = abs(gl_FragCoord.xy * (2./resolution) - 1.);
    float feather = 1. - smoothstep(.88,1.,max(edge.x,edge.y));
    pixel = vec4(gas * (.85 * bound * feather),1.);
    return;
  }
  vec2 offset = gl_PointCoord * 2. - 1.;
  float d = dot(offset,offset);
  float energy = .82 * exp(-5.*d) + .18 * max(0.,1.-d);
  pixel = vec4(light * energy,1.);
}`;

export function createGalaxyDust(makeCanvas: (w: number, h: number) => Surface, small: boolean) {
  const side = small ? 768 : 1344;
  const surface = makeCanvas(side, side);
  const gl = surface.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
  }) as WebGL2RenderingContext | null;
  if (!gl) return;
  const program = gl.createProgram();
  if (!program) return;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('Galaxy particle shader unavailable', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  // Upload once as each portrait arrives. Reuse the output buffer even
  // when two neighboring galaxies share a frame. Bound phone texture memory.
  const maps = new Map<GalaxyKind, WebGLTexture>();
  const staging = small ? makeCanvas(side, side) : null;
  const upload = (kind: GalaxyKind, atlas: ImageBitmap) => {
    if (gl.isContextLost()) return;
    const map = gl.createTexture();
    if (!map) return;
    if (staging) {
      const ctx = staging.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
      ctx.drawImage(atlas, 0, 0, side, side);
    }
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, staging ?? atlas);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() === gl.NO_ERROR) maps.set(kind, map);
    else gl.deleteTexture(map);
  };
  gl.uniform1i(gl.getUniformLocation(program, 'atlas'), 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.uniform1f(gl.getUniformLocation(program, 'resolution'), side);
  const density = gl.getUniformLocation(program, 'density');
  const galaxy = gl.getUniformLocation(program, 'galaxy');
  const pitch = gl.getUniformLocation(program, 'pitch');
  const bearing = gl.getUniformLocation(program, 'bearing');
  const tilt = gl.getUniformLocation(program, 'tilt');
  const time = gl.getUniformLocation(program, 'time');
  const progress = gl.getUniformLocation(program, 'travel');
  const assembly = gl.getUniformLocation(program, 'assembly');
  const disc = gl.getUniformLocation(program, 'disc');
  const touches = gl.getUniformLocation(program, 'touches[0]');
  const touchCount = gl.getUniformLocation(program, 'touchCount');
  const radius = gl.getUniformLocation(program, 'radius');
  const history = Array.from({ length: samples }, () => ({ x: 0, y: 0, age: Infinity, weight: 0 }));
  const projected = new Float32Array(samples * 3);
  let x = 0, y = 0, hold = 0, next = 0, slot = 0, active = false;
  function move(px: number, py: number) {
    x = px;
    y = py;
    hold = .5;
  }
  function release() {
    hold = 0;
  }
  function advance(dt: number) {
    if (!hold && !active) return false;
    for (const point of history) point.age += dt;
    next -= dt;
    if (hold > 0 && next <= 0) {
      const point = history[slot];
      point.x = x;
      point.y = y;
      point.age = -next;
      slot = (slot + 1) % samples;
      next += interval;
    }
    next = Math.max(0, next);
    hold = Math.max(0, hold - dt);
    // A quick rise catches the mouse, then a longer fall lets the dust
    // settle. Both halves span whole samples so the weights sum to one.
    active = false;
    for (const point of history) {
      if (point.age >= duration) {
        point.weight = 0;
        continue;
      }
      const phase = point.age < rise
        ? point.age / rise
        : (duration - point.age) / (duration - rise);
      point.weight = (1 - Math.cos(Math.PI * phase)) / samples;
      active = true;
    }
    return true;
  }
  const draw = (
    kind: GalaxyKind, angle: number, inclination: number, seconds: number, travel: number,
    bound: number, cx: number, cy: number, size: number,
  ) => {
    const map = maps.get(kind);
    if (!map || gl.isContextLost()) return;
    const profile = profiles[kind];
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.uniform1i(galaxy, profile.id);
    gl.uniform1f(bearing, angle);
    gl.uniform1f(tilt, inclination);
    gl.uniform1f(pitch, profile.pitch);
    gl.uniform1f(density, profile.power * (small ? 1.16 : .79));
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(time, seconds);
    gl.uniform1f(progress, travel);
    gl.uniform1f(assembly, bound);
    let n = 0;
    if (active && bound > 0) {
      const scale = 2 / size;
      const reach = Math.min(60, .078 * size);
      for (const point of history) {
        if (!point.weight || Math.max(Math.abs(point.x - cx), Math.abs(point.y - cy)) > size / 2 + reach) continue;
        projected[n++] = (point.x - cx) * scale;
        projected[n++] = (cy - point.y) * scale;
        projected[n++] = point.weight;
      }
      gl.uniform1f(radius, reach * scale);
      if (n) gl.uniform3fv(touches, projected, 0, n);
    }
    gl.uniform1i(touchCount, n / 3);
    if (bound > 0) {
      gl.uniform1i(disc, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.uniform1i(disc, 0);
    gl.drawArrays(gl.POINTS, 0, small ? 54000 : 105000);
    return surface;
  };
  return { upload, draw, move, release, advance };
}
