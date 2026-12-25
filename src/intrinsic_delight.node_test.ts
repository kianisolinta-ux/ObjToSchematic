import assert from 'node:assert/strict';
import test from 'node:test';

import {
    delightTextureRgba,
    IDelightGeometryInput,
} from './intrinsic_delight';

function luma(r: number, g: number, b: number): number {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('fast delight mode returns valid non-mutated copy', () => {
    const w = 16;
    const h = 16;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; ++i) {
        src[i * 4] = 40;
        src[i * 4 + 1] = 120;
        src[i * 4 + 2] = 200;
        src[i * 4 + 3] = 255;
    }
    const snapshot = new Uint8ClampedArray(src);
    const res = delightTextureRgba(src, w, h, { algorithm: 'fast', brightnessOffset: 0 });
    assert.equal(res.rgba.length, src.length);
    assert.equal(res.algorithm, 'fast');
    assert.deepEqual(src, snapshot, 'source buffer must not be mutated');
    assert.ok(res.rgba[3] === 255);
});

test('retinex delight flattens smooth illumination gradient across uniform albedo', () => {
    const w = 64;
    const h = 64;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; ++y) {
        for (let x = 0; x < w; ++x) {
            // Smooth lighting ramp from 0.35 (left) to 1.0 (right) over terracotta albedo
            const shade = 0.35 + 0.65 * (x / (w - 1));
            const i = (y * w + x) * 4;
            src[i] = Math.round(180 * shade);
            src[i + 1] = Math.round(110 * shade);
            src[i + 2] = Math.round(80 * shade);
            src[i + 3] = 255;
        }
    }

    const res = delightTextureRgba(src, w, h, {
        algorithm: 'retinex',
        strength: 0.9,
        specularRemoval: 0.5,
        shadowLift: 0.9,
    });

    const leftBefore = luma(src[(32 * w + 4) * 4], src[(32 * w + 4) * 4 + 1], src[(32 * w + 4) * 4 + 2]);
    const rightBefore = luma(src[(32 * w + (w - 5)) * 4], src[(32 * w + (w - 5)) * 4 + 1], src[(32 * w + (w - 5)) * 4 + 2]);
    const leftAfter = luma(res.rgba[(32 * w + 4) * 4], res.rgba[(32 * w + 4) * 4 + 1], res.rgba[(32 * w + 4) * 4 + 2]);
    const rightAfter = luma(res.rgba[(32 * w + (w - 5)) * 4], res.rgba[(32 * w + (w - 5)) * 4 + 1], res.rgba[(32 * w + (w - 5)) * 4 + 2]);

    const ratioBefore = rightBefore / Math.max(1, leftBefore);
    const ratioAfter = rightAfter / Math.max(1, leftAfter);
    assert.ok(ratioAfter < ratioBefore * 0.85, `expected illumination ratio to compress: before=${ratioBefore.toFixed(2)}, after=${ratioAfter.toFixed(2)}`);
});

test('retinex specular suppression repairs bright desaturated glare spot back toward surrounding chroma', () => {
    const w = 64;
    const h = 64;
    const src = new Uint8ClampedArray(w * h * 4);
    const cx = 32;
    const cy = 32;
    for (let y = 0; y < h; ++y) {
        for (let x = 0; x < w; ++x) {
            const dist = Math.hypot(x - cx, y - cy);
            const i = (y * w + x) * 4;
            if (dist < 4.5) {
                // Bright nearly-white glare spot on a blue surface
                src[i] = 248;
                src[i + 1] = 248;
                src[i + 2] = 252;
            } else {
                src[i] = 45;
                src[i + 1] = 90;
                src[i + 2] = 195;
            }
            src[i + 3] = 255;
        }
    }

    const res = delightTextureRgba(src, w, h, {
        algorithm: 'retinex',
        strength: 0.75,
        specularRemoval: 1.0,
        shadowLift: 0.7,
    });

    assert.ok(res.specularPixelsFixed > 0, 'expected specular glare pixels to be detected and fixed');
    const c = (cy * w + cx) * 4;
    const beforeBlueLead = src[c + 2] - src[c];
    const afterBlueLead = res.rgba[c + 2] - res.rgba[c];
    assert.ok(afterBlueLead > beforeBlueLead + 20, `expected repaired center to recover blue chroma: before=${beforeBlueLead}, after=${afterBlueLead}`);
});

test('intrinsic delight recovers dominant light direction and reduces normal-driven luminance variance', () => {
    // Build a 64x64 UV-mapped subdivided sphere lit from (+0.8, +0.6, 0)
    const latSteps = 10;
    const lonSteps = 16;
    const lightDir = [0.8, 0.6, 0.0];
    const posList: number[] = [];
    const normList: number[] = [];
    const uvList: number[] = [];

    const spherePt = (iu: number, iv: number) => {
        const u = iu / lonSteps;
        const v = iv / latSteps;
        const theta = u * Math.PI * 2;
        const phi = 0.15 + v * (Math.PI - 0.3);
        const nx = Math.sin(phi) * Math.cos(theta);
        const ny = Math.cos(phi);
        const nz = Math.sin(phi) * Math.sin(theta);
        return { x: nx, y: ny, z: nz, nx, ny, nz, u, v };
    };

    for (let iv = 0; iv < latSteps; ++iv) {
        for (let iu = 0; iu < lonSteps; ++iu) {
            const p00 = spherePt(iu, iv);
            const p10 = spherePt(iu + 1, iv);
            const p01 = spherePt(iu, iv + 1);
            const p11 = spherePt(iu + 1, iv + 1);
            for (const tri of [[p00, p10, p11], [p00, p11, p01]]) {
                for (const p of tri) {
                    posList.push(p.x, p.y, p.z);
                    normList.push(p.nx, p.ny, p.nz);
                    uvList.push(p.u, p.v);
                }
            }
        }
    }

    const w = 64;
    const h = 64;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; ++y) {
        for (let x = 0; x < w; ++x) {
            const u = x / (w - 1);
            // Match src/texture.ts flip-V convention
            const v = 1 - y / (h - 1);
            const theta = u * Math.PI * 2;
            const phi = 0.15 + v * (Math.PI - 0.3);
            const nx = Math.sin(phi) * Math.cos(theta);
            const ny = Math.cos(phi);
            const nz = Math.sin(phi) * Math.sin(theta);
            const ndl = nx * lightDir[0] + ny * lightDir[1] + nz * lightDir[2];
            const shade = 0.35 + 0.65 * Math.max(0, ndl);
            const i = (y * w + x) * 4;
            src[i] = Math.round(180 * shade);
            src[i + 1] = Math.round(135 * shade);
            src[i + 2] = Math.round(105 * shade);
            src[i + 3] = 255;
        }
    }

    const geo: IDelightGeometryInput = {
        positions: Float32Array.from(posList),
        normals: Float32Array.from(normList),
        uvs: Float32Array.from(uvList),
    };

    const res = delightTextureRgba(src, w, h, {
        algorithm: 'intrinsic',
        strength: 0.9,
        specularRemoval: 0.4,
        shadowLift: 0.9,
        aoRays: 6,
    }, geo);

    assert.ok(res.fittedLightDir, 'expected intrinsic solver to return fittedLightDir');
    const dot =
        res.fittedLightDir[0] * lightDir[0] +
        res.fittedLightDir[1] * lightDir[1] +
        res.fittedLightDir[2] * lightDir[2];
    assert.ok(dot > 0.5, `expected fitted light direction aligned with true light, dot=${dot.toFixed(3)}`);

    const variance = (buf: Uint8ClampedArray) => {
        let sum = 0;
        let sumSq = 0;
        const n = w * h;
        for (let i = 0; i < n; ++i) {
            const l = luma(buf[i * 4], buf[i * 4 + 1], buf[i * 4 + 2]);
            sum += l;
            sumSq += l * l;
        }
        const mean = sum / n;
        return sumSq / n - mean * mean;
    };
    const varBefore = variance(src);
    const varAfter = variance(res.rgba);
    assert.ok(varAfter < varBefore * 0.65, `expected variance reduction: before=${varBefore.toFixed(1)}, after=${varAfter.toFixed(1)}`);
});

test('intrinsic delight preserves transparent/alpha channels and protects deep-black neutral features', () => {
    const w = 32;
    const h = 32;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; ++y) {
        for (let x = 0; x < w; ++x) {
            const i = (y * w + x) * 4;
            // Small dark neutral ink spot (pupil/eyebrow) on shaded midtone surface
            const isInk = x >= 12 && x <= 18 && y >= 12 && y <= 18;
            if (isInk) {
                src[i] = 8;
                src[i + 1] = 8;
                src[i + 2] = 9;
                src[i + 3] = 255;
            } else {
                const s = 0.4 + 0.6 * (x / (w - 1));
                src[i] = Math.round(170 * s);
                src[i + 1] = Math.round(125 * s);
                src[i + 2] = Math.round(95 * s);
                src[i + 3] = 217;
            }
        }
    }

    const res = delightTextureRgba(src, w, h, {
        algorithm: 'retinex',
        strength: 0.9,
        specularRemoval: 0.8,
        shadowLift: 0.9,
    });

    // Alpha must be preserved byte-for-byte
    assert.equal(res.rgba[(4 * w + 4) * 4 + 3], 217);
    const inkIdx = (15 * w + 15) * 4;
    assert.equal(res.rgba[inkIdx + 3], 255);
    // Deep black ink spot should remain very dark instead of being blown out to grey
    assert.ok(luma(res.rgba[inkIdx], res.rgba[inkIdx + 1], res.rgba[inkIdx + 2]) < 35,
        `expected deep black feature to remain protected, got luma=${luma(res.rgba[inkIdx], res.rgba[inkIdx + 1], res.rgba[inkIdx + 2]).toFixed(1)}`);
});

test('intrinsic delight welds split normals across shared triangle edges to avoid polygonal seam jumps', () => {
    const w = 48;
    const h = 48;
    // Two adjacent triangles forming a flat quad in UV space with split face normals tilted slightly apart
    const geo: IDelightGeometryInput = {
        positions: Float32Array.from([
            -1, 0, 0, 0, 0, 0, -1, 1, 0,
            0, 0, 0, 0, 1, 0, -1, 1, 0,
            0, 0, 0, 1, 0, 0, 0, 1, 0,
            1, 0, 0, 1, 1, 0, 0, 1, 0,
        ]),
        normals: Float32Array.from([
            -0.45, 0.0, 0.89, -0.45, 0.0, 0.89, -0.45, 0.0, 0.89,
            -0.45, 0.0, 0.89, -0.45, 0.0, 0.89, -0.45, 0.0, 0.89,
            0.45, 0.0, 0.89, 0.45, 0.0, 0.89, 0.45, 0.0, 0.89,
            0.45, 0.0, 0.89, 0.45, 0.0, 0.89, 0.45, 0.0, 0.89,
        ]),
        uvs: Float32Array.from([
            0.05, 0.05, 0.5, 0.05, 0.05, 0.95,
            0.5, 0.05, 0.5, 0.95, 0.05, 0.95,
            0.5, 0.05, 0.95, 0.05, 0.5, 0.95,
            0.95, 0.05, 0.95, 0.95, 0.5, 0.95,
        ]),
    };
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; ++y) {
        for (let x = 0; x < w; ++x) {
            const shade = x < w / 2 ? 0.62 : 0.88;
            const i = (y * w + x) * 4;
            src[i] = Math.round(180 * shade);
            src[i + 1] = Math.round(140 * shade);
            src[i + 2] = Math.round(120 * shade);
            src[i + 3] = 255;
        }
    }
    const res = delightTextureRgba(src, w, h, {
        algorithm: 'intrinsic',
        strength: 0.8,
        specularRemoval: 0.5,
        shadowLift: 0.8,
        aoRays: 6,
    }, geo);
    const leftEdge = luma(res.rgba[(24 * w + 22) * 4], res.rgba[(24 * w + 22) * 4 + 1], res.rgba[(24 * w + 22) * 4 + 2]);
    const rightEdge = luma(res.rgba[(24 * w + 25) * 4], res.rgba[(24 * w + 25) * 4 + 1], res.rgba[(24 * w + 25) * 4 + 2]);
    const stepBefore = Math.abs(luma(src[(24 * w + 22) * 4], src[(24 * w + 22) * 4 + 1], src[(24 * w + 22) * 4 + 2]) -
        luma(src[(24 * w + 25) * 4], src[(24 * w + 25) * 4 + 1], src[(24 * w + 25) * 4 + 2]));
    const stepAfter = Math.abs(leftEdge - rightEdge);
    assert.ok(stepAfter <= stepBefore + 2, `expected welded normals not to amplify polygon seam step: before=${stepBefore.toFixed(1)}, after=${stepAfter.toFixed(1)}`);
});
