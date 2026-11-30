precision mediump float;

uniform sampler2D u_texture;
uniform float u_opacity;

varying vec2 v_texcoord;

void main() {
  vec4 texel = texture2D(u_texture, v_texcoord);
  float alpha = texel.a * u_opacity;
  if (alpha < 0.02) {
    discard;
  }
  gl_FragColor = vec4(texel.rgb, alpha);
}
