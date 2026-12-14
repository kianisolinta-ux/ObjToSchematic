precision highp float;

uniform mat4 u_worldViewProjection;
uniform highp vec2 u_groundCenterXZ;

attribute vec3 position;

varying highp vec3 v_worldPos;

void main() {
    highp vec3 worldPos = vec3(position.x + u_groundCenterXZ.x, 0.0, position.z + u_groundCenterXZ.y);
    v_worldPos = worldPos;
    gl_Position = u_worldViewProjection * vec4(worldPos, 1.0);
}
