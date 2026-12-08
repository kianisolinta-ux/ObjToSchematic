precision mediump float;

uniform vec3 u_lightWorldPos;
uniform vec3 u_cameraDir;

uniform sampler2D u_texture;
uniform sampler2D u_alpha;
uniform int u_alphaChannel;
uniform float u_alphaFactor;
uniform float u_alphaCutoff;
uniform vec4 u_tintColour;
uniform float u_fresnelExponent;
uniform float u_fresnelMix;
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
uniform highp float u_monoPatternScale;
uniform bool u_unlitFlatMode;
uniform float u_delightBrightness;
uniform int u_sceneLightCount;
uniform highp vec4 u_sceneLightPos[8];
uniform highp vec4 u_sceneLightDir[8];
uniform vec4 u_sceneLightColor[8];
uniform highp vec4 u_sceneLightParams[8];
uniform highp vec4 u_sceneLightShadowParams[8];
uniform highp mat4 u_sceneLightViewProj[8];
uniform sampler2D u_shadowAtlas;

varying vec2 v_texcoord;
varying vec3 v_normal;
varying vec4 v_colour;
varying highp vec3 v_modelPos;
varying vec3 v_modelNormal;

highp float monoHash3(highp vec3 p) {
  highp vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 delightColor(vec3 c, float brightnessOffset) {
  vec3 cr = clamp(c, 0.0, 1.0);
  float luma = dot(cr, vec3(0.2126, 0.7152, 0.0722));
  float maxCh = max(cr.r, max(cr.g, cr.b));

  float shadowZone = smoothstep(0.28, 0.02, luma) * smoothstep(0.0, 0.04, maxCh);
  float highZone = smoothstep(0.56, 0.98, luma);

  float flatLuma = mix(luma, max(luma, 0.26 + luma * 0.55), shadowZone * 0.65);
  flatLuma = mix(flatLuma, 0.56 + (luma - 0.56) * 0.38, highZone * 0.82);

  float chromaBoost = 1.0 + 0.38 * highZone + 0.32 * shadowZone;
  vec3 delta = (cr - vec3(luma)) * chromaBoost;
  vec3 res = clamp(vec3(flatLuma) + delta, 0.0, 1.0);

  float k = clamp(brightnessOffset, -0.75, 0.75);
  if (k < -0.0001) {
    float t = -k;
    res = clamp(pow(max(res, vec3(0.0)), vec3(1.0 + t * 0.6)) * (1.0 - t * 0.55), 0.0, 1.0);
  } else if (k > 0.0001) {
    float t = k;
    float darkMask = smoothstep(0.0, 0.004, max(res.r, max(res.g, res.b)));
    vec3 gammaUp = pow(max(res, vec3(0.0001)), vec3(1.0 / (1.0 + t * 1.1))) * darkMask;
    vec3 gainUp = min(vec3(1.0), res * (1.0 + t * 0.55));
    res = clamp(mix(gammaUp, gainUp, 0.45), 0.0, 1.0);
  }
  return res;
}

highp float unpackShadowDepth(vec4 rgba) {
  const highp vec4 bitInv = vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0);
  return dot(rgba, bitInv);
}

float sampleShadowAtlas(
  int lightIdx,
  highp vec3 worldPos,
  vec3 norm,
  highp vec3 toLight,
  highp vec4 sParams,
  highp mat4 lightVP
) {
  if (sParams.x <= 0.001) {
    return 1.0;
  }
  highp vec4 clip = lightVP * vec4(worldPos, 1.0);
  if (clip.w <= 0.0001) {
    return 1.0;
  }
  highp vec3 proj = (clip.xyz / clip.w) * 0.5 + 0.5;
  if (proj.x <= 0.001 || proj.x >= 0.999 || proj.y <= 0.001 || proj.y >= 0.999 || proj.z <= 0.0 || proj.z >= 1.0) {
    return 1.0;
  }
  float ndotl = max(dot(norm, toLight), 0.0);
  highp float bias = sParams.z * (1.0 + 1.5 * (1.0 - ndotl));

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

vec3 computeSceneLighting(highp vec3 worldPos, vec3 norm) {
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
      highp vec3 delta = posType.xyz - worldPos;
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
    float shadowVis = sampleShadowAtlas(
      i,
      worldPos,
      norm,
      toLight,
      u_sceneLightShadowParams[i],
      u_sceneLightViewProj[i]
    );
    float ndotl = max(dot(norm, toLight), 0.0);
    float wrap = max(dot(norm, toLight) * 0.72 + 0.28, 0.0) * 0.14;
    accum += colInt.rgb * (colInt.a * (ndotl + wrap) * atten * shadowVis);
  }
  return accum / (vec3(1.0) + 0.22 * accum);
}

float dither8x8(vec2 position, float alpha) {
  if (alpha >= 0.999) {
    return 1.0;
  }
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
    if (index == 56) limit = 1.0;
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

/*
const float ditherThreshold[64] = float[64](
  0.015625, 0.51562, 0.14062, 0.64062, 0.04687, 0.54687, 0.17187, 0.67187,
  0.76562, 0.26562, 0.89062, 0.39062, 0.79687, 0.29687, 0.92187, 0.42187,
  0.20312, 0.70312, 0.07812, 0.57812, 0.23437,  0.73437, 0.10937, 0.60937,
  0.95312, 0.45312, 0.82812, 0.32812, 0.98437, 0.48437, 0.85937, 0.35937,
  0.0625, 0.5625, 0.1875, 0.6875, 0.03125, 0.53125, 0.15625, 0.65625,
  0.8125, 0.3125, 0.9375, 0.4375, 0.78125, 0.28125, 0.90625, 0.40625,
  0.25, 0.75, 0.125, 0.625, 0.21875, 0.71875, 0.09375, 0.59375,
  1.0, 0.5, 0.875, 0.375, 0.96875, 0.46875, 0.84375, 0.34375
);
*/

void main() {
  vec2 tex = vec2(v_texcoord.x, 1.0 - v_texcoord.y);
  vec4 diffuse = texture2D(u_texture, tex).rgba;
  vec4 alphaSample = texture2D(u_alpha, tex);

  float alpha = 1.0;
  if (u_alphaChannel == 0) {
    alpha = alphaSample.r;
  } else if (u_alphaChannel == 1) {
    alpha = alphaSample.g;
  } else if (u_alphaChannel == 2) {
    alpha = alphaSample.b;
  } else if (u_alphaChannel == 3) {
    alpha = alphaSample.a;
  }

  alpha *= u_alphaFactor;
  if (u_alphaChannel < 4) {
    alpha *= u_tintColour.a * v_colour.a;
  }

  if (u_alphaCutoff >= 0.0) {
    if (alpha < u_alphaCutoff) {
      discard;
    }
  } else {
    alpha = dither8x8(gl_FragCoord.xy, alpha);
    if (alpha < 0.5)
    {
      discard;
    }
  }

  vec3 norm = v_normal;
  float normLen = length(norm);
  if (normLen > 0.0001) {
    norm = norm / normLen;
  } else {
    norm = vec3(0.0, 1.0, 0.0);
  }

  vec3 rawDiffuse = diffuse.rgb * u_tintColour.rgb * v_colour.rgb;
  vec3 tintedDiffuse = u_unlitFlatMode ? delightColor(rawDiffuse, u_delightBrightness) : rawDiffuse;
  vec3 postFresnelColour;
  vec3 sceneLitFactor = vec3(1.0);
  if (u_sceneLightCount > 0) {
    sceneLitFactor = computeSceneLighting(v_modelPos, norm);
    postFresnelColour = tintedDiffuse * sceneLitFactor;
  } else if (u_unlitFlatMode) {
    postFresnelColour = tintedDiffuse;
  } else {
    vec3 lightDir = normalize(u_lightWorldPos);
    float lighting = abs(dot(norm, lightDir));
    lighting = (clamp(lighting, 0.0, 1.0) * 0.66) + 0.33;
    vec3 preFresnelColour = tintedDiffuse * lighting;
    vec3 camDir = length(u_cameraDir) > 0.0001 ? normalize(u_cameraDir) : vec3(0.0, 0.0, 1.0);
    float fresnel = clamp(1.0 - abs(dot(camDir, norm)), 0.0, 1.0);
    float fresnelFactor = pow(fresnel, max(u_fresnelExponent, 0.001)) * clamp(u_fresnelMix, 0.0, 1.0);
    postFresnelColour = mix(preFresnelColour, vec3(1.0, 1.0, 1.0), clamp(fresnelFactor, 0.0, 1.0));
  }

  vec3 finalColour = postFresnelColour;
  if (u_colourFilterMode == 1) {
    float luma = dot(postFresnelColour, vec3(0.2126, 0.7152, 0.0722));
    finalColour = vec3(luma);
  } else if (u_colourFilterMode == 2) {
    highp vec3 monoNorm = length(v_modelNormal) > 0.0001 ? normalize(v_modelNormal) : vec3(0.0, 1.0, 0.0);
    vec3 monoBaseColour;
    if (u_sceneLightCount > 0) {
      monoBaseColour = tintedDiffuse * sceneLitFactor;
    } else if (u_unlitFlatMode) {
      monoBaseColour = tintedDiffuse;
    } else {
      vec3 monoLightDir = normalize(vec3(0.78, 0.98, 0.59));
      float monoLighting = (clamp(abs(dot(monoNorm, monoLightDir)), 0.0, 1.0) * 0.66) + 0.33;
      monoBaseColour = tintedDiffuse * monoLighting;
    }
    float baseLuma = clamp(dot(monoBaseColour, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    float luma = clamp((baseLuma - 0.5) * u_monoContrast + 0.5 + u_monoBrightness, 0.0, 1.0);

    highp vec3 modelNormPos = (v_modelPos - u_monoModelCenter) / max(u_monoModelScale, 0.0001);
    float thresh = 0.5;
    if (u_monoUse3DNoise) {
      highp vec3 noiseCoord = floor(modelNormPos * (160.0 / max(u_monoPatternScale, 0.25)) + 0.5);
      thresh = 0.02 + 0.96 * monoHash3(noiseCoord + vec3(17.0, 31.0, 53.0));
    } else {
      highp vec2 projUv = modelNormPos.xy;
      if (u_monoProjection == 0) {
        highp vec3 an = abs(monoNorm);
        if (an.x >= an.y && an.x >= an.z) {
          projUv = vec2(modelNormPos.z, modelNormPos.y);
        } else if (an.y >= an.x && an.y >= an.z) {
          projUv = vec2(modelNormPos.x, modelNormPos.z);
        } else {
          projUv = vec2(modelNormPos.x, modelNormPos.y);
        }
      } else if (u_monoProjection == 2) {
        projUv = vec2(modelNormPos.x, modelNormPos.z);
      } else if (u_monoProjection == 3) {
        projUv = vec2(modelNormPos.z, modelNormPos.y);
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
