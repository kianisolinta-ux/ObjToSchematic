import assert from 'node:assert/strict';
import test from 'node:test';

import {
    disableAllVertexAttribArrays,
    normalizeMaxVertexAttribs,
    resolveMeshTypeAfterClearBlockMesh,
} from './webgl_state';

function createMockVertexAttribGL(maxAttribs = 16) {
    const enabled = new Array<boolean>(maxAttribs).fill(false);
    const buffers = new Array<string | null>(maxAttribs).fill(null);

    return {
        enabled,
        buffers,
        enableVertexAttribArray(index: number) {
            enabled[index] = true;
        },
        disableVertexAttribArray(index: number) {
            enabled[index] = false;
        },
        bindBufferToAttrib(index: number, bufferId: string) {
            buffers[index] = bufferId;
            enabled[index] = true;
        },
        deleteBuffer(bufferId: string) {
            // Mirror WebGL2 spec: deleting a bound buffer detaches it (null)
            // without automatically disabling the vertex attrib array.
            for (let i = 0; i < buffers.length; ++i) {
                if (buffers[i] === bufferId) {
                    buffers[i] = null;
                }
            }
        },
        getEnabledNullAttribs(): number[] {
            const bad: number[] = [];
            for (let i = 0; i < enabled.length; ++i) {
                if (enabled[i] && buffers[i] === null) {
                    bad.push(i);
                }
            }
            return bad;
        },
    };
}

test('normalizeMaxVertexAttribs clamps and falls back safely', () => {
    assert.equal(normalizeMaxVertexAttribs(undefined), 16);
    assert.equal(normalizeMaxVertexAttribs(null), 16);
    assert.equal(normalizeMaxVertexAttribs(NaN), 16);
    assert.equal(normalizeMaxVertexAttribs(4), 8);
    assert.equal(normalizeMaxVertexAttribs(16), 16);
    assert.equal(normalizeMaxVertexAttribs(128), 64);
});

test('disableAllVertexAttribArrays clears stale block-shader attributes after buffer deletion', () => {
    const gl = createMockVertexAttribGL(16);

    // Simulate BlockMesh rendering enabling attributes 0..8
    for (let i = 0; i <= 8; ++i) {
        gl.bindBufferToAttrib(i, `block_buf_${i}`);
    }
    assert.deepEqual(gl.getEnabledNullAttribs(), []);

    // Simulate _disposeBlockBuffers deleting buffers 0..8
    for (let i = 0; i <= 8; ++i) {
        gl.deleteBuffer(`block_buf_${i}`);
    }
    // Before cleanup, attributes 0..8 would be enabled with null buffer bindings
    assert.equal(gl.getEnabledNullAttribs().length, 9);

    // Cleaning up before drawing/disposing disables all vertex attribute arrays
    disableAllVertexAttribArrays(gl, 16);
    assert.deepEqual(gl.getEnabledNullAttribs(), []);

    // Simulate subsequent VoxelMesh draw binding only 0..6
    for (let i = 0; i <= 6; ++i) {
        gl.bindBufferToAttrib(i, `voxel_buf_${i}`);
    }
    assert.equal(gl.enabled[7], false);
    assert.equal(gl.enabled[8], false);
    assert.deepEqual(gl.getEnabledNullAttribs(), []);

    // Simulate switching to debugProgram binding only 0..1
    disableAllVertexAttribArrays(gl, 16);
    for (let i = 0; i <= 1; ++i) {
        gl.bindBufferToAttrib(i, `debug_buf_${i}`);
    }
    assert.equal(gl.enabled[2], false);
    assert.equal(gl.enabled[6], false);
    assert.deepEqual(gl.getEnabledNullAttribs(), []);
});

test('resolveMeshTypeAfterClearBlockMesh downgrades active BlockMesh to VoxelMesh', () => {
    const None = 0;
    const TriangleMesh = 1;
    const VoxelMesh = 2;
    const BlockMesh = 3;

    assert.deepEqual(resolveMeshTypeAfterClearBlockMesh(BlockMesh, BlockMesh, VoxelMesh), {
        nextModelsAvailable: VoxelMesh,
        nextMeshToUse: VoxelMesh,
        changedMeshToUse: true,
    });

    assert.deepEqual(resolveMeshTypeAfterClearBlockMesh(TriangleMesh, BlockMesh, VoxelMesh), {
        nextModelsAvailable: VoxelMesh,
        nextMeshToUse: TriangleMesh,
        changedMeshToUse: false,
    });

    assert.deepEqual(resolveMeshTypeAfterClearBlockMesh(VoxelMesh, VoxelMesh, VoxelMesh), {
        nextModelsAvailable: VoxelMesh,
        nextMeshToUse: VoxelMesh,
        changedMeshToUse: false,
    });

    assert.deepEqual(resolveMeshTypeAfterClearBlockMesh(None, None, VoxelMesh), {
        nextModelsAvailable: None,
        nextMeshToUse: None,
        changedMeshToUse: false,
    });
});
