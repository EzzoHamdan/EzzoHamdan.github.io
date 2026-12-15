/**
 * Triangulum in two passes. The original emission map sits in the plane of
 * the galaxy. Its star-forming knots also light the moving dust above it.
 * Both passes share a camera, an origin and the same scroll-driven assembly.
 */
type Surface = OffscreenCanvas | HTMLCanvasElement;

const vertex = `#version 300 es
precision highp float;
uniform float time, travel, resolution, density, assembly;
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
  return rotate(.5) * vec2(p.x, p.y * .64);
}
vec4 project(vec3 p) {
  p.yz = rotate(acos(.64) + .18*(travel-.33) + .055*sin(time*.27)) * p.yz;
  p.xy = rotate(.5) * p.xy;
  return vec4(p.x,-p.y,0.,1. - p.z * .12);
}
void main() {
  if (disc) {
    uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
    vec2 surface = rotate(-.5) * (uv * 2. - 1.);
    gl_Position = project(vec3(surface.x, surface.y / .64, 0.));
    light = vec3(0.);
    return;
  }
  uv = vec2(0.);
  uint seed = uint(gl_VertexID) + 335u;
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
  // Triangulum's two broad logarithmic arms with thin, braided strands
  // of young stars, older diffuse stars and a puffier central bulge.
  // Same pitch and phase as the original two arms, in clip-space radii.
  float winding = log(1.25*r + .023) / .33 + 2.4*PI;
  float lane = floor(random(seed) * 9.) - 4.;
  float strand = lane * .046 + .042 * sin(25. * r + lane * 1.6 + arm);
  float width = pop < .25 ? 2.5 : (pop < .63 ? .55 : .12);
  float az = winding + arm + strand + width * spread;
  az += .085 * sin(17.*r + arm) + .025 * sin(49.*r + lane);
  float z = lift * (.039 + .07 * exp(-r * 13.) + .12 * step(pop,.25));
  if (ribbon) {
    // Fine filaments peel away from the arms and weave above and below them.
    float twist = 14.*r - .43*time + arm + lane*.16;
    az = winding + .42 + arm + .044*lane + .13*sin(twist) + .009*spread;
    z = .047*sin(twist + 1.4) + .004*lift;
  }
  if (core) {
    az = phase;
    z = lift * (.016 + .58*r);
  }
  // Sample before scattering so a grain keeps its local color in flight.
  vec2 site = portrait(rotate(az) * vec2(r,0.)) * .5 + .5;
  vec3 gas = textureLod(atlas, site, 2.).rgb;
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
  gl_Position = project(p);
  float perspective = 1. / gl_Position.w;
  vec2 pos = gl_Position.xy * perspective;
  float edge = 1. - smoothstep(.79,.985,max(abs(pos.x),abs(pos.y)));
  float fade = 1. - smoothstep(.68,.96,r);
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
  color = mix(color, vec3(.86,1.,1.), .74*jewel + .25*crest);
  color = mix(vec3(1.,.61,.22),color,smoothstep(.055,.16,r));
  if (ribbon) knot *= 1.7;
  // A sparse population of larger grains carries soft halos.
  float beacon = smoothstep(.998,1.,grain);
  gl_PointSize *= 1. + 2.1 * beacon;
  knot *= 1. - .59 * beacon;
  float emission = smoothstep(.04,.65,gas.b);
  color = mix(color, gas / max(.12,max(gas.r,gas.b)), .24);
  // Let the warm nucleus show through without clipping it to white.
  float glimmer = mix(1., .36 + .33*emission + .13*jewel, assembly);
  glimmer *= mix(1.,.27 + .73*smoothstep(.05,.17,r),assembly);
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

export function createTriangulum(makeCanvas: (w: number, h: number) => Surface, small: boolean, atlas: ImageBitmap) {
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
    console.warn('M33 particle shader unavailable', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  const map = gl.createTexture();
  if (!map) return;
  gl.bindTexture(gl.TEXTURE_2D, map);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
  gl.generateMipmap(gl.TEXTURE_2D);
  if (gl.getError() !== gl.NO_ERROR) return;
  gl.uniform1i(gl.getUniformLocation(program, 'atlas'), 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.uniform1f(gl.getUniformLocation(program, 'resolution'), side);
  gl.uniform1f(gl.getUniformLocation(program, 'density'), small ? 1.16 : .79);
  const time = gl.getUniformLocation(program, 'time');
  const progress = gl.getUniformLocation(program, 'travel');
  const assembly = gl.getUniformLocation(program, 'assembly');
  const disc = gl.getUniformLocation(program, 'disc');
  return (seconds: number, travel: number, bound: number) => {
    if (gl.isContextLost()) return;
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(time, seconds);
    gl.uniform1f(progress, travel);
    gl.uniform1f(assembly, bound);
    if (bound > 0) {
      gl.uniform1i(disc, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.uniform1i(disc, 0);
    gl.drawArrays(gl.POINTS, 0, small ? 54000 : 105000);
    return surface;
  };
}
