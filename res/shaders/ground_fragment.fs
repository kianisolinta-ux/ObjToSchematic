#version 300 es
precision highp float;

uniform highp float u_halfExtentInCells;
uniform highp vec2 u_centerOffsetInCells;
uniform float u_lodFrac;
uniform highp float u_charHalfExtentBlocks;
uniform highp vec2 u_charOffsetInBlocks;
uniform highp float u_camHeightInBlocks;
uniform float u_isCharacterMode;

in highp vec2 v_normXZ;

out vec4 outColor;

float evalCrispGrid(highp vec2 coord, float lineWidthPx) {
    highp vec2 fw = max(fwidth(coord), vec2(1e-6));
    highp vec2 distToLine = abs(fract(coord - 0.5) - 0.5) / fw;
    float d = min(distToLine.x, distToLine.y);
    float edge0 = max(0.0, lineWidthPx - 0.65);
    float edge1 = lineWidthPx + 0.65;
    float line = 1.0 - smoothstep(edge0, edge1, d);
    float maxFw = max(fw.x, fw.y);
    float nyquist = 1.0 - smoothstep(0.28, 0.65, maxFw);
    return line * nyquist;
}

float evalFractalLevelWeight(float x) {
    if (x <= -1.0 || x >= 4.0) {
        return 0.0;
    }
    if (x < 0.0) {
        return mix(0.0, 0.24, x + 1.0);
    }
    if (x < 1.0) {
        return mix(0.24, 0.40, x);
    }
    if (x < 2.0) {
        return mix(0.40, 0.58, x - 1.0);
    }
    if (x < 3.0) {
        return mix(0.58, 0.76, x - 2.0);
    }
    return mix(0.76, 0.0, x - 3.0);
}

void main() {
    highp float distNormXZ = length(v_normXZ);
    float horizonFade = 1.0 - clamp((distNormXZ - 0.46) / (0.90 - 0.46), 0.0, 1.0);
    horizonFade = horizonFade * horizonFade * (3.0 - 2.0 * horizonFade);
    if (horizonFade < 0.004) {
        discard;
    }

    if (u_isCharacterMode < 0.5) {
        highp vec2 baseCoord = v_normXZ * u_halfExtentInCells + u_centerOffsetInCells;
        float frac = clamp(u_lodFrac, 0.0, 0.999999);
        float maxCoverage = 0.0;
        float majorMask = 0.0;
        highp vec2 levelCoord = baseCoord;

        for (int k = 0; k < 5; ++k) {
            float x = float(k) - frac;
            float w = evalFractalLevelWeight(x);
            if (w > 0.001) {
                float pxW = mix(0.95, 1.75, clamp(x / 3.0, 0.0, 1.0));
                float cov = evalCrispGrid(levelCoord, pxW) * w;
                maxCoverage = max(maxCoverage, cov);
                if (k >= 2) {
                    majorMask = max(majorMask, cov * clamp((x - 1.0) * 0.65, 0.0, 1.0));
                }
            }
            levelCoord *= 0.25;
        }

        float gridAlpha = clamp(maxCoverage, 0.0, 0.85) * horizonFade;
        if (gridAlpha < 0.004) {
            discard;
        }
        vec3 gridCol = mix(vec3(0.54, 0.62, 0.70), vec3(0.80, 0.90, 1.00), clamp(majorMask * 1.4, 0.0, 1.0));
        outColor = vec4(gridCol, gridAlpha);
        return;
    }

    // Character mode: translucent smoked slate glass at y=0 with straight receding depth layers matching Orbit mode
    highp vec2 relFromCamBlocks = v_normXZ * u_charHalfExtentBlocks;
    highp vec2 coord = relFromCamBlocks + u_charOffsetInBlocks;
    float topMinor = evalCrispGrid(coord, 1.05);
    float topMajor = evalCrispGrid(coord * 0.25, 1.65);

    highp vec3 rayVecBlocks = vec3(relFromCamBlocks.x, -u_camHeightInBlocks, relFromCamBlocks.y);
    highp float rayLenBlocks = max(length(rayVecBlocks), 1e-7);
    float cosTheta = abs(rayVecBlocks.y) / rayLenBlocks;
    float fresnel = pow(1.0 - clamp(cosTheta, 0.0, 1.0), 3.0);

    float recedingGlow = 0.0;
    if (u_camHeightInBlocks > 0.01) {
        for (int i = 0; i < 4; ++i) {
            float d = (i == 0) ? 2.0 : ((i == 1) ? 4.5 : ((i == 2) ? 8.0 : 13.0));
            // Exact projective ray-plane intersection on y = -d * unit (no horizon bending)
            highp float tPlane = 1.0 + d / u_camHeightInBlocks;
            highp vec2 subCoord = u_charOffsetInBlocks + tPlane * relFromCamBlocks;
            float subMinor = evalCrispGrid(subCoord, 0.95);
            float subMajor = evalCrispGrid(subCoord * 0.25, 1.45);
            float depthFade = exp(-d * 0.19);
            recedingGlow += (subMinor * 0.34 + subMajor * 0.68) * depthFade;
        }
    }

    vec3 glassTint = mix(vec3(0.020, 0.032, 0.048), vec3(0.068, 0.105, 0.155), fresnel);
    vec3 dimNeon = vec3(0.54, 0.62, 0.70);
    vec3 accentNeon = vec3(0.80, 0.90, 1.00);

    float lineEnergy = clamp(topMinor * 0.32 + topMajor * 0.56 + recedingGlow * 0.58, 0.0, 1.15);
    vec3 lineCol = mix(dimNeon, accentNeon, clamp(topMajor * 0.75 + topMinor * 0.25, 0.0, 1.0));
    vec3 finalCol = glassTint + lineCol * lineEnergy * 0.74;

    float glassAlpha = mix(0.24, 0.46, fresnel);
    float finalAlpha = clamp(max(glassAlpha, lineEnergy * 0.78), 0.0, 0.90) * horizonFade;

    outColor = vec4(finalCol, finalAlpha);
}
