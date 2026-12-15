#version 300 es
precision highp float;

uniform highp mat4 u_worldViewProjection;

in vec3 position;

out highp vec2 v_normXZ;

void main() {
    v_normXZ = position.xz;
    gl_Position = u_worldViewProjection * vec4(position, 1.0);
}
