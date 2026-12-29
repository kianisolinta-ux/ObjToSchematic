precision highp float;

uniform sampler2D u_texture;
uniform sampler2D u_torchTexture;
uniform float u_atlasSize;
uniform bool u_nightVision;
uniform bool u_focusEnabled;
uniform highp float u_selectedBlockIds[64];
uniform int u_selectedCount;
uniform bool u_stageSelectEnabled;
uniform float u_stageSelectIteration;
uniform highp float u_stageSelectBlockIds[64];
uniform int u_stageSelectCount;
uniform int u_renderPass;
uniform bool u_colorChart;

varying float v_lighting;
varying vec4 v_occlusion;
varying vec2 v_texcoord;
varying vec2 v_blockTexcoord;
varying float v_blockLighting;
varying float v_sliced;
varying float v_stageHighlight;
varying float v_blockStage;
varying highp float v_blockTypeId;
varying float v_colourError;
varying highp vec3 v_worldPos;
varying vec3 v_worldNormal;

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

  float a = v_occlusion.x;
  float b = v_occlusion.y;
  float c = v_occlusion.z;
  float d = v_occlusion.w;
  float g = v*(u*b + (1.0-u)*d) + (1.0-v)*(u*a + (1.0-u)*c);

  bool isTorch = v_blockTexcoord.x < -0.5;
  vec2 tex = v_blockTexcoord + (v_texcoord / (u_atlasSize * 3.0));
  vec4 diffuse = isTorch ? texture2D(u_torchTexture, v_texcoord).rgba : texture2D(u_texture, tex).rgba;

  if (diffuse.a <= 0.001) {
    discard;
  }
  if (diffuse.a < 0.999) {
    float alpha = dither8x8(gl_FragCoord.xy, diffuse.a);
    if (alpha < 0.5)
    {
      discard;
    }
  }

  if(v_sliced > 0.5) {
    discard;
  }

  bool isSelected = false;
  if (u_stageSelectEnabled) {
    if (abs(v_blockStage - u_stageSelectIteration) < 0.5) {
      for (int i = 0; i < 64; ++i) {
        if (i >= u_stageSelectCount) {
          break;
        }
        if (abs(v_blockTypeId - u_stageSelectBlockIds[i]) < 0.5) {
          isSelected = true;
          break;
        }
      }
    }

    if (u_renderPass == 1 && !isSelected) {
      discard;
    }
    if (u_renderPass == 2 && isSelected) {
      discard;
    }
  } else if (u_focusEnabled) {
    for (int i = 0; i < 64; ++i) {
      if (i >= u_selectedCount) {
        break;
      }
      if (abs(v_blockTypeId - u_selectedBlockIds[i]) < 0.5) {
        isSelected = true;
        break;
      }
    }

    if (u_renderPass == 1 && !isSelected) {
      discard;
    }
    if (u_renderPass == 2 && isSelected) {
      discard;
    }
  }

  bool anyFocus = u_stageSelectEnabled || u_focusEnabled;
  float outputAlpha = (anyFocus && u_renderPass == 2) ? 0.25 : 1.0;
  // Realistic perceptual error heatmap ramp synced with classifyColorChartQuality:
  // Excellent (<0.25, ΔE00 < 5): vivid green -> lime green
  // Good (0.25..0.50, ΔE00 5..10): lime green -> warm yellow
  // Fair (0.50..0.75, ΔE00 10..15): warm yellow -> amber orange
  // Poor (0.75..1.00, ΔE00 >= 15): amber orange -> vivid crimson red
  float colourError = clamp(v_colourError, 0.0, 1.0);
  vec3 chartColour;
  if (colourError < 0.25) {
    chartColour = mix(vec3(0.04, 0.88, 0.18), vec3(0.52, 0.92, 0.08), colourError / 0.25);
  } else if (colourError < 0.50) {
    chartColour = mix(vec3(0.52, 0.92, 0.08), vec3(1.00, 0.86, 0.04), (colourError - 0.25) / 0.25);
  } else if (colourError < 0.75) {
    chartColour = mix(vec3(1.00, 0.86, 0.04), vec3(1.00, 0.44, 0.02), (colourError - 0.50) / 0.25);
  } else {
    chartColour = mix(vec3(1.00, 0.44, 0.02), vec3(0.98, 0.08, 0.06), clamp((colourError - 0.75) / 0.25, 0.0, 1.0));
  }
  vec3 normalColour = isTorch ? diffuse.rgb : (diffuse.rgb * v_lighting * g * (u_nightVision ? 1.0 : v_blockLighting));
  vec3 litChartColour = chartColour * (0.84 + 0.16 * clamp(v_lighting, 0.0, 1.0));

  vec3 finalColour = u_colorChart ? litChartColour : normalColour;
  if (v_stageHighlight > 0.5) {
    if (u_colorChart) {
      finalColour = mix(finalColour, vec3(1.0), 0.14);
    } else {
      vec3 lifted = min(vec3(1.0), finalColour * 1.15 + vec3(0.03, 0.04, 0.05));
      finalColour = mix(lifted, vec3(0.45, 0.88, 1.0), 0.13);
    }
  }

  gl_FragColor = vec4(finalColour, outputAlpha);
}
