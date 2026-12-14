precision highp float;

uniform highp float u_blockUnit;
uniform vec2 u_uvOffset;
uniform vec3 u_cameraPos;
uniform float u_fadeStart;
uniform float u_fadeEnd;
uniform float u_isCharacterMode;

varying highp vec3 v_worldPos;

float evalGrid(highp vec2 coord, float lineWidth) {
    vec2 g = abs(fract(coord - 0.5) - 0.5);
    float lx = 1.0 - smoothstep(0.0, lineWidth, g.x);
    float lz = 1.0 - smoothstep(0.0, lineWidth, g.y);
    return max(lx, lz);
}

float evalMajorGrid16(highp vec2 coord, float lineWidth) {
    vec2 g = abs(fract(coord * 0.0625 - 0.5) - 0.5) * 16.0;
    float lx = 1.0 - smoothstep(0.0, lineWidth, g.x);
    float lz = 1.0 - smoothstep(0.0, lineWidth, g.y);
    return max(lx, lz);
}

void main() {
    highp float unit = max(u_blockUnit, 0.00025);
    highp vec2 coord = (v_worldPos.xz / unit) - u_uvOffset;

    highp vec3 rayVec = v_worldPos - u_cameraPos;
    highp float rayLen = max(length(rayVec), 0.0001);
    vec3 rayDir = rayVec / rayLen;

    highp float distXZ = length(rayVec.xz);
    float horizonFade = 1.0 - clamp((distXZ - u_fadeStart) / max(u_fadeEnd - u_fadeStart, 0.001), 0.0, 1.0);
    horizonFade = horizonFade * horizonFade * (3.0 - 2.0 * horizonFade);
    if (horizonFade < 0.005) {
        discard;
    }

    float pxWidth = clamp((rayLen / unit) * 0.0020, 0.015, 0.45);
    float detailFade = 1.0 - smoothstep(0.14, 0.42, pxWidth);

    float topMinor = evalGrid(coord, pxWidth * 1.45) * detailFade;
    float topMajor = evalMajorGrid16(coord, pxWidth * 2.2);

    if (u_isCharacterMode < 0.5) {
        float gridAlpha = clamp(topMinor * 0.34 + topMajor * 0.55, 0.0, 0.85) * horizonFade;
        if (gridAlpha < 0.005) {
            discard;
        }
        vec3 gridCol = mix(vec3(0.54, 0.62, 0.70), vec3(0.76, 0.86, 0.96), topMajor);
        gl_FragColor = vec4(gridCol, gridAlpha);
        return;
    }

    // Character mode: translucent dark smoked glass surface with dim neon-green lines receding downward
    float cosTheta = abs(rayDir.y);
    float fresnel = pow(1.0 - clamp(cosTheta, 0.0, 1.0), 3.0);

    vec2 slopeXZ = rayDir.xz / max(abs(rayDir.y), 0.14);
    float recedingGlow = 0.0;
    float verticalLines = 0.0;

    // 4 recessed horizontal grid layers beneath the y=0 glass surface
    for (int i = 0; i < 4; ++i) {
        float d = (i == 0) ? 2.0 : ((i == 1) ? 4.5 : ((i == 2) ? 8.0 : 13.0));
        highp vec2 subCoord = coord + slopeXZ * d;
        float subPx = clamp(pxWidth * (1.0 + d * 0.16), 0.02, 0.45);
        float subDetail = 1.0 - smoothstep(0.14, 0.42, subPx);
        float subMinor = evalGrid(subCoord, subPx * 1.65) * subDetail;
        float subMajor = evalMajorGrid16(subCoord, subPx * 2.5);
        float depthFade = exp(-d * 0.19);
        recedingGlow += (subMinor * 0.34 + subMajor * 0.65) * depthFade;
    }

    // Vertical dim neon-green corner lines descending down from every 4-block intersection
    for (int j = 0; j < 6; ++j) {
        float s = (j == 0) ? 0.6 : ((j == 1) ? 1.8 : ((j == 2) ? 3.4 : ((j == 3) ? 5.4 : ((j == 4) ? 7.8 : 10.8))));
        highp vec2 subV = coord + slopeXZ * s;
        vec2 vDist = abs(fract(subV * 0.25 - 0.5) - 0.5) * 4.0;
        float vSpot = 1.0 - smoothstep(0.0, max(0.09, pxWidth * (1.5 + s * 0.14)), length(vDist));
        verticalLines += vSpot * exp(-s * 0.22) * 0.30;
    }

    vec3 glassTint = mix(vec3(0.012, 0.048, 0.032), vec3(0.040, 0.165, 0.100), fresnel);
    vec3 dimNeon = vec3(0.11, 0.78, 0.38);
    vec3 accentNeon = vec3(0.20, 0.92, 0.48);

    float lineEnergy = clamp(topMinor * 0.32 + topMajor * 0.50 + recedingGlow * 0.54 + verticalLines * 0.68, 0.0, 1.15);
    vec3 lineCol = mix(dimNeon, accentNeon, clamp(topMajor * 0.7 + topMinor * 0.3, 0.0, 1.0));
    vec3 finalCol = glassTint + lineCol * lineEnergy * 0.72;

    float glassAlpha = mix(0.24, 0.46, fresnel);
    float finalAlpha = clamp(max(glassAlpha, lineEnergy * 0.78), 0.0, 0.90) * horizonFade;

    gl_FragColor = vec4(finalCol, finalAlpha);
}
