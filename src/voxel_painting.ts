import { RGBA } from './colour';
import { VoxelEditGrid, VoxelEditInput } from './voxel_edit_engine';

export type TVoxelPaintTool = 'none' | 'eyedropper' | 'brush';

export const DEFAULT_PAINT_PALETTE: readonly string[] = [
    '#e63946',
    '#f4a261',
    '#e9c46a',
    '#2a9d8f',
    '#3a86ff',
    '#8338ec',
    '#ff006e',
    '#ffffff',
    '#cbd5e1',
    '#64748b',
    '#334155',
    '#0f172a',
    '#8d5524',
    '#c68642',
    '#f1c27d',
    '#52b788',
    '#1d4ed8',
    '#fbbf24',
];

function clamp01(v: number): number {
    if (!Number.isFinite(v)) {
        return 0;
    }
    return Math.max(0, Math.min(1, v));
}

export function normalizeHexColour(hex: string, fallback = '#3a86ff'): string {
    const trimmed = hex.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(trimmed)) {
        return trimmed;
    }
    if (/^#[0-9a-f]{3}$/.test(trimmed)) {
        return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
    }
    if (/^[0-9a-f]{3}$/.test(trimmed)) {
        return `#${trimmed[0]}${trimmed[0]}${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}`;
    }
    if (/^[0-9a-f]{6}$/.test(trimmed)) {
        return `#${trimmed}`;
    }
    return fallback;
}

export function rgbaToHex(colour: RGBA): string {
    const r = Math.round(clamp01(colour.r) * 255).toString(16).padStart(2, '0');
    const g = Math.round(clamp01(colour.g) * 255).toString(16).padStart(2, '0');
    const b = Math.round(clamp01(colour.b) * 255).toString(16).padStart(2, '0');
    return `#${r}${g}${b}`;
}

export function hexToRgba(hex: string, alpha = 1.0): RGBA {
    const normalized = normalizeHexColour(hex);
    const r = parseInt(normalized.slice(1, 3), 16) / 255;
    const g = parseInt(normalized.slice(3, 5), 16) / 255;
    const b = parseInt(normalized.slice(5, 7), 16) / 255;
    return {
        r,
        g,
        b,
        a: clamp01(alpha),
    };
}

export function rgbaToBytes(colour: RGBA): [number, number, number, number] {
    return [
        Math.round(clamp01(colour.r) * 255),
        Math.round(clamp01(colour.g) * 255),
        Math.round(clamp01(colour.b) * 255),
        Math.round(clamp01(colour.a) * 255),
    ];
}

export function pickVoxelColour(
    grid: VoxelEditGrid,
    pos: readonly [number, number, number],
): RGBA | null {
    const cell = grid.get(Math.round(pos[0]), Math.round(pos[1]), Math.round(pos[2]));
    if (!cell) {
        return null;
    }
    return {
        r: cell.colour.r,
        g: cell.colour.g,
        b: cell.colour.b,
        a: cell.colour.a,
    };
}

export function collectBrushVoxelPositions(params: {
    grid: VoxelEditGrid;
    centerPos: readonly [number, number, number];
    radius: number;
}): Array<[number, number, number]> {
    const { grid, centerPos } = params;
    const hx = Math.round(centerPos[0]);
    const hy = Math.round(centerPos[1]);
    const hz = Math.round(centerPos[2]);
    const r = Math.max(0, Math.min(32, Number.isFinite(params.radius) ? params.radius : 0));

    if (r < 0.5) {
        return grid.has(hx, hy, hz) ? [[hx, hy, hz]] : [];
    }

    const ceilR = Math.ceil(r);
    const rSq = r * r + 1e-6;
    const out: Array<[number, number, number]> = [];

    for (let dx = -ceilR; dx <= ceilR; ++dx) {
        const dx2 = dx * dx;
        for (let dy = -ceilR; dy <= ceilR; ++dy) {
            const dxy2 = dx2 + dy * dy;
            if (dxy2 > rSq) {
                continue;
            }
            for (let dz = -ceilR; dz <= ceilR; ++dz) {
                if (dxy2 + dz * dz > rSq) {
                    continue;
                }
                const vx = hx + dx;
                const vy = hy + dy;
                const vz = hz + dz;
                if (grid.has(vx, vy, vz)) {
                    out.push([vx, vy, vz]);
                }
            }
        }
    }

    return out;
}

export function collectBrushVoxelEdits(params: {
    grid: VoxelEditGrid;
    centerPos: readonly [number, number, number];
    radius: number;
    colour: RGBA;
}): {
    edits: VoxelEditInput[];
    positions: Array<[number, number, number]>;
} {
    const positions = collectBrushVoxelPositions({
        grid: params.grid,
        centerPos: params.centerPos,
        radius: params.radius,
    });

    const targetColour: RGBA = {
        r: clamp01(params.colour.r),
        g: clamp01(params.colour.g),
        b: clamp01(params.colour.b),
        a: clamp01(params.colour.a > 0 ? params.colour.a : 1.0),
    };

    const edits: VoxelEditInput[] = [];
    for (let i = 0; i < positions.length; ++i) {
        const [x, y, z] = positions[i];
        edits.push({
            x,
            y,
            z,
            colour: { ...targetColour },
        });
    }

    return { edits, positions };
}
