precision highp float;

uniform sampler2D u_texture;

varying vec2 v_texcoord;
varying vec4 v_tint;
varying float v_lighting;
varying float v_sliced;

void main() {
    if (v_sliced > 0.5) {
        discard;
    }

    vec4 baseColour;
    if (v_texcoord.x < -0.5) {
        baseColour = vec4(1.0);
    } else {
        baseColour = texture2D(u_texture, v_texcoord);
    }

    if (baseColour.a < 0.15) {
        discard;
    }

    vec3 rgb = baseColour.rgb * v_tint.rgb * v_lighting;
    float alpha = baseColour.a * v_tint.a;
    gl_FragColor = vec4(rgb, alpha);
}
