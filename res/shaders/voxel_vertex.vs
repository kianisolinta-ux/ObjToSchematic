precision mediump float;

uniform mat4 u_worldViewProjection;
uniform highp float u_voxelSize;
uniform highp vec3 u_gridOffset;
uniform bool u_ambientOcclusion;

attribute vec3 position;
attribute vec3 voxelPosition;
attribute vec3 normal;
attribute vec3 voxelSurfaceNormal;
attribute vec4 colour;
attribute vec4 occlusion;
attribute vec2 texcoord;
attribute float monoWhite;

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

vec3 light = vec3(0.78, 0.98, 0.59);

void main() {
    v_lighting = dot(light, abs(normal));
    v_occlusion = occlusion;
    v_texcoord = texcoord;
    v_colour = colour;
    v_voxelCentre = voxelPosition;
    v_monoWhite = monoWhite;

    highp vec3 worldPos = (position.xyz + u_gridOffset) * u_voxelSize;
    v_worldPos = worldPos;
    v_worldNormal = normal;
    v_worldVoxelCentre = (voxelPosition.xyz + u_gridOffset) * u_voxelSize;
    v_voxelOutwardNormal = voxelSurfaceNormal;

    gl_Position = u_worldViewProjection * vec4(worldPos, 1.0);
}
