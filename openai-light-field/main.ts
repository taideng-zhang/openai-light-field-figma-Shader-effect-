import { defineProperties } from "figma:shaders"

export default function Effect() {}

export function setup(device, frame) {
  var wgsl = `diagnostic(off,derivative_uniformity);

struct Uniforms {
  u0: vec4f, // widthPt, heightPt, aspect, frameScale
  u1: vec4f, // structureId, focusX, focusY, angleCos
  u2: vec4f, // softness, lightGlow, grain, angleSin
  u3: vec4f, // seedNorm, toneMode, seedF, isSrgbTarget
  c0: vec4f, // primary OKLab (L, a, b, 1)
  c1: vec4f, // secondary OKLab
  c2: vec4f, // accent OKLab
  c3: vec4f, // highlight crest OKLab
};

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

struct VsIn {
  @location(0) pos: vec2f,
  @location(1) uv: vec2f,
};

struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};

@vertex fn vs_main(in: VsIn) -> VsOut {
  var out: VsOut;
  out.position = vec4f(in.pos, 0.0, 1.0);
  out.uv = in.uv;
  return out;
}

fn hash21(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn valueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i + vec2f(0.0, 0.0));
  let b = hash21(i + vec2f(1.0, 0.0));
  let c = hash21(i + vec2f(0.0, 1.0));
  let d = hash21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm(p: vec2f) -> f32 {
  var val = 0.0;
  var amp = 0.52;
  var freq = 1.0;
  let rot = mat2x2f(vec2f(0.80, 0.60), vec2f(-0.60, 0.80));
  var q = p;
  for (var i = 0; i < 4; i = i + 1) {
    val += amp * valueNoise(q * freq);
    q = rot * q + vec2f(1.7, 2.3);
    freq *= 2.02;
    amp *= 0.48;
  }
  return val;
}

fn rotatePrecomp(p: vec2f, ca: f32, sa: f32) -> vec2f {
  return vec2f(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
}

fn oklabToLinear(lab: vec3f) -> vec3f {
  let l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  let m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  let s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;

  let l = l_ * l_ * l_;
  let m = m_ * m_ * m_;
  let s = s_ * s_ * s_;

  let r =  4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  let g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  let b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return vec3f(r, g, b);
}

// Fully continuous (no hard epsilon branch) luminance-preserving projection into linear sRGB [0, 1].
// Eliminates both pure-blue binary-search jumps and saturated-yellow threshold discontinuities.
fn mapOklabToLinearSafe(lab: vec3f) -> vec3f {
  let rgb = oklabToLinear(lab);
  let lumY = clamp(dot(rgb, vec3f(0.2126729, 0.7151522, 0.0721750)), 0.0, 1.0);
  let dr = rgb.r - lumY;
  let dg = rgb.g - lumY;
  let db = rgb.b - lumY;
  let denomEps = 0.000001;
  var s = 1.0;
  if (rgb.r < 0.0) { s = min(s, -lumY / min(dr, -denomEps)); }
  if (rgb.g < 0.0) { s = min(s, -lumY / min(dg, -denomEps)); }
  if (rgb.b < 0.0) { s = min(s, -lumY / min(db, -denomEps)); }
  if (rgb.r > 1.0) { s = min(s, (1.0 - lumY) / max(dr, denomEps)); }
  if (rgb.g > 1.0) { s = min(s, (1.0 - lumY) / max(dg, denomEps)); }
  if (rgb.b > 1.0) { s = min(s, (1.0 - lumY) / max(db, denomEps)); }
  return clamp(vec3f(lumY) + vec3f(dr, dg, db) * clamp(s, 0.0, 1.0), vec3f(0.0), vec3f(1.0));
}

fn linearToSrgb(lin: vec3f) -> vec3f {
  let c = clamp(lin, vec3f(0.0), vec3f(1.0));
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

fn srgbToLinear(srgb: vec3f) -> vec3f {
  let c = clamp(srgb, vec3f(0.0), vec3f(1.0));
  let lo = c / 12.92;
  let hi = pow(max((c + 0.055) / 1.055, vec3f(0.0)), vec3f(2.4));
  return select(hi, lo, c <= vec3f(0.04045));
}

fn blendSoft(base: vec3f, top: vec3f, w: f32) -> vec3f {
  return mix(base, top, clamp(w, 0.0, 1.0));
}

fn blendHighlight(base: vec3f, hiCol: vec3f, w: f32) -> vec3f {
  let amt = clamp(w, 0.0, 1.0);
  let blended = mix(base, hiCol, amt);
  return vec3f(max(base.x, blended.x), blended.y, blended.z);
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let widthPt = uniforms.u0.x;
  let heightPt = uniforms.u0.y;
  let aspect = uniforms.u0.z;
  let frameScale = uniforms.u0.w;

  let structureId = i32(uniforms.u1.x + 0.5);
  let focusUv = uniforms.u1.yz;
  let angleCos = uniforms.u1.w;

  let softness = uniforms.u2.x;
  let lightGlow = uniforms.u2.y;
  let grainAmt = uniforms.u2.z;
  let angleSin = uniforms.u2.w;

  let seedNorm = uniforms.u3.x;
  let toneMode = i32(uniforms.u3.y + 0.5);
  let seedF = uniforms.u3.z;
  let isSrgbTarget = i32(uniforms.u3.w + 0.5);

  let c0 = uniforms.c0.xyz;
  let c1 = uniforms.c1.xyz;
  let c2 = uniforms.c2.xyz;
  let c3 = uniforms.c3.xyz;

  // Frame-centered vs Light-Focus-centered rotated coordinates
  let centeredCoord = (uv - vec2f(0.5)) * vec2f(aspect, 1.0) / frameScale;
  let focusOffsetCoord = (uv - focusUv) * vec2f(aspect, 1.0) / frameScale;
  let seedB = fract(seedNorm * 1.618 + 0.23);
  let seedOffset = vec2f(seedF * 0.91, seedF * 1.37);

  let centeredRot = rotatePrecomp(centeredCoord, angleCos, angleSin);
  let focusRot = rotatePrecomp(focusOffsetCoord, angleCos, angleSin);

  // Subtle organic domain warp so gradients feel fluid, never rigid CAD shapes
  let warpAmp = mix(0.03, 0.18, softness);
  let nA = fbm(centeredRot * 1.15 + seedOffset);
  let nB = fbm(centeredRot * 1.35 - seedOffset.yx * 0.7 + vec2f(nA * 0.9, 0.0));
  let warpedCoord = centeredRot + (vec2f(nA, nB) - vec2f(0.5)) * warpAmp * 1.65;

  var col = c0;

  if (structureId == 0) {
    // Soft Fog: silky multi-field OKLab gradient with delicate sheen
    let gradT = smoothstep(-0.82, 0.84, warpedCoord.x * (0.72 + seedNorm * 0.36) + warpedCoord.y * (0.28 + seedB * 0.34) + (nB - 0.5) * 0.32);
    col = blendSoft(c0, c1, gradT);

    let lobe1Off = vec2f(0.10 + (seedNorm - 0.5) * 0.28, -0.05 + (seedB - 0.5) * 0.24);
    let lobe1 = exp(-dot(focusRot + lobe1Off, focusRot + lobe1Off) * mix(1.55, 0.82, softness));
    let lobe2Pos = vec2f(0.42 + (seedNorm - 0.5) * 0.46, 0.34 + (seedB - 0.5) * 0.40);
    let lobe2 = exp(-dot(warpedCoord - lobe2Pos, warpedCoord - lobe2Pos) * mix(1.9, 1.05, softness));
    col = blendSoft(col, c2, lobe2 * (0.48 + 0.24 * nA));

    let ribbonEdge = smoothstep(0.0, mix(0.28, 0.72, softness), abs(focusRot.y * 0.85 + focusRot.x * 0.35 - (0.08 + seedNorm * 0.22) * sin(focusRot.x * 1.6 + seedNorm * 6.283)));
    let ribbon = (1.0 - ribbonEdge) * (0.35 + 0.65 * lobe1);
    let fogGlowW = 1.0 - exp(-(lobe1 * 0.38 + ribbon * 0.44) * lightGlow * 1.15);
    col = blendHighlight(col, c3, fogGlowW);

    let veil = smoothstep(0.15, -0.82, warpedCoord.x * 0.55 - warpedCoord.y * 0.75 + (nA - 0.5) * 0.22);
    col = vec3f(col.x - veil * select(0.025, 0.045, toneMode == 2), col.y, col.z);
  } else if (structureId == 1) {
    // Glass Fold: color planes stay anchored to warpedCoord so Light Focus only shifts sheen & rim
    let edgeFeather = mix(0.012, 0.22, softness * softness);
    let foldPos = (0.10 + seedNorm * 0.10) * sin(warpedCoord.y * (1.4 + seedB * 0.9) + seedNorm * 5.0) + (warpedCoord.x - 0.02 - (seedNorm - 0.5) * 0.28);
    let paneMask = smoothstep(-edgeFeather, edgeFeather, foldPos);
    let paneBase = blendSoft(c0, c1, smoothstep(-0.82, 0.82, warpedCoord.x * 0.55 - warpedCoord.y * 0.85 + 0.14 * nA));
    let paneTop = blendSoft(c1, c2, smoothstep(-0.58, 0.88, warpedCoord.y * 0.75 + warpedCoord.x * 0.35 + 0.18 * (nB - 0.5)));
    col = blendSoft(paneBase, paneTop, paneMask);

    let secondEdge = smoothstep(-edgeFeather * 1.8 - 0.04, edgeFeather * 1.8 + 0.04, (warpedCoord.x * 0.62 + warpedCoord.y * 0.78) - (0.08 + seedB * 0.24) + 0.10 * (nA - 0.5));
    col = blendSoft(col, c2, secondEdge * 0.36);

    let rimW = max(edgeFeather * 1.4, 0.032);
    let rimRatio = foldPos / rimW;
    let rimFocusFade = smoothstep(1.35, 0.0, length(focusRot * vec2f(0.75, 1.0)));
    let rim = exp(-(rimRatio * rimRatio)) * (0.42 + 0.58 * rimFocusFade);
    let broadWash = exp(-dot(focusRot, focusRot) * mix(1.65, 0.90, softness));
    let foldGlowW = 1.0 - exp(-(rim * 0.56 + broadWash * 0.38) * lightGlow * 1.15);
    col = blendHighlight(col, c3, foldGlowW);

    let underShadow = (1.0 - paneMask) * exp(-max(0.0, -foldPos) * 4.5) * 0.045;
    col = vec3f(col.x - underShadow, col.y, col.z);
  } else if (structureId == 2) {
    // Caustic Arc: sweeping luminous curved lens highlight & soft depth wash
    let baseT = smoothstep(-0.82, 0.85, warpedCoord.x * 0.75 + warpedCoord.y * 0.55 + (nA - 0.5) * 0.22);
    col = blendSoft(c0, c1, baseT);

    let cornerMask = smoothstep(-0.22, 0.88, warpedCoord.x * 0.65 - warpedCoord.y * 0.80);
    col = blendSoft(col, c2, cornerMask * (0.68 + 0.16 * nB));

    let arcCenter = vec2f(-0.68 - 0.28 * (seedNorm - 0.5), 0.10 + (seedB - 0.5) * 0.22);
    let arcRadius = 0.70 + 0.28 * seedNorm;
    let dArc = abs(length(focusRot - arcCenter) - arcRadius);
    let arcWidth = mix(0.055, 0.21, softness);
    let arcR1 = dArc / arcWidth;
    let arcR2 = dArc / (arcWidth * 2.6);
    let arcCore = exp(-(arcR1 * arcR1));
    let arcHalo = exp(-(arcR2 * arcR2));

    let sweepFade = smoothstep(1.20, 0.08, abs(focusRot.y));
    let softArch = exp(-dot(focusRot * vec2f(0.95, 1.35), focusRot * vec2f(0.95, 1.35)) * mix(1.55, 0.90, softness));
    let arcGlowEnergy = (arcCore * 0.58 * sweepFade + arcHalo * 0.28 * sweepFade + softArch * 0.22) * lightGlow;
    let arcGlowW = 1.0 - exp(-arcGlowEnergy * 1.25);
    col = blendHighlight(col, c3, arcGlowW);
  } else {
    // Light Rays: airy fanned & layered diagonal beams
    let band1 = smoothstep(-0.85, 0.80, warpedCoord.y * 0.95 + warpedCoord.x * 0.32 + (nA - 0.5) * 0.24);
    col = blendSoft(c0, c1, band1);

    let fanCoord = warpedCoord.y + warpedCoord.x * (0.38 * (seedNorm - 0.5));
    let beamPos1 = fanCoord + 0.10 + seedNorm * 0.20;
    let beamPos2 = fanCoord - 0.22 + seedB * 0.18 + 0.06 * sin(warpedCoord.x * 2.1 + seedF);
    let beamPos3 = focusRot.y * 0.92 + focusRot.x * 0.18;

    let bw1 = mix(0.075, 0.21, softness);
    let bw2 = mix(0.048, 0.16, softness);

    let bp1 = beamPos1 / bw1;
    let bp2 = beamPos2 / bw2;
    let bp3 = beamPos3 / (bw1 * 1.4);
    let r1 = exp(-(bp1 * bp1));
    let r2 = exp(-(bp2 * bp2)) * 0.72;
    let r3 = exp(-(bp3 * bp3)) * 0.68;

    let raysEnergy = clamp(r1 + r2 * 0.65, 0.0, 1.0);
    col = blendSoft(col, c2, raysEnergy * 0.78);

    let crestFade = smoothstep(-0.92, 0.55, -focusRot.x * 0.75 + 0.25);
    let rayBloom = (r3 * (0.45 + 0.55 * crestFade) + r2 * 0.38) * lightGlow;
    let rayGlowW = 1.0 - exp(-rayBloom * 1.15);
    col = blendHighlight(col, c3, rayGlowW);
  }

  let edgeDist = length((uv - vec2f(0.5)) * vec2f(aspect / frameScale, 1.0 / frameScale));
  let microGlow = exp(-edgeDist * edgeDist * 0.9) * lightGlow * 0.038;
  col = vec3f(clamp(col.x + microGlow, 0.06, 0.985), col.y, col.z);

  let lin = mapOklabToLinearSafe(col);
  var srgb = linearToSrgb(lin);

  // Render-scale-aware fine matte film grain (triangular PDF avoids 8-bit banding even at Grain = 0)
  let ptPos = uv * vec2f(widthPt, heightPt);
  let gCell = floor(ptPos * 0.92);
  let gr1 = hash21(gCell + vec2f(seedF * 13.7, 4.1));
  let gr2 = hash21(gCell + vec2f(7.3, seedF * 9.3 + 21.7));
  let triNoise = gr1 + gr2 - 1.0;

  let grainStrength = 0.004 + grainAmt * 0.052;
  let lum = dot(srgb, vec3f(0.299, 0.587, 0.114));
  let grainMask = mix(0.65, 1.0, 1.0 - abs(lum * 2.0 - 1.0) * 0.55);
  srgb = clamp(srgb + vec3f(triNoise * grainStrength * grainMask), vec3f(0.0), vec3f(1.0));

  let finalRgb = select(srgb, srgbToLinear(srgb), isSrgbTarget == 1);
  return vec4f(finalRgb, 1.0);
}
`

  frame.state.module = device.createShaderModule({ code: wgsl })
  frame.state.pipeline = null
  frame.state.pipelineFormat = null
  frame.state.bindGroup = null

  frame.state.quad = device.createBuffer({
    size: 6 * 4 * 4,
    usage: GPUBufferUsage.VERTEX,
    mappedAtCreation: true,
  })
  new Float32Array(frame.state.quad.getMappedRange()).set([
    -1, -1, 0, 1,
     1, -1, 1, 1,
    -1,  1, 0, 0,
    -1,  1, 0, 0,
     1, -1, 1, 1,
     1,  1, 1, 0,
  ])
  frame.state.quad.unmap()

  frame.state.uniforms = device.createBuffer({
    size: 128,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  frame.state.uniformData = new Float32Array(32)
}

export function render(device, frame) {
  function num(val, fallback) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback
    return val
  }
  function clampRange(x, lo, hi) {
    return x < lo ? lo : x > hi ? hi : x
  }
  function clamp01(x) {
    return clampRange(x, 0, 1)
  }
  function intEnum(val, lo, hi, fallback) {
    return Math.round(clampRange(num(val, fallback), lo, hi))
  }
  function srgbToLinear(c) {
    var v = clamp01(c)
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  function rgbToOklab(r, g, b) {
    var lr = srgbToLinear(r)
    var lg = srgbToLinear(g)
    var lb = srgbToLinear(b)
    var l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
    var m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
    var s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ]
  }
  function oklchToOklab(L, C, hDeg) {
    var h = hDeg * (Math.PI / 180)
    return [L, C * Math.cos(h), C * Math.sin(h)]
  }
  function seeded(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453123
    return x - Math.floor(x)
  }
  function hexToRgb(hex) {
    return [
      ((hex >> 16) & 255) / 255,
      ((hex >> 8) & 255) / 255,
      (hex & 255) / 255,
    ]
  }
  function colorFromParam(c, fallbackHex) {
    var fb = hexToRgb(fallbackHex)
    if (!c || typeof c !== 'object') return fb
    return [num(c.r, fb[0]), num(c.g, fb[1]), num(c.b, fb[2])]
  }
  function adjustTone(lab, toneMode, isHighlight, roleIndex) {
    if (toneMode === 0) return lab
    var L = lab[0]
    var a = lab[1]
    var b = lab[2]
    var C = Math.sqrt(a * a + b * b)
    var h = Math.atan2(b, a)
    if (toneMode === 1) {
      C = Math.min(0.26, C * (isHighlight ? 1.05 : 1.32))
      L = isHighlight ? Math.min(0.97, L + 0.02) : clampRange(L - 0.035, 0.45, 0.90)
    } else if (toneMode === 2) {
      var targets = [
        [0.26, 0.16, 0.18, 1.12],
        [0.34, 0.18, 0.21, 1.24],
        [0.46, 0.18, 0.22, 1.25],
        [0.72, 0.16, 0.16, 0.88],
      ]
      var cfg = targets[roleIndex]
      L = cfg[0] + L * cfg[1]
      C = Math.min(cfg[2], C * cfg[3])
    }
    return [L, C * Math.cos(h), C * Math.sin(h)]
  }
  function rgbRoleToLab(rgb, toneMode, roleIndex) {
    return adjustTone(rgbToOklab(rgb[0], rgb[1], rgb[2]), toneMode, roleIndex === 3, roleIndex)
  }
  function sampleGradientRgb(stops, pos) {
    var fallback = [hexToRgb(0xFFA8B6), hexToRgb(0xC084FC), hexToRgb(0xA8D8FF)]
    if (!stops || stops.length === 0) return fallback[Math.round(pos * 2)] || fallback[0]
    var clean: Array<{ p: number; c: number[] }> = []
    for (var i = 0; i < stops.length; i = i + 1) {
      var st = stops[i]
      if (!st || !st.color) continue
      clean.push({
        p: clamp01(num(st.position, i / Math.max(1, stops.length - 1))),
        c: [num(st.color.r, 1), num(st.color.g, 1), num(st.color.b, 1)],
      })
    }
    if (clean.length === 0) return fallback[0]
    clean.sort(function (x, y) { return x.p - y.p })
    if (pos <= clean[0].p) return clean[0].c
    var last = clean[clean.length - 1]
    if (pos >= last.p) return last.c
    for (var j = 0; j < clean.length - 1; j = j + 1) {
      var left = clean[j]
      var right = clean[j + 1]
      if (pos >= left.p && pos <= right.p) {
        var span = right.p - left.p
        var f = span > 0.00001 ? (pos - left.p) / span : 0
        return [
          left.c[0] + (right.c[0] - left.c[0]) * f,
          left.c[1] + (right.c[1] - left.c[1]) * f,
          left.c[2] + (right.c[2] - left.c[2]) * f,
        ]
      }
    }
    return last.c
  }
  function resolvePalette(paletteIdx, toneMode, seed, customColors) {
    var curated = [
      { colors: [0xFFAFA2, 0xF3A6DC, 0xBC84F7, 0xFFE8E4], structure: 0 }, // 0: Coral Lavender
      { colors: [0x6A82FF, 0x8EA0FF, 0xCFAFFF, 0xEAE2FF], structure: 0 }, // 1: Periwinkle Glow
      { colors: [0xBE74F9, 0x8FB0FF, 0xD3B4FF, 0xF0F1FF], structure: 1 }, // 2: Violet Sky
      { colors: [0x2EB886, 0x45C3A8, 0x73D28B, 0xDCFAF1], structure: 1 }, // 3: Emerald Mint
      { colors: [0x7E8CFF, 0xA8D2FF, 0x2BC3EB, 0xF1F5FF], structure: 2 }, // 4: Cobalt Beam
      { colors: [0xFF7D5C, 0xFFA574, 0xFFCEA2, 0xFFF1DD], structure: 2 }, // 5: Warm Apricot
      { colors: [0x74DBFA, 0x5CE2D2, 0xBEF556, 0xECFFB8], structure: 3 }, // 6: Lime Cyan
      { colors: [0x50C6F5, 0x26BDD1, 0x84EED5, 0xE7FFBE], structure: 3 }, // 7: Aqua Horizon
    ]
    if (paletteIdx >= 0 && paletteIdx < curated.length) {
      var entry = curated[paletteIdx]
      return {
        roles: [
          rgbRoleToLab(hexToRgb(entry.colors[0]), toneMode, 0),
          rgbRoleToLab(hexToRgb(entry.colors[1]), toneMode, 1),
          rgbRoleToLab(hexToRgb(entry.colors[2]), toneMode, 2),
          rgbRoleToLab(hexToRgb(entry.colors[3]), toneMode, 3),
        ],
        recommendedStructure: entry.structure,
      }
    }
    if (paletteIdx === 8) {
      var baseHue = (seeded(seed * 3.17 + 2.1) * 360) % 360
      var stepMode = Math.floor(seeded(seed * 5.41 + 8.3) * 3)
      var hDir = seeded(seed * 2.13 + 0.7) > 0.5 ? 1 : -1
      var offsets = [[42, 86], [68, -46], [32, 112]][stepMode]
      var d1 = offsets[0] * hDir
      var d2 = offsets[1] * hDir
      var baseC = 0.125 + seeded(seed * 7.1 + 1.5) * 0.045
      return {
        roles: [
          adjustTone(oklchToOklab(0.76 + seeded(seed + 4.1) * 0.06, baseC, baseHue), toneMode, false, 0),
          adjustTone(oklchToOklab(0.81 + seeded(seed + 6.2) * 0.05, baseC * 0.92, (baseHue + d1 + 360) % 360), toneMode, false, 1),
          adjustTone(oklchToOklab(0.84 + seeded(seed + 9.4) * 0.05, baseC * 0.85, (baseHue + d2 + 360) % 360), toneMode, false, 2),
          adjustTone(oklchToOklab(0.955, Math.max(0.025, baseC * 0.28), (baseHue + d1 * 0.45 + 360) % 360), toneMode, true, 3),
        ],
        recommendedStructure: Math.floor(seeded(seed * 4.73 + 3.1) * 4) % 4,
      }
    }
    // Custom (paletteIdx === 9)
    var colors = customColors || {}
    var rgb0 = colorFromParam(colors.a, 0xFFA8B6)
    var rgb1 = colorFromParam(colors.b, 0xC084FC)
    var rgb2 = colorFromParam(colors.c, 0xA8D8FF)
    if (!colors.a && !colors.b && !colors.c && colors.legacyGradient) {
      var stops = colors.legacyGradient.stops
      rgb0 = sampleGradientRgb(stops, 0.0)
      rgb1 = sampleGradientRgb(stops, 0.5)
      rgb2 = sampleGradientRgb(stops, 1.0)
    }
    var lab0 = rgbRoleToLab(rgb0, toneMode, 0)
    var lab1 = rgbRoleToLab(rgb1, toneMode, 1)
    var lab2 = rgbRoleToLab(rgb2, toneMode, 2)
    var avgA = (lab0[1] + lab1[1] + lab2[1]) / 3
    var avgB = (lab0[2] + lab1[2] + lab2[2]) / 3
    var lab3 = adjustTone([0.955, avgA * 0.26, avgB * 0.26], toneMode, true, 3)
    return {
      roles: [lab0, lab1, lab2, lab3],
      recommendedStructure: Math.floor(seeded(seed * 4.73 + 3.1) * 4) % 4,
    }
  }
  function normalizeInputs(raw) {
    var p = raw || {}
    var focus = p.lightFocus || {}
    return {
      palette: intEnum(p.palette, 0, 9, 0),
      toneMode: intEnum(p.toneMode, 0, 2, 0),
      seed: Math.round(clampRange(num(p.seed, num(p.variation, 7)), 0, 100)),
      structure: intEnum(p.structure, 0, 4, 0),
      focusX: clampRange(num(focus.x, 38) / 100, 0, 1),
      focusY: clampRange(num(focus.y, 35) / 100, 0, 1),
      angleDeg: clampRange(num(p.angle, -32), -180, 180),
      softness: clamp01(num(p.softness, 0.58)),
      lightGlow: clamp01(num(p.lightGlow, 0.52)),
      grain: clamp01(num(p.grain, 0.28)),
      customA: p.customA,
      customB: p.customB,
      customC: p.customC,
      customGradient: p.customGradient,
    }
  }
  function ensurePipelineAndBindGroup(outputFormat) {
    if (frame.state.pipeline == null || frame.state.pipelineFormat !== outputFormat) {
      frame.state.pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: frame.state.module,
          entryPoint: 'vs_main',
          buffers: [{
            arrayStride: 16,
            attributes: [
              { shaderLocation: 0, format: 'float32x2', offset: 0 },
              { shaderLocation: 1, format: 'float32x2', offset: 8 },
            ],
          }],
        },
        fragment: {
          module: frame.state.module,
          entryPoint: 'fs_main',
          targets: [{ format: outputFormat }],
        },
        primitive: { topology: 'triangle-list' },
      })
      frame.state.pipelineFormat = outputFormat
      frame.state.bindGroup = device.createBindGroup({
        layout: frame.state.pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: frame.state.uniforms } }],
      })
    }
  }

  var inputs = normalizeInputs(frame.params)
  var palette = resolvePalette(inputs.palette, inputs.toneMode, inputs.seed, {
    a: inputs.customA,
    b: inputs.customB,
    c: inputs.customC,
    legacyGradient: inputs.customGradient,
  })
  var resolvedStructure = inputs.structure === 0 ? palette.recommendedStructure : inputs.structure - 1
  var angleJitter = inputs.structure === 0 ? (seeded(inputs.seed * 1.9 + 5.5) - 0.5) * 18 : 0
  var angleRad = (inputs.angleDeg + angleJitter) * (Math.PI / 180)
  var seedNorm = seeded(inputs.seed + 1.37)

  var renderScale = Math.max(0.01, num(frame.renderScale, 1))
  var widthPt = frame.output.width / renderScale
  var heightPt = frame.output.height / renderScale
  var aspect = heightPt > 0 ? widthPt / heightPt : 1
  var frameScale = clampRange(Math.sqrt(Math.max(aspect, 0.25)), 0.72, 1.55)

  var outputFormat = String(frame.output.format || '')
  var isSrgbTarget = outputFormat.toLowerCase().indexOf('srgb') !== -1 ? 1 : 0

  var u = frame.state.uniformData
  var r = palette.roles
  u[0] = widthPt; u[1] = heightPt; u[2] = aspect; u[3] = frameScale
  u[4] = resolvedStructure; u[5] = inputs.focusX; u[6] = inputs.focusY; u[7] = Math.cos(angleRad)
  u[8] = inputs.softness; u[9] = inputs.lightGlow; u[10] = inputs.grain; u[11] = Math.sin(angleRad)
  u[12] = seedNorm; u[13] = inputs.toneMode; u[14] = inputs.seed; u[15] = isSrgbTarget
  u[16] = r[0][0]; u[17] = r[0][1]; u[18] = r[0][2]; u[19] = 1
  u[20] = r[1][0]; u[21] = r[1][1]; u[22] = r[1][2]; u[23] = 1
  u[24] = r[2][0]; u[25] = r[2][1]; u[26] = r[2][2]; u[27] = 1
  u[28] = r[3][0]; u[29] = r[3][1]; u[30] = r[3][2]; u[31] = 1
  device.queue.writeBuffer(frame.state.uniforms, 0, u)

  ensurePipelineAndBindGroup(outputFormat)

  var encoder = device.createCommandEncoder()
  var pass = encoder.beginRenderPass({
    colorAttachments: [{
      view: frame.output.createView(),
      loadOp: 'clear',
      clearValue: { r: 0, g: 0, b: 0, a: 0 },
      storeOp: 'store',
    }],
  })
  pass.setPipeline(frame.state.pipeline)
  pass.setBindGroup(0, frame.state.bindGroup)
  pass.setVertexBuffer(0, frame.state.quad)
  pass.draw(6)
  pass.end()
  device.queue.submit([encoder.finish()])
}

defineProperties(Effect, {
  palette: {
    type: 'number',
    label: 'Palette',
    control: 'select',
    defaultValue: 0,
    options: [
      { label: 'Coral Lavender', value: 0 },
      { label: 'Periwinkle Glow', value: 1 },
      { label: 'Violet Sky', value: 2 },
      { label: 'Emerald Mint', value: 3 },
      { label: 'Cobalt Beam', value: 4 },
      { label: 'Warm Apricot', value: 5 },
      { label: 'Lime Cyan', value: 6 },
      { label: 'Aqua Horizon', value: 7 },
      { label: 'Random (OKLCH)', value: 8 },
      { label: 'Custom', value: 9 },
    ],
  },
  customA: {
    type: 'color',
    label: 'Custom A',
    defaultValue: { r: 1.0, g: 0.6588, b: 0.7137, a: 1 },
  },
  customB: {
    type: 'color',
    label: 'Custom B',
    defaultValue: { r: 0.7529, g: 0.5176, b: 0.9882, a: 1 },
  },
  customC: {
    type: 'color',
    label: 'Custom C',
    defaultValue: { r: 0.6588, g: 0.8471, b: 1.0, a: 1 },
  },
  seed: {
    type: 'number',
    label: 'Seed',
    control: 'slider',
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 7,
  },
  toneMode: {
    type: 'number',
    label: 'Tone',
    control: 'select',
    defaultValue: 0,
    options: [
      { label: 'Airy Pastel', value: 0 },
      { label: 'Vivid Glow', value: 1 },
      { label: 'Soft Deep', value: 2 },
    ],
  },
  structure: {
    type: 'number',
    label: 'Structure',
    control: 'select',
    defaultValue: 0,
    options: [
      { label: 'Auto', value: 0 },
      { label: 'Soft Fog', value: 1 },
      { label: 'Glass Fold', value: 2 },
      { label: 'Caustic Arc', value: 3 },
      { label: 'Light Rays', value: 4 },
    ],
  },
  angle: {
    type: 'number',
    label: 'Angle',
    control: 'slider',
    min: -180,
    max: 180,
    step: 1,
    unit: '°',
    defaultValue: -32,
  },
  lightFocus: {
    type: 'point',
    label: 'Light Focus',
    mode: 'canvas_and_ui',
    unit: '%',
    defaultValue: { x: 38, y: 35 },
  },
  lightGlow: {
    type: 'number',
    label: 'Light Glow',
    control: 'slider',
    min: 0,
    max: 1,
    step: 0.01,
    defaultValue: 0.52,
  },
  softness: {
    type: 'number',
    label: 'Softness',
    control: 'slider',
    min: 0,
    max: 1,
    step: 0.01,
    defaultValue: 0.58,
  },
  grain: {
    type: 'number',
    label: 'Grain',
    control: 'slider',
    min: 0,
    max: 1,
    step: 0.01,
    defaultValue: 0.28,
  },
})
