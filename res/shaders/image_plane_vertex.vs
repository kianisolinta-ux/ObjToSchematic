precision mediump float;

uniform mat4 u_worldViewProjection;

attribute vec3 position;
attribute vec2 texcoord;

varying vec2 v_texcoord;

void main() {
  v_texcoord = texcoord;
  gl_Position = u_worldViewProjection * vec4(position, 1.0);
}
