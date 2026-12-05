precision highp float;

uniform highp mat4 u_lightViewProj;
uniform highp float u_voxelSize;
uniform highp vec3 u_gridOffset;
uniform bool u_isVoxelShadow;

attribute vec3 position;

varying highp float v_depth;

void main() {
  highp vec3 worldPos = u_isVoxelShadow
    ? (position.xyz + u_gridOffset) * u_voxelSize
    : position.xyz;
  highp vec4 clipPos = u_lightViewProj * vec4(worldPos, 1.0);
  v_depth = (clipPos.z / max(clipPos.w, 0.0001)) * 0.5 + 0.5;
  gl_Position = clipPos;
}
