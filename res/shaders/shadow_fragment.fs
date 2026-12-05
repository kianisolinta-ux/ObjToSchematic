precision highp float;

varying highp float v_depth;

vec4 packDepth(highp float depth) {
  highp float d = clamp(depth, 0.0, 0.999999);
  const highp vec4 bitShift = vec4(1.0, 255.0, 65025.0, 16581375.0);
  const highp vec4 bitMask = vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
  highp vec4 comp = fract(d * bitShift);
  comp -= comp.yzww * bitMask;
  return comp;
}

void main() {
  gl_FragColor = packDepth(v_depth);
}
