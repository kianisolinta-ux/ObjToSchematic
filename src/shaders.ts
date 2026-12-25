import * as twgl from 'twgl.js';

import FRAG_BLOCK from '../res/shaders/block_fragment.fs';
import VERT_BLOCK from '../res/shaders/block_vertex.vs';
import FRAG_DEBUG from '../res/shaders/debug_fragment.fs';
import VERT_DEBUG from '../res/shaders/debug_vertex.vs';
import FRAG_GROUND from '../res/shaders/ground_fragment.fs';
import VERT_GROUND from '../res/shaders/ground_vertex.vs';
import FRAG_IMAGE_PLANE from '../res/shaders/image_plane_fragment.fs';
import VERT_IMAGE_PLANE from '../res/shaders/image_plane_vertex.vs';
import FRAG_MC_EXTRA from '../res/shaders/mc_extra_fragment.fs';
import VERT_MC_EXTRA from '../res/shaders/mc_extra_vertex.vs';
import FRAG_SHADOW from '../res/shaders/shadow_fragment.fs';
import VERT_SHADOW from '../res/shaders/shadow_vertex.vs';
import FRAG_TRI_SOLID from '../res/shaders/solid_tri_fragment.fs';
import VERT_TRI_SOLID from '../res/shaders/solid_tri_vertex.vs';
import FRAG_TRI_TEXTURE from '../res/shaders/texture_tri_fragment.fs';
import VERT_TRI_TEXTURE from '../res/shaders/texture_tri_vertex.vs';
import FRAG_VOXEL from '../res/shaders/voxel_fragment.fs';
import VERT_VOXEL from '../res/shaders/voxel_vertex.vs';
import { Renderer } from './renderer';

export class ShaderManager {
    public readonly textureTriProgram: twgl.ProgramInfo;
    public readonly solidTriProgram: twgl.ProgramInfo;
    public readonly voxelProgram: twgl.ProgramInfo;
    public readonly blockProgram: twgl.ProgramInfo;
    public readonly debugProgram: twgl.ProgramInfo;
    public readonly groundProgram: twgl.ProgramInfo;
    public readonly imagePlaneProgram: twgl.ProgramInfo;
    public readonly mcExtraProgram: twgl.ProgramInfo;
    public readonly shadowProgram: twgl.ProgramInfo;

    private static _instance: ShaderManager;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    private constructor() {
        const gl = Renderer.Get._gl;

        this.textureTriProgram = twgl.createProgramInfo(gl, [VERT_TRI_TEXTURE, FRAG_TRI_TEXTURE]);

        this.solidTriProgram = twgl.createProgramInfo(gl, [VERT_TRI_SOLID, FRAG_TRI_SOLID]);

        this.voxelProgram = twgl.createProgramInfo(gl, [VERT_VOXEL, FRAG_VOXEL]);

        this.blockProgram = twgl.createProgramInfo(gl, [VERT_BLOCK, FRAG_BLOCK]);

        this.debugProgram = twgl.createProgramInfo(gl, [VERT_DEBUG, FRAG_DEBUG]);

        this.groundProgram = twgl.createProgramInfo(gl, [VERT_GROUND, FRAG_GROUND]);

        this.imagePlaneProgram = twgl.createProgramInfo(gl, [VERT_IMAGE_PLANE, FRAG_IMAGE_PLANE]);

        this.mcExtraProgram = twgl.createProgramInfo(gl, [VERT_MC_EXTRA, FRAG_MC_EXTRA]);

        this.shadowProgram = twgl.createProgramInfo(gl, [VERT_SHADOW, FRAG_SHADOW]);
    }
}
