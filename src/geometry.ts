import * as twgl from 'twgl.js';

import { Bounds } from './bounds';
import { RGBA } from './colour';
import { Mesh } from './mesh';
import { AttributeData, MergeAttributeData, RenderBuffer } from './render_buffer';
import { Triangle, UVTriangle } from './triangle';
import { ASSERT } from './util/error_util';
import { Vector3 } from './vector';
import { VoxelMesh } from './voxel_mesh';

export class GeometryTemplates {
    private static readonly _default_cube = twgl.primitives.createCubeVertices(1.0);

    static getTriangleBufferData(triangle: UVTriangle): AttributeData {
        const n = triangle.getNormal();

        return {
            custom: {
                position: [
                    triangle.v0.x, triangle.v0.y, triangle.v0.z,
                    triangle.v1.x, triangle.v1.y, triangle.v1.z,
                    triangle.v2.x, triangle.v2.y, triangle.v2.z,
                ],
                texcoord: [
                    triangle.uv0.u, triangle.uv0.v,
                    triangle.uv1.u, triangle.uv1.v,
                    triangle.uv2.u, triangle.uv2.v,
                ],
                normal: [
                    n.x, n.y, n.z,
                    n.x, n.y, n.z,
                    n.x, n.y, n.z,
                ],
            },
            indices: new Uint32Array([
                0, 1, 2,
            ]),
        };
    }

    static getBoxBufferData(centre: Vector3): AttributeData {
        const cube: AttributeData = {
            custom: {
                position: new Array<number>(72),
                texcoord: new Array<number>(48),
                normal: new Array<number>(72),
            },
            indices: new Uint32Array(72),
        };

        cube.custom.position = Array.from(GeometryTemplates._default_cube.position);
        cube.custom.normal = Array.from(GeometryTemplates._default_cube.normal);
        cube.custom.texcoord = Array.from(GeometryTemplates._default_cube.texcoord);
        cube.indices = Uint32Array.from(GeometryTemplates._default_cube.indices);

        for (let i = 0; i < 72; i += 3) {
            cube.custom.position[i + 0] += centre.x;
            cube.custom.position[i + 1] += centre.y;
            cube.custom.position[i + 2] += centre.z;
        }

        return cube;
    }
}

export class DebugGeometryTemplates {
    public static cross(centre: Vector3, radius: number, colour: RGBA): AttributeData {
        return {
            indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
            custom: {
                position: [
                    centre.x + radius, centre.y, centre.z,
                    centre.x - radius, centre.y, centre.z,
                    centre.x, centre.y + radius, centre.z,
                    centre.x, centre.y - radius, centre.z,
                    centre.x, centre.y, centre.z + radius,
                    centre.x, centre.y, centre.z - radius,
                ],
                colour: [
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                ],
            },
        };
    }

    public static line(start: Vector3, end: Vector3, colour: RGBA): AttributeData {
        return {
            indices: new Uint32Array([0, 1]),
            custom: {
                position: [
                    start.x, start.y, start.z,
                    end.x, end.y, end.z,
                ],
                colour: [
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                ],
            },
        };
    }

    public static cube(centre: Vector3, size: number, colour: RGBA): AttributeData {
        const min = Vector3.sub(centre, size/2);
        const max = Vector3.add(centre, size/2);
        const bounds = new Bounds(min, max);
        return this.bounds(bounds, colour);
    }

    public static solidCube(centre: Vector3, size: number, colour: RGBA): AttributeData {
        const h = size * 0.5;
        const cx = centre.x;
        const cy = centre.y;
        const cz = centre.z;

        const positions = [
            // +X
            cx + h, cy - h, cz - h, cx + h, cy + h, cz - h, cx + h, cy + h, cz + h, cx + h, cy - h, cz + h,
            // -X
            cx - h, cy - h, cz + h, cx - h, cy + h, cz + h, cx - h, cy + h, cz - h, cx - h, cy - h, cz - h,
            // +Y
            cx - h, cy + h, cz - h, cx - h, cy + h, cz + h, cx + h, cy + h, cz + h, cx + h, cy + h, cz - h,
            // -Y
            cx - h, cy - h, cz + h, cx - h, cy - h, cz - h, cx + h, cy - h, cz - h, cx + h, cy - h, cz + h,
            // +Z
            cx - h, cy - h, cz + h, cx + h, cy - h, cz + h, cx + h, cy + h, cz + h, cx - h, cy + h, cz + h,
            // -Z
            cx + h, cy - h, cz - h, cx - h, cy - h, cz - h, cx - h, cy + h, cz - h, cx + h, cy + h, cz - h,
        ];
        const indices: number[] = [];
        const colours: number[] = [];
        for (let f = 0; f < 6; ++f) {
            const base = f * 4;
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            for (let v = 0; v < 4; ++v) {
                colours.push(colour.r, colour.g, colour.b, colour.a);
            }
        }
        return {
            indices: new Uint32Array(indices),
            custom: {
                position: positions,
                colour: colours,
            },
        };
    }

    private static _getFaceBasis(faceNormal: readonly [number, number, number]): {
        ux: number; uy: number; uz: number;
        vx: number; vy: number; vz: number;
    } {
        const [nx, ny] = faceNormal;
        if (Math.abs(nx) > 0.5) {
            return { ux: 0, uy: 1, uz: 0, vx: 0, vy: 0, vz: 1 };
        }
        if (Math.abs(ny) > 0.5) {
            return { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: 1 };
        }
        return { ux: 1, uy: 0, uz: 0, vx: 0, vy: 1, vz: 0 };
    }

    public static faceFillQuad(
        centre: Vector3,
        faceNormal: readonly [number, number, number],
        half: number,
        scaleFactor: number,
        colour: RGBA,
        pushFactor = 1.008,
    ): AttributeData {
        const [nx, ny, nz] = faceNormal;
        const offset = half * pushFactor;
        const fcx = centre.x + nx * offset;
        const fcy = centre.y + ny * offset;
        const fcz = centre.z + nz * offset;
        const span = half * scaleFactor;
        const { ux, uy, uz, vx, vy, vz } = DebugGeometryTemplates._getFaceBasis(faceNormal);

        const pt = (su: number, sv: number): [number, number, number] => [
            fcx + ux * su + vx * sv,
            fcy + uy * su + vy * sv,
            fcz + uz * su + vz * sv,
        ];

        const p0 = pt(-span, -span);
        const p1 = pt(span, -span);
        const p2 = pt(span, span);
        const p3 = pt(-span, span);

        return {
            indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
            custom: {
                position: [...p0, ...p1, ...p2, ...p3],
                colour: [
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                ],
            },
        };
    }

    public static faceFrameRibbon(
        centre: Vector3,
        faceNormal: readonly [number, number, number],
        half: number,
        outerScale: number,
        borderFraction: number,
        colour: RGBA,
        pushFactor = 1.011,
    ): AttributeData {
        const [nx, ny, nz] = faceNormal;
        const offset = half * pushFactor;
        const fcx = centre.x + nx * offset;
        const fcy = centre.y + ny * offset;
        const fcz = centre.z + nz * offset;
        const outer = half * outerScale;
        const inner = outer * Math.max(0.05, 1.0 - borderFraction);
        const { ux, uy, uz, vx, vy, vz } = DebugGeometryTemplates._getFaceBasis(faceNormal);

        const pt = (su: number, sv: number): [number, number, number] => [
            fcx + ux * su + vx * sv,
            fcy + uy * su + vy * sv,
            fcz + uz * su + vz * sv,
        ];

        const positions = [
            ...pt(-outer, -outer), // 0: O0
            ...pt(outer, -outer),  // 1: O1
            ...pt(outer, outer),   // 2: O2
            ...pt(-outer, outer),  // 3: O3
            ...pt(-inner, -inner), // 4: I0
            ...pt(inner, -inner),  // 5: I1
            ...pt(inner, inner),   // 6: I2
            ...pt(-inner, inner),  // 7: I3
        ];
        const colours: number[] = [];
        for (let i = 0; i < 8; ++i) {
            colours.push(colour.r, colour.g, colour.b, colour.a);
        }

        return {
            indices: new Uint32Array([
                0, 1, 5, 0, 5, 4,
                1, 2, 6, 1, 6, 5,
                2, 3, 7, 2, 7, 6,
                3, 0, 4, 3, 4, 7,
            ]),
            custom: {
                position: positions,
                colour: colours,
            },
        };
    }

    public static bounds(bounds: Bounds, colour: RGBA): AttributeData {
        return {
            indices: new Uint32Array([
                0, 1,
                1, 2,
                2, 3,
                3, 0,
                4, 5,
                5, 6,
                6, 7,
                7, 4,
                0, 4,
                1, 5,
                2, 6,
                3, 7,
            ]),
            custom: {
                position: [
                    bounds.min.x, bounds.min.y, bounds.min.z,
                    bounds.max.x, bounds.min.y, bounds.min.z,
                    bounds.max.x, bounds.min.y, bounds.max.z,
                    bounds.min.x, bounds.min.y, bounds.max.z,
                    bounds.min.x, bounds.max.y, bounds.min.z,
                    bounds.max.x, bounds.max.y, bounds.min.z,
                    bounds.max.x, bounds.max.y, bounds.max.z,
                    bounds.min.x, bounds.max.y, bounds.max.z,
                ],
                colour: [
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                    colour.r, colour.g, colour.b, colour.a,
                ],
            },
        };
    }

    public static circle(centre: Vector3, normal: Vector3, radius: number, colour: RGBA, steps: number = 8): AttributeData {
        const indices = [];
        const positions = [];
        const colours = [];

        const circlePoints = DebugGeometryTemplates._generateCirclePoints(centre, normal, radius, steps);
        for (let i = 0; i < steps; ++i) {
            const point = circlePoints[i];
            positions.push(point.x, point.y, point.z);
            indices.push(i, (i+1) % steps);
            colours.push(colour.r, colour.g, colour.b, colour.a);
        }

        return {
            indices: new Uint32Array(indices),
            custom: {
                position: positions,
                colour: colours,
            },
        };
    }

    public static torusRing(
        centre: Vector3,
        normal: Vector3,
        majorRadius: number,
        minorRadius: number,
        colour: RGBA,
        majorSteps: number = 72,
        minorSteps: number = 6,
    ): AttributeData {
        const n = normal.copy().normalise();
        const ref = Math.abs(n.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
        const u = Vector3.cross(ref, n).normalise();
        const v = Vector3.cross(n, u).normalise();

        const positions: number[] = [];
        const colours: number[] = [];
        const indices: number[] = [];

        for (let i = 0; i < majorSteps; ++i) {
            const theta = (i / majorSteps) * Math.PI * 2;
            const cosT = Math.cos(theta);
            const sinT = Math.sin(theta);

            const rx = u.x * cosT + v.x * sinT;
            const ry = u.y * cosT + v.y * sinT;
            const rz = u.z * cosT + v.z * sinT;

            const ringCx = centre.x + rx * majorRadius;
            const ringCy = centre.y + ry * majorRadius;
            const ringCz = centre.z + rz * majorRadius;

            for (let j = 0; j < minorSteps; ++j) {
                const phi = (j / minorSteps) * Math.PI * 2;
                const cosP = Math.cos(phi) * minorRadius;
                const sinP = Math.sin(phi) * minorRadius;

                positions.push(
                    ringCx + rx * cosP + n.x * sinP,
                    ringCy + ry * cosP + n.y * sinP,
                    ringCz + rz * cosP + n.z * sinP,
                );
                colours.push(colour.r, colour.g, colour.b, colour.a);
            }
        }

        for (let i = 0; i < majorSteps; ++i) {
            const nextI = (i + 1) % majorSteps;
            for (let j = 0; j < minorSteps; ++j) {
                const nextJ = (j + 1) % minorSteps;
                const a = i * minorSteps + j;
                const b = nextI * minorSteps + j;
                const c = nextI * minorSteps + nextJ;
                const d = i * minorSteps + nextJ;
                indices.push(a, b, c, a, c, d);
            }
        }

        return {
            indices: new Uint32Array(indices),
            custom: {
                position: positions,
                colour: colours,
            },
        };
    }

    public static dot(centre: Vector3, radius: number, colour: RGBA, normal?: Vector3): AttributeData {
        const indices: number[] = [];
        const positions: number[] = [];
        const colours: number[] = [];

        const addRing = (n: Vector3, r: number, steps: number = 16) => {
            const startIdx = positions.length / 3;
            const pts = DebugGeometryTemplates._generateCirclePoints(centre, n, r, steps);
            for (let i = 0; i < steps; ++i) {
                positions.push(pts[i].x, pts[i].y, pts[i].z);
                colours.push(colour.r, colour.g, colour.b, colour.a);
                indices.push(startIdx + i, startIdx + ((i + 1) % steps));
            }
        };

        // 3 orthogonal rings forming a 3D sphere
        addRing(new Vector3(1, 0, 0), radius, 16);
        addRing(new Vector3(0, 1, 0), radius, 16);
        addRing(new Vector3(0, 0, 1), radius, 16);

        if (normal) {
            addRing(normal.copy().normalise(), radius * 1.15, 16);
        }

        // Center 3D cross
        const crossRadius = radius * 1.35;
        const crossStart = positions.length / 3;
        const crossOffsets = [
            [-crossRadius, 0, 0], [crossRadius, 0, 0],
            [0, -crossRadius, 0], [0, crossRadius, 0],
            [0, 0, -crossRadius], [0, 0, crossRadius],
        ];
        for (let i = 0; i < crossOffsets.length; ++i) {
            positions.push(centre.x + crossOffsets[i][0], centre.y + crossOffsets[i][1], centre.z + crossOffsets[i][2]);
            colours.push(colour.r, colour.g, colour.b, colour.a);
        }
        indices.push(
            crossStart + 0, crossStart + 1,
            crossStart + 2, crossStart + 3,
            crossStart + 4, crossStart + 5,
        );

        return {
            indices: new Uint32Array(indices),
            custom: {
                position: positions,
                colour: colours,
            },
        };
    }

    public static cone(tipCentre: Vector3, tipHeight: number, normal: Vector3, radius: number, colour: RGBA, quarterSteps: number): AttributeData {
        const indices = [];
        const positions = [];
        const colours = [];

        const steps = quarterSteps * 4;
        const circleCentre = Vector3.add(tipCentre, Vector3.mulScalar(normal.copy().normalise(), -tipHeight));
        const circlePoints = DebugGeometryTemplates._generateCirclePoints(circleCentre, normal, radius, steps);

        // Add circle data
        for (let i = 0; i < steps; ++i) {
            const point = circlePoints[i];
            positions.push(point.x, point.y, point.z);
            indices.push(i, (i+1) % steps);
            colours.push(colour.r, colour.g, colour.b, colour.a);
        }
        // Add cone tip
        positions.push(tipCentre.x, tipCentre.y, tipCentre.z);
        colours.push(colour.r, colour.g, colour.b, colour.a);
        const tipIndex = steps;
        // Add cone lines
        for (let i = 0; i < 4; ++i) {
            const coneIndex = i * quarterSteps;
            indices.push(tipIndex, coneIndex);
        }

        return {
            indices: new Uint32Array(indices),
            custom: {
                position: positions,
                colour: colours,
            },
        };
    }

    public static arrow(start: Vector3, end: Vector3, colour: RGBA): AttributeData {
        const line = DebugGeometryTemplates.line(start, end, colour);
        const lineLength = Vector3.sub(end, start).magnitude();
        const coneHeight = 0.15 * lineLength;
        const coneRadius = 0.15 * coneHeight;

        const normal = Vector3.sub(end, start).normalise();
        const cone = DebugGeometryTemplates.cone(end, coneHeight, normal, coneRadius, colour, 1);
        
        return MergeAttributeData(line, cone);
    }

    public static COLOUR_MINOR: RGBA = { r: 0.5, g: 0.5, b: 0.5, a: 0.3 };
    public static COLOUR_MAJOR: RGBA = { r: 1.0, g: 1.0, b: 1.0, a: 0.3 };

    public static gridX(dimensions: Vector3, spacing?: number): RenderBuffer {
        const buffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        
        buffer.add(DebugGeometryTemplates.line(
            new Vector3(0, -dimensions.y / 2, -dimensions.z / 2),
            new Vector3(0, -dimensions.y / 2, dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(0, dimensions.y / 2, -dimensions.z / 2),
            new Vector3(0, dimensions.y / 2, dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(0, -dimensions.y / 2, -dimensions.z / 2),
            new Vector3(0, dimensions.y / 2, -dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(0, -dimensions.y / 2, dimensions.z / 2),
            new Vector3(0, dimensions.y / 2, dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        if (spacing) {
            ASSERT(spacing > 0.0);
            for (let y = -dimensions.y / 2; y < dimensions.y / 2; y += spacing) {
                buffer.add(DebugGeometryTemplates.line(
                    new Vector3(0, y, -dimensions.z / 2),
                    new Vector3(0, y, dimensions.z / 2),
                    DebugGeometryTemplates.COLOUR_MINOR,
                ));
            }

            for (let z = -dimensions.z / 2; z < dimensions.z / 2; z += spacing) {
                buffer.add(DebugGeometryTemplates.line(
                    new Vector3(0, -dimensions.y / 2, z),
                    new Vector3(0, dimensions.y / 2, z),
                    DebugGeometryTemplates.COLOUR_MINOR,
                ));
            }
        }

        return buffer;
    }

    public static gridY(dimensions: Vector3, spacing?: number): RenderBuffer {
        const buffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        
        buffer.add(DebugGeometryTemplates.line(
            new Vector3(-dimensions.x / 2, 0, -dimensions.z / 2),
            new Vector3(-dimensions.x / 2, 0, dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(dimensions.x / 2, 0, -dimensions.z / 2),
            new Vector3(dimensions.x / 2, 0, dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(-dimensions.x / 2, 0, -dimensions.z / 2),
            new Vector3(dimensions.x / 2, 0, -dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(-dimensions.x / 2, 0, dimensions.z / 2),
            new Vector3(dimensions.x / 2, 0, dimensions.z / 2),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        if (spacing) {
            ASSERT(spacing > 0.0);
            for (let x = -dimensions.x / 2; x < dimensions.x / 2; x += spacing) {
                buffer.add(DebugGeometryTemplates.line(
                    new Vector3(x, 0, -dimensions.z / 2),
                    new Vector3(x, 0, dimensions.z / 2),
                    DebugGeometryTemplates.COLOUR_MINOR,
                ));
            }

            for (let z = -dimensions.z / 2; z < dimensions.z / 2; z += spacing) {
                buffer.add(DebugGeometryTemplates.line(
                    new Vector3(-dimensions.x / 2, 0, z),
                    new Vector3(dimensions.x / 2, 0, z),
                    DebugGeometryTemplates.COLOUR_MINOR,
                ));
            }
        }

        return buffer;
    }

    public static gridZ(dimensions: Vector3, spacing?: number): RenderBuffer {
        const buffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        
        buffer.add(DebugGeometryTemplates.line(
            new Vector3(-dimensions.x / 2, -dimensions.y / 2, 0),
            new Vector3(-dimensions.x / 2, dimensions.y / 2, 0),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(dimensions.x / 2, -dimensions.y / 2, 0),
            new Vector3(dimensions.x / 2, dimensions.y / 2, 0),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(-dimensions.x / 2, -dimensions.y / 2, 0),
            new Vector3(dimensions.x / 2, -dimensions.y / 2, 0),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        buffer.add(DebugGeometryTemplates.line(
            new Vector3(-dimensions.x / 2, dimensions.y / 2, 0),
            new Vector3(dimensions.x / 2, dimensions.y / 2, 0),
            DebugGeometryTemplates.COLOUR_MAJOR,
        ));

        if (spacing) {
            ASSERT(spacing > 0.0);
            for (let x = -dimensions.x / 2; x < dimensions.x / 2; x += spacing) {
                buffer.add(DebugGeometryTemplates.line(
                    new Vector3(x, -dimensions.y / 2, 0),
                    new Vector3(x, dimensions.y / 2, 0),
                    DebugGeometryTemplates.COLOUR_MINOR,
                ));
            }

            for (let y = -dimensions.y / 2; y < dimensions.y / 2; y += spacing) {
                buffer.add(DebugGeometryTemplates.line(
                    new Vector3(-dimensions.x / 2, y, 0),
                    new Vector3(dimensions.x / 2, y, 0),
                    DebugGeometryTemplates.COLOUR_MINOR,
                ));
            }
        }

        return buffer;
    }

    public static meshWireframe(mesh: Mesh, colour: RGBA): RenderBuffer {
        const buffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);

        let v0: Vector3 = new Vector3(0, 0, 0);
        let v1: Vector3 = new Vector3(0, 0, 0);
        let v2: Vector3 = new Vector3(0, 0, 0);
        for (let triIndex = 0; triIndex < mesh.getTriangleCount(); ++triIndex) {
            ({ v0, v1, v2 } = mesh.getVertices(triIndex));
            buffer.add(DebugGeometryTemplates.line(
                v0, v1, colour,
            ));
            buffer.add(DebugGeometryTemplates.line(
                v1, v2, colour,
            ));
            buffer.add(DebugGeometryTemplates.line(
                v2, v0, colour,
            ));
        }

        return buffer;
    }

    public static voxelMeshWireframe(voxelMesh: VoxelMesh, colour: RGBA, voxelSize: number): RenderBuffer {
        const buffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);

        const dimensions = voxelMesh.getBounds().getDimensions();
        const gridOffset = new Vector3(
            dimensions.x % 2 === 0 ? 0 : -0.5,
            dimensions.y % 2 === 0 ? 0 : -0.5,
            dimensions.z % 2 === 0 ? 0 : -0.5,
        );
        for (const voxel of voxelMesh.getVoxels()) {
            buffer.add(DebugGeometryTemplates.cube(
                Vector3.mulScalar(Vector3.add(voxel.position, gridOffset), voxelSize), voxelSize, colour,
            ));
        }

        return buffer;
    }

    public static meshNormals(mesh: Mesh, colour: RGBA): RenderBuffer {
        const buffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);

        for (let triIndex = 0; triIndex < mesh.getTriangleCount(); ++triIndex) {
            const normalLength = 0.5;
            const vertices = mesh.getVertices(triIndex);
            const normals = mesh.getNormals(triIndex);
            const avgNormal = Vector3.add(normals.v0, normals.v1).add(normals.v2).divScalar(3.0);
            const tri = new Triangle(vertices.v0, vertices.v1, vertices.v2);
            const start = tri.getCentre();
            const end = Vector3.add(start, Vector3.mulScalar(avgNormal, normalLength));
            buffer.add(DebugGeometryTemplates.arrow(
                start,
                end,
                colour,
            ));
        }

        return buffer;
    }

    static _generateCirclePoints(centre: Vector3, normal: Vector3, radius: number, steps: number): Vector3[] {
        normal = normal.copy().normalise();

        const c = [{ i: 0, v: normal.x }, { i: 1, v: normal.y }, { i: 2, v: normal.z }];
        {
            let comps = c.sort((a, b) => {
                return b.v - a.v;
            }); // largest -> smallest
            comps[2].v = 0;
            const temp = comps[0].v;
            comps[0].v = comps[1].v;
            comps[1].v = temp;
            comps = c.sort((a, b) => {
                return a.i - b.i;
            });
        }
        const aVec = new Vector3(c[0].v, c[1].v, c[2].v);
        const bVec = Vector3.cross(normal, aVec);
        aVec.normalise();
        bVec.normalise();

        const circlePoints: Vector3[] = [];
        for (let i = 0; i < steps; ++i) {
            const t = i / steps * Math.PI * 2;
            const point = centre.copy()
                .add(Vector3.mulScalar(aVec, radius * Math.cos(t)))
                .add(Vector3.mulScalar(bVec, radius * Math.sin(t)));
            circlePoints.push(point);
        }
        return circlePoints;
    }
}
