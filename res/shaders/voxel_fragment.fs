precision mediump float;

uniform bool u_ambientOcclusion;
uniform float u_globalAlpha;
uniform int u_colourFilterMode;
uniform sampler2D u_monoPatternTex;
uniform highp float u_monoTileSize;
uniform highp vec3 u_monoModelCenter;
uniform highp float u_monoModelScale;
uniform highp vec2 u_monoCosSin;
uniform float u_monoContrast;
uniform float u_monoBrightness;
uniform int u_monoProjection;
uniform bool u_monoUse3DNoise;

varying float v_lighting;
varying vec4 v_occlusion;
varying vec2 v_texcoord;
varying vec4 v_colour;
varying highp vec3 v_voxelCentre;

highp float voxelHash3(highp vec3 p) {
  highp vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}

float dither8x8(vec2 position, float alpha) {
  int x = int(mod(position.x, 8.0));
  int y = int(mod(position.y, 8.0));
  int index = x + y * 8;
  float limit = 0.0;

  if (x < 8) {
    if (index == 0) limit = 0.015625;
    if (index == 1) limit = 0.515625;
    if (index == 2) limit = 0.140625;
    if (index == 3) limit = 0.640625;
    if (index == 4) limit = 0.046875;
    if (index == 5) limit = 0.546875;
    if (index == 6) limit = 0.171875;
    if (index == 7) limit = 0.671875;
    if (index == 8) limit = 0.765625;
    if (index == 9) limit = 0.265625;
    if (index == 10) limit = 0.890625;
    if (index == 11) limit = 0.390625;
    if (index == 12) limit = 0.796875;
    if (index == 13) limit = 0.296875;
    if (index == 14) limit = 0.921875;
    if (index == 15) limit = 0.421875;
    if (index == 16) limit = 0.203125;
    if (index == 17) limit = 0.703125;
    if (index == 18) limit = 0.078125;
    if (index == 19) limit = 0.578125;
    if (index == 20) limit = 0.234375;
    if (index == 21) limit = 0.734375;
    if (index == 22) limit = 0.109375;
    if (index == 23) limit = 0.609375;
    if (index == 24) limit = 0.953125;
    if (index == 25) limit = 0.453125;
    if (index == 26) limit = 0.828125;
    if (index == 27) limit = 0.328125;
    if (index == 28) limit = 0.984375;
    if (index == 29) limit = 0.484375;
    if (index == 30) limit = 0.859375;
    if (index == 31) limit = 0.359375;
    if (index == 32) limit = 0.0625;
    if (index == 33) limit = 0.5625;
    if (index == 34) limit = 0.1875;
    if (index == 35) limit = 0.6875;
    if (index == 36) limit = 0.03125;
    if (index == 37) limit = 0.53125;
    if (index == 38) limit = 0.15625;
    if (index == 39) limit = 0.65625;
    if (index == 40) limit = 0.8125;
    if (index == 41) limit = 0.3125;
    if (index == 42) limit = 0.9375;
    if (index == 43) limit = 0.4375;
    if (index == 44) limit = 0.78125;
    if (index == 45) limit = 0.28125;
    if (index == 46) limit = 0.90625;
    if (index == 47) limit = 0.40625;
    if (index == 48) limit = 0.25;
    if (index == 49) limit = 0.75;
    if (index == 50) limit = 0.125;
    if (index == 51) limit = 0.625;
    if (index == 52) limit = 0.21875;
    if (index == 53) limit = 0.71875;
    if (index == 54) limit = 0.09375;
    if (index == 55) limit = 0.59375;
    if (index == 56) limit = 0.9999;
    if (index == 57) limit = 0.5;
    if (index == 58) limit = 0.875;
    if (index == 59) limit = 0.375;
    if (index == 60) limit = 0.96875;
    if (index == 61) limit = 0.46875;
    if (index == 62) limit = 0.84375;
    if (index == 63) limit = 0.34375;
  }

  return alpha < limit ? 0.0 : 1.0;
}

void main() {
  float u = v_texcoord.x;
  float v = v_texcoord.y;
  
  float g = 1.0;
  if (u_ambientOcclusion)
  {
    float a = v_occlusion.x;
    float b = v_occlusion.y;
    float c = v_occlusion.z;
    float d = v_occlusion.w;
    g = v*(u*b + (1.0-u)*d) + (1.0-v)*(u*a + (1.0-u)*c);
  }

  float alpha = dither8x8(gl_FragCoord.xy, v_colour.a);
  if (alpha < 0.5)
  {
    discard;
  }

  vec3 litColour = v_colour.rgb * (v_lighting * g);
  vec3 finalColour = litColour;
  if (u_colourFilterMode == 1) {
    float luma = dot(litColour, vec3(0.2126, 0.7152, 0.0722));
    finalColour = vec3(luma);
  } else if (u_colourFilterMode == 2) {
    highp vec3 voxelCoord = floor(v_voxelCentre + 0.5);
    float rawLuma = clamp(dot(v_colour.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    float luma = clamp((rawLuma - 0.5) * u_monoContrast + 0.5 + u_monoBrightness, 0.0, 1.0);
    float thresh = 0.5;
    if (u_monoUse3DNoise) {
      thresh = 0.02 + 0.96 * voxelHash3(voxelCoord + vec3(17.0, 31.0, 53.0));
    } else {
      highp vec3 p = (voxelCoord - u_monoModelCenter) / max(u_monoModelScale, 1.0);
      highp vec2 projUv = vec2(p.x, p.y);
      if (u_monoProjection == 0) {
        projUv = vec2(0.70710678 * (p.x - p.z), p.y + 0.40824829 * (p.x + p.z));
      } else if (u_monoProjection == 2) {
        projUv = vec2(p.x, p.z);
      } else if (u_monoProjection == 3) {
        projUv = vec2(p.z, p.y);
      }
      highp vec2 rotatedUv = vec2(
        projUv.x * u_monoCosSin.x - projUv.y * u_monoCosSin.y,
        projUv.x * u_monoCosSin.y + projUv.y * u_monoCosSin.x
      );
      highp vec2 patternUv = fract(rotatedUv / max(u_monoTileSize, 0.002) + 0.5);
      thresh = texture2D(u_monoPatternTex, patternUv).r;
    }
    float bw = luma <= 0.002 ? 0.0 : (luma >= 0.998 ? 1.0 : (luma > thresh ? 1.0 : 0.0));
    finalColour = vec3(bw);
  }

  gl_FragColor = vec4(finalColour, 1.0);
}
