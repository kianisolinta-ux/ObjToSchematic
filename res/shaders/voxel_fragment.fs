precision mediump float;

uniform bool u_ambientOcclusion;
uniform float u_globalAlpha;
uniform int u_colourFilterMode;
uniform bool u_unlitFlatMode;
uniform highp float u_voxelSize;
uniform int u_sceneLightCount;
uniform highp vec4 u_sceneLightPos[8];
uniform highp vec4 u_sceneLightDir[8];
uniform vec4 u_sceneLightColor[8];
uniform highp vec4 u_sceneLightParams[8];
uniform highp vec4 u_sceneLightShadowParams[8];
uniform highp mat4 u_sceneLightViewProj[8];
uniform sampler2D u_shadowAtlas;

varying float v_lighting;
varying vec4 v_occlusion;
varying vec2 v_texcoord;
varying vec4 v_colour;
varying highp vec3 v_voxelCentre;
varying float v_monoWhite;
varying highp vec3 v_worldPos;
varying vec3 v_worldNormal;
varying highp vec3 v_worldVoxelCentre;
varying vec3 v_voxelOutwardNormal;

vec3 delightColor(vec3 c) {
  vec3 cr = clamp(c, 0.0, 1.0);
  float luma = dot(cr, vec3(0.2126, 0.7152, 0.0722));
  float maxCh = max(cr.r, max(cr.g, cr.b));

  float shadowZone = smoothstep(0.45, 0.03, luma) * smoothstep(0.0, 0.04, maxCh);
  float highZone = smoothstep(0.58, 0.98, luma);

  float flatLuma = mix(luma, max(luma, 0.34 + luma * 0.45), shadowZone * 0.72);
  flatLuma = mix(flatLuma, 0.62 + (luma - 0.62) * 0.36, highZone * 0.85);

  float chromaBoost = 1.0 + 0.45 * highZone + 0.40 * shadowZone;
  vec3 delta = (cr - vec3(luma)) * chromaBoost;
  return clamp(vec3(flatLuma) + delta, 0.0, 1.0);
}

highp float unpackShadowDepth(vec4 rgba) {
  const highp vec4 bitInv = vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0);
  return dot(rgba, bitInv);
}

float sampleShadowAtlas(
  int lightIdx,
  highp vec3 samplePos,
  float ndotlForBias,
  highp vec4 sParams,
  highp mat4 lightVP
) {
  if (sParams.x <= 0.001) {
    return 1.0;
  }
  highp vec4 clip = lightVP * vec4(samplePos, 1.0);
  if (clip.w <= 0.0001) {
    return 1.0;
  }
  highp vec3 proj = (clip.xyz / clip.w) * 0.5 + 0.5;
  if (proj.x <= 0.001 || proj.x >= 0.999 || proj.y <= 0.001 || proj.y >= 0.999 || proj.z <= 0.0 || proj.z >= 1.0) {
    return 1.0;
  }
  highp float bias = sParams.z * (1.0 + 1.5 * (1.0 - clamp(ndotlForBias, 0.0, 1.0)));

  highp float fIdx = float(lightIdx);
  highp float col = mod(fIdx, 4.0);
  highp float row = floor(fIdx / 4.0);
  highp float texel = 1.0 / 512.0;
  highp float radius = (0.35 + sParams.y * 2.4) * texel;

  float litSum = 0.0;
  for (int ox = -1; ox <= 1; ++ox) {
    for (int oy = -1; oy <= 1; ++oy) {
      highp vec2 tileUv = clamp(proj.xy + vec2(float(ox), float(oy)) * radius, vec2(0.002), vec2(0.998));
      highp vec2 atlasUv = vec2((col + tileUv.x) * 0.25, (row + tileUv.y) * 0.5);
      highp float stored = unpackShadowDepth(texture2D(u_shadowAtlas, atlasUv));
      litSum += (proj.z - bias) > stored ? 0.0 : 1.0;
    }
  }
  return mix(1.0, litSum / 9.0, clamp(sParams.x, 0.0, 1.0));
}

vec3 computeVoxelMonotoneSceneLighting(highp vec3 voxelCenterWorld, vec3 outwardNormal) {
  bool hasNorm = dot(outwardNormal, outwardNormal) > 0.01;
  vec3 surfNorm = hasNorm ? normalize(outwardNormal) : vec3(0.0, 1.0, 0.0);
  highp vec3 samplePos = hasNorm
    ? (voxelCenterWorld + surfNorm * (u_voxelSize * 0.55))
    : voxelCenterWorld;

  vec3 accum = vec3(0.26, 0.27, 0.30);
  for (int i = 0; i < 8; ++i) {
    if (i >= u_sceneLightCount) {
      break;
    }
    highp vec4 posType = u_sceneLightPos[i];
    highp vec4 dirCos = u_sceneLightDir[i];
    vec4 colInt = u_sceneLightColor[i];
    highp vec4 params = u_sceneLightParams[i];
    if (params.y < 0.5 || colInt.a <= 0.001) {
      continue;
    }
    int lType = int(posType.w + 0.5);
    highp vec3 toLight;
    float atten = 1.0;
    if (lType == 1) {
      toLight = normalize(-dirCos.xyz);
    } else {
      highp vec3 delta = posType.xyz - voxelCenterWorld;
      highp float dist = length(delta);
      toLight = dist > 0.0001 ? delta / dist : vec3(0.0, 1.0, 0.0);
      highp float range = max(params.x, 0.1);
      float ratio = clamp(1.0 - (dist / range), 0.0, 1.0);
      atten = (ratio * (0.35 + 0.65 * ratio)) / (1.0 + 0.08 * dist * dist);
      if (lType == 2) {
        highp float spotCos = dot(-toLight, normalize(dirCos.xyz));
        float outerCos = dirCos.w;
        float innerCos = mix(outerCos, 1.0, 0.45);
        atten *= smoothstep(outerCos, innerCos, spotCos);
      }
    }
    if (atten <= 0.0001) {
      continue;
    }
    float ndotl;
    float wrap;
    float biasNdotL;
    if (hasNorm) {
      float rawDot = dot(surfNorm, toLight);
      ndotl = max(rawDot, 0.0);
      wrap = max(rawDot * 0.72 + 0.28, 0.0) * 0.14;
      biasNdotL = ndotl;
    } else {
      ndotl = 0.72;
      wrap = 0.10;
      biasNdotL = 0.5;
    }
    float shadowVis = sampleShadowAtlas(
      i,
      samplePos,
      biasNdotL,
      u_sceneLightShadowParams[i],
      u_sceneLightViewProj[i]
    );
    accum += colInt.rgb * (colInt.a * (ndotl + wrap) * atten * shadowVis);
  }
  return accum / (vec3(1.0) + 0.22 * accum);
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

  vec3 baseAlbedo = u_unlitFlatMode ? delightColor(v_colour.rgb) : v_colour.rgb;
  vec3 lightFactor;
  if (u_sceneLightCount > 0) {
    lightFactor = computeVoxelMonotoneSceneLighting(v_worldVoxelCentre, v_voxelOutwardNormal) * g;
  } else if (u_unlitFlatMode) {
    lightFactor = vec3(g);
  } else {
    lightFactor = vec3(v_lighting * g);
  }

  vec3 litColour = baseAlbedo * lightFactor;
  vec3 finalColour = litColour;
  if (u_colourFilterMode == 1) {
    float luma = dot(litColour, vec3(0.2126, 0.7152, 0.0722));
    finalColour = vec3(luma);
  } else if (u_colourFilterMode == 2) {
    float bw = v_monoWhite >= 0.5 ? 1.0 : 0.0;
    vec3 monoAlbedo = mix(vec3(0.125), vec3(1.0), bw);
    float monoAO = u_sceneLightCount > 0 || u_unlitFlatMode ? g : v_lighting * g;
    finalColour = monoAlbedo * monoAO;
  }

  gl_FragColor = vec4(finalColour, 1.0);
}
