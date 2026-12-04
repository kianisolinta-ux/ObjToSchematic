export interface IVertexAttribResetGL {
    disableVertexAttribArray(index: number): void;
}

export function normalizeMaxVertexAttribs(rawParam: unknown): number {
    if (typeof rawParam === 'number' && Number.isFinite(rawParam) && rawParam > 0) {
        return Math.max(8, Math.min(64, Math.floor(rawParam)));
    }
    return 16;
}

export function disableAllVertexAttribArrays(
    gl: IVertexAttribResetGL,
    maxVertexAttribs: number,
): void {
    const count = normalizeMaxVertexAttribs(maxVertexAttribs);
    for (let i = 0; i < count; ++i) {
        gl.disableVertexAttribArray(i);
    }
}

export function resolveMeshTypeAfterClearBlockMesh(
    currentMeshToUse: number,
    currentModelsAvailable: number,
    voxelMeshType: number,
): {
    nextModelsAvailable: number;
    nextMeshToUse: number;
    changedMeshToUse: boolean;
} {
    const nextModelsAvailable = Math.min(currentModelsAvailable, voxelMeshType);
    const changedMeshToUse = currentMeshToUse > nextModelsAvailable;
    const nextMeshToUse = changedMeshToUse ? nextModelsAvailable : currentMeshToUse;
    return {
        nextModelsAvailable,
        nextMeshToUse,
        changedMeshToUse,
    };
}
