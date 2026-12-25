precision highp float;

uniform mat4 u_worldViewProjection;
uniform float u_voxelSize;
uniform vec3 u_gridOffset;
uniform float u_sliceHeight;

attribute vec3 position;
attribute vec3 normal;
attribute vec2 texcoord;
attribute vec4 tint;
attribute vec3 blockPosition;

varying vec2 v_texcoord;
varying vec4 v_tint;
varying float v_lighting;
varying float v_sliced;

const vec3 LIGHT_DIR = vec3(0.78, 0.98, 0.59);

void main() {
    v_texcoord = texcoord;
    v_tint = tint;
    float nLen = length(normal);
    vec3 n = nLen > 1e-4 ? abs(normal / nLen) : vec3(0.0, 1.0, 0.0);
    v_lighting = clamp(dot(LIGHT_DIR, n), 0.55, 1.0);
    v_sliced = blockPosition.y > u_sliceHeight ? 1.0 : 0.0;

    highp vec3 worldPos = (position + u_gridOffset) * u_voxelSize;
    gl_Position = u_worldViewProjection * vec4(worldPos, 1.0);
}
