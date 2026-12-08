import assert from 'node:assert/strict';
import test from 'node:test';

import { Axes, rayIntersectAxisCoords, rayIntersectTriangle } from '../ray';
import { Vector3 } from '../vector';
import {
    closestPointOnTriangle,
    closestPointOnTriangleCoords,
    evaluateSubVoxelCoverage,
    evaluateSubVoxelCoveragePrecomputed,
    prepareTriSat,
    triangleIntersectsAabb,
    triSatIntersectsBoxPrecomputed,
} from './voxel_algos_math';
import { IVoxelRayMesh, VoxelRayBvh } from './voxel_ray_bvh';

function makeCubeMesh(): IVoxelRayMesh {
    const verts = [
        new Vector3(0, 0, 0), new Vector3(4, 0, 0), new Vector3(4, 4, 0), new Vector3(0, 4, 0),
        new Vector3(0, 0, 4), new Vector3(4, 0, 4), new Vector3(4, 4, 4), new Vector3(0, 4, 4),
    ];
    const tris = [
        [0, 1, 2], [0, 2, 3],
        [4, 5, 6], [4, 6, 7],
        [0, 1, 5], [0, 5, 4],
        [2, 3, 7], [2, 7, 6],
        [1, 2, 6], [1, 6, 5],
        [0, 3, 7], [0, 7, 4],
    ];
    return {
        getTriangleCount: () => tris.length,
        getVertices: (triIndex: number) => {
            const [a, b, c] = tris[triIndex];
            return { v0: verts[a], v1: verts[b], v2: verts[c] };
        },
    };
}

test('rayIntersectAxisCoords matches rayIntersectTriangle on X, Y, Z axes', () => {
    const v0 = new Vector3(1.2, -0.5, 0.1);
    const v1 = new Vector3(3.4, 2.7, 1.9);
    const v2 = new Vector3(0.8, 3.1, -1.2);

    const xRef = rayIntersectTriangle({ origin: new Vector3(-2, 1.5, 0.2), axis: Axes.x }, v0, v1, v2);
    const xFast = rayIntersectAxisCoords(-2, 1.5, 0.2, Axes.x, v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
    assert.ok(xRef !== undefined && !Number.isNaN(xFast));
    assert.ok(Math.abs(xFast - xRef.x) < 1e-6);

    const yRef = rayIntersectTriangle({ origin: new Vector3(1.8, -2, 0.3), axis: Axes.y }, v0, v1, v2);
    const yFast = rayIntersectAxisCoords(1.8, -2, 0.3, Axes.y, v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
    assert.ok(yRef !== undefined && !Number.isNaN(yFast));
    assert.ok(Math.abs(yFast - yRef.y) < 1e-6);

    const zRef = rayIntersectTriangle({ origin: new Vector3(1.8, 1.5, -3), axis: Axes.z }, v0, v1, v2);
    const zFast = rayIntersectAxisCoords(1.8, 1.5, -3, Axes.z, v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
    assert.ok(zRef !== undefined && !Number.isNaN(zFast));
    assert.ok(Math.abs(zFast - zRef.z) < 1e-6);
});

test('VoxelRayBvh finds identical axis scanline hits and top heightmap hit', () => {
    const mesh = makeCubeMesh();
    const bvh = new VoxelRayBvh(mesh);

    for (const axis of [Axes.x, Axes.y, Axes.z]) {
        const count = bvh.intersectPositiveAxisRay(
            axis === Axes.x ? -1 : 1.3,
            axis === Axes.y ? -1 : 2.7,
            axis === Axes.z ? -1 : 1.7,
            axis,
        );
        const coords = Array.from(bvh.hitCoords.subarray(0, count)).sort((a, b) => a - b);
        assert.equal(coords.length, 2);
        assert.ok(Math.abs(coords[0] - 0) < 1e-6);
        assert.ok(Math.abs(coords[1] - 4) < 1e-6);
    }

    const outHit = { triIndex: -1, y: -Infinity };
    const hit = bvh.intersectDownwardYRayTopHit(1.3, 6, 1.7, outHit);
    assert.equal(hit, true);
    assert.ok(Math.abs(outHit.y - 4) < 1e-6);
});

test('triSatIntersectsBoxPrecomputed, evaluateSubVoxelCoveragePrecomputed, and closestPointOnTriangleCoords match reference implementations', () => {
    const a = { x: 0.3, y: 0.2, z: 0.1 };
    const b = { x: 2.7, y: 1.9, z: 0.4 };
    const c = { x: 0.9, y: 2.8, z: 2.6 };
    const sat = prepareTriSat(a, b, c);
    const scratch = { x: 0, y: 0, z: 0 };

    for (let x = -1; x <= 4; ++x) {
        for (let y = -1; y <= 4; ++y) {
            for (let z = -1; z <= 4; ++z) {
                const center = { x, y, z };
                assert.equal(
                    triSatIntersectsBoxPrecomputed(sat, x, y, z, 0.5),
                    triangleIntersectsAabb(a, b, c, center, 0.5),
                );
                assert.equal(
                    evaluateSubVoxelCoveragePrecomputed(sat, x, y, z),
                    evaluateSubVoxelCoverage(a, b, c, center),
                );

                closestPointOnTriangleCoords(x, y, z, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, scratch);
                const refCp = closestPointOnTriangle(center, a, b, c);
                assert.ok(Math.abs(scratch.x - refCp.x) < 1e-9);
                assert.ok(Math.abs(scratch.y - refCp.y) < 1e-9);
                assert.ok(Math.abs(scratch.z - refCp.z) < 1e-9);
            }
        }
    }
});
