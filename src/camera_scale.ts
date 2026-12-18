export const MIN_ORBIT_DISTANCE = 1e-250;
export const MAX_ORBIT_DISTANCE = 1e250;

export const MIN_CAMERA_SCALE = 1e-240;
export const MAX_CAMERA_SCALE = 1e240;

const DEFAULT_REFERENCE_DISTANCE = 4.0;

export function clampOrbitDistance(distance: number): number {
    if (!Number.isFinite(distance)) {
        return distance > 0 ? MAX_ORBIT_DISTANCE : DEFAULT_REFERENCE_DISTANCE;
    }
    if (distance <= 0) {
        return MIN_ORBIT_DISTANCE;
    }
    return Math.min(MAX_ORBIT_DISTANCE, Math.max(MIN_ORBIT_DISTANCE, distance));
}

export const ORIGIN_AXIS_ARROW_LENGTH = 0.125;

export function computeOriginAxisWorldScale(distance: number, isCharacterMode = false): number {
    if (isCharacterMode) {
        return 1.0;
    }
    const safeDist = clampOrbitDistance(distance);
    // Keep the 0.125-unit arrows within 0.12 * distance so all 3 axes and arrowheads stay
    // inside the near plane (~45% of half-viewport height) even at 1e+240 zoom-in.
    return Math.min(1.0, (0.12 / ORIGIN_AXIS_ARROW_LENGTH) * safeDist);
}

/**
 * Anchors the horizon grid center intersection at world (0, 0) so the origin XYZ axes
 * always sit directly on the major grid cross at every zoom level.
 */
export function computeHorizonGridOriginXZ(): readonly [number, number] {
    return [0.0, 0.0];
}

export function wrapHorizonGridAnchoredCells(
    worldCoord: number,
    originCoord: number,
    unitSize: number,
    periodCells: number,
): number {
    const originCells = originCoord / unitSize;
    const deltaCells = Math.abs(worldCoord - originCoord) / unitSize;
    const exactCells = deltaCells < 1e13 ?
        (worldCoord - originCoord) / unitSize :
        (Math.abs(originCells) < 1e13 ? ((worldCoord / unitSize) - originCells) : (worldCoord / unitSize));
    return exactCells - Math.round(exactCells / periodCells) * periodCells;
}

export function clampCameraScale(scale: number): number {
    if (!Number.isFinite(scale)) {
        return scale > 0 ? MAX_CAMERA_SCALE : 1.0;
    }
    if (scale <= 0) {
        return MIN_CAMERA_SCALE;
    }
    return Math.min(MAX_CAMERA_SCALE, Math.max(MIN_CAMERA_SCALE, scale));
}

export function distanceToCameraScale(
    distance: number,
    defaultDistance = DEFAULT_REFERENCE_DISTANCE,
): number {
    const safeDefault = Number.isFinite(defaultDistance) && defaultDistance > 0 ?
        defaultDistance :
        DEFAULT_REFERENCE_DISTANCE;
    const safeDist = clampOrbitDistance(distance);
    const raw = safeDefault / safeDist;
    return clampCameraScale(raw);
}

export function cameraScaleToDistance(
    scale: number,
    defaultDistance = DEFAULT_REFERENCE_DISTANCE,
): number {
    const safeDefault = Number.isFinite(defaultDistance) && defaultDistance > 0 ?
        defaultDistance :
        DEFAULT_REFERENCE_DISTANCE;
    const safeScale = clampCameraScale(scale);
    return clampOrbitDistance(safeDefault / safeScale);
}

export interface IFormattedCameraScale {
    display: string;
    full: string;
}

function trimTrailingDecimalZeros(str: string): string {
    if (!str.includes('.')) {
        return str;
    }
    return str.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

function formatCompactExponential(value: number, sigDigits = 4): string {
    const raw = value.toExponential(Math.max(0, sigDigits - 1));
    const match = raw.match(/^([0-9.]+)e([+-]\d+)$/i);
    if (!match) {
        return raw;
    }
    const mantissa = trimTrailingDecimalZeros(match[1]);
    return `${mantissa}e${match[2]}`;
}

export function formatCameraScale(scale: number): IFormattedCameraScale {
    const safe = clampCameraScale(scale);

    // Compact decimal for normal human-readable range [0.0001, 1,000,000)
    if (safe >= 1e-4 && safe < 1e6) {
        const rounded = Number(safe.toPrecision(4));
        const display = rounded >= 1e6 ?
            formatCompactExponential(rounded, 4) :
            trimTrailingDecimalZeros(rounded.toPrecision(4).includes('e') ? rounded.toFixed(8) : String(rounded));
        return {
            display,
            full: display,
        };
    }

    // Extreme numbers (many zeroes before or after decimal point):
    // Keep display compact (scientific notation) so layout never overflows or breaks.
    const compact = formatCompactExponential(safe, 4);

    // Build an expanded decimal tooltip only if reasonably sized; otherwise use scientific notation.
    let full = compact;
    if (safe >= 1e6 && safe < 1e21) {
        full = `${Math.round(safe).toLocaleString('en-US')} (${compact})`;
    } else if (safe < 1e-4 && safe >= 1e-18) {
        const exp = Math.floor(Math.log10(safe));
        const decimals = Math.min(20, Math.abs(exp) + 3);
        const fixed = trimTrailingDecimalZeros(safe.toFixed(decimals));
        full = `${fixed} (${compact})`;
    }

    return {
        display: compact,
        full,
    };
}

/**
 * Parses user-entered camera scale strings including:
 * - Decimals with dot or comma ("0.0000001", "0,0000001")
 * - Spaces / underscores / NBSP separators ("1 000 000", "1_000_000")
 * - Trailing "x" / "×" multiplier or "%" percentage ("250x", "200%")
 * - Scientific notation ("1e50", "2.5e-120")
 * - Very long zero chains beyond float64 literal range ("1" + 400 zeroes, "0." + 400 zeroes + "1")
 */
export function parseCameraScaleInput(raw: string): number | null {
    if (typeof raw !== 'string') {
        return null;
    }

    let text = raw.trim();
    if (!text) {
        return null;
    }

    let isPercent = false;
    if (text.endsWith('%')) {
        isPercent = true;
        text = text.slice(0, -1).trim();
    } else if (text.endsWith('x') || text.endsWith('X') || text.endsWith('×')) {
        text = text.slice(0, -1).trim();
    }

    // Remove grouping spaces/underscores/apostrophes and normalize comma decimal separator
    text = text.replace(/[\s_\u00A0\u202F']/g, '').replace(/,/g, '.');
    if (!text) {
        return null;
    }

    // Reject multiple decimal points or invalid characters
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
        return null;
    }

    // Reject non-positive signs or zero values
    if (text.startsWith('-')) {
        return null;
    }
    const unsigned = text.startsWith('+') ? text.slice(1) : text;
    const [mantissaPart] = unsigned.split(/[eE]/);
    if (!/[1-9]/.test(mantissaPart)) {
        return null;
    }

    let parsed = Number(unsigned);
    if (!Number.isFinite(parsed)) {
        // Positive overflow in Number() -> clamp cleanly to MAX_CAMERA_SCALE
        return MAX_CAMERA_SCALE;
    }
    if (parsed === 0) {
        // Positive non-zero digits underflowed Number() -> clamp cleanly to MIN_CAMERA_SCALE
        return MIN_CAMERA_SCALE;
    }

    if (isPercent) {
        parsed /= 100;
        if (parsed === 0) {
            return MIN_CAMERA_SCALE;
        }
    }

    return clampCameraScale(parsed);
}

export function computeStageFramingDistance(
    halfExtents: { x: number; y: number; z: number },
    fovRadians: number,
    aspect: number,
    isPerspective: boolean,
): number {
    const rx = Math.max(0, halfExtents.x);
    const ry = Math.max(0, halfExtents.y);
    const rz = Math.max(0, halfExtents.z);
    const radius = Math.max(1e-6, Math.hypot(rx, ry, rz));
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? Math.max(0.25, aspect) : 1.0;

    if (!isPerspective) {
        return clampOrbitDistance((radius * 1.45 * 3.6) / Math.min(1.0, safeAspect));
    }

    const halfFovY = Math.max(0.05, Math.min(Math.PI * 0.45, fovRadians * 0.5));
    const halfFovX = Math.atan(Math.tan(halfFovY) * safeAspect);
    const limitingHalfFov = Math.min(halfFovX, halfFovY);
    return clampOrbitDistance((radius * 1.45) / Math.sin(limitingHalfFov));
}

