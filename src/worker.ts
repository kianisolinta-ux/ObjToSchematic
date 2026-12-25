import { ProgressManager } from './progress';
import { StatusHandler } from './status';
import { AppError } from './util/error_util';
import { LOG_ERROR } from './util/log_util';
import { WorkerClient } from './worker_client';
import { TFromWorkerMessage, TToWorkerMessage } from './worker_types';

export async function doWork(message: TToWorkerMessage): Promise<TFromWorkerMessage> {
    StatusHandler.Get.clear();

    if (message.action !== 'RenderNextVoxelMeshChunk' && message.action !== 'RenderNextBlockMeshChunk') {
        ProgressManager.Get.clear();
    }

    try {
        switch (message.action) {
            case 'Init': {
                const result = await WorkerClient.Get.init(message.params);
                return Promise.resolve({
                    action: 'Init',
                    result: result,
                    messages: StatusHandler.getAll(),
                });
            }
            case 'Settings': {
                const result = await WorkerClient.Get.settings(message.params);

                return Promise.resolve({
                    action: 'Settings',
                    result: result,
                    messages: StatusHandler.getAll(),
                });
            }
            case 'Import':
                const result = await WorkerClient.Get.import(message.params);

                return Promise.resolve({
                    action: 'Import',
                    result: result,
                    messages: StatusHandler.getAll(),
                });
            case 'SetMaterials':
                return Promise.resolve({
                    action: 'SetMaterials',
                    result: WorkerClient.Get.setMaterials(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'RenderMesh':
                return Promise.resolve({
                    action: 'RenderMesh',
                    result: WorkerClient.Get.renderMesh(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'ApplyDelight':
                return Promise.resolve({
                    action: 'ApplyDelight',
                    result: WorkerClient.Get.applyDelight(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'ToggleDelightTexture':
                return Promise.resolve({
                    action: 'ToggleDelightTexture',
                    result: WorkerClient.Get.toggleDelightTexture(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'ExportGlb':
                return Promise.resolve({
                    action: 'ExportGlb',
                    result: WorkerClient.Get.exportGlb(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'Voxelise':
                return Promise.resolve({
                    action: 'Voxelise',
                    result: WorkerClient.Get.voxelise(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'SaveVoxelModel':
                return Promise.resolve({
                    action: 'SaveVoxelModel',
                    result: WorkerClient.Get.saveVoxelModel(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'LoadVoxelModel':
                return Promise.resolve({
                    action: 'LoadVoxelModel',
                    result: WorkerClient.Get.loadVoxelModel(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'VoxelPost':
                return Promise.resolve({
                    action: 'VoxelPost',
                    result: WorkerClient.Get.voxelPost(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'ApplyVoxelDeltas':
                return Promise.resolve({
                    action: 'ApplyVoxelDeltas',
                    result: WorkerClient.Get.applyVoxelDeltas(message.params),
                    messages: StatusHandler.getAll(),
                });
            /*
            case 'RenderVoxelMesh':
                return {
                    action: 'RenderVoxelMesh',
                    result: WorkerClient.Get.renderVoxelMesh(message.params),
                    messages: StatusHandler.getAll(),
                };
            */
            case 'RenderNextVoxelMeshChunk':
                return Promise.resolve({
                    action: 'RenderNextVoxelMeshChunk',
                    result: WorkerClient.Get.renderChunkedVoxelMesh(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'Assign':
                return Promise.resolve({
                    action: 'Assign',
                    result: WorkerClient.Get.assign(message.params),
                    messages: StatusHandler.getAll(),
                });
            /*
            case 'RenderBlockMesh':
                return {
                    action: 'RenderBlockMesh',
                    result: WorkerClient.Get.renderBlockMesh(message.params),
                    messages: StatusHandler.getAll(),
                };
                */
            case 'RenderNextBlockMeshChunk':
                return Promise.resolve({
                    action: 'RenderNextBlockMeshChunk',
                    result: WorkerClient.Get.renderChunkedBlockMesh(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'ReplaceBlock':
                return Promise.resolve({
                    action: 'ReplaceBlock',
                    result: WorkerClient.Get.replaceBlock(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'Preview':
                return Promise.resolve({
                    action: 'Preview',
                    result: WorkerClient.Get.preview(message.params),
                    messages: StatusHandler.getAll(),
                });
            case 'Export':
                return Promise.resolve({
                    action: 'Export',
                    result: WorkerClient.Get.export(message.params),
                    messages: StatusHandler.getAll(),
                });
        }
    } catch (e: any) {
        LOG_ERROR(e);
        return { action: e instanceof AppError ? 'KnownError' : 'UnknownError', error: e as Error };
    }
}

