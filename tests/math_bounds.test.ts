import { Bounds } from '../src/bounds';
import {
    AppMath,
    between,
    ceilToNearest,
    checkNaN,
    clamp,
    floorToNearest,
    mapRange,
    roundToNearest,
    SmoothVariable,
    SmoothVectorVariable,
    wayThrough,
} from '../src/math';
import { MathUtil } from '../src/util/math_util';
import { Vector3 } from '../src/vector';

test('Bounds extends by points/volumes and computes centre and dimensions', () => {
    const b = Bounds.getInfiniteBounds();
    b.extendByPoint(new Vector3(-2, 1, 4));
    b.extendByPoint(new Vector3(6, 5, 10));
    expect(b.min.toArray()).toEqual([-2, 1, 4]);
    expect(b.max.toArray()).toEqual([6, 5, 10]);
    expect(b.getDimensions().toArray()).toEqual([8, 4, 6]);
    expect(b.getCentre().toArray()).toEqual([2, 3, 7]);

    const other = new Bounds(new Vector3(-5, 0, 2), new Vector3(3, 12, 8));
    b.extendByVolume(other);
    expect(b.min.toArray()).toEqual([-5, 0, 2]);
    expect(b.max.toArray()).toEqual([6, 12, 10]);
});

test('AppMath and numeric helpers handle standard and edge cases', () => {
    expect(AppMath.lerp(0, 10, 20)).toBe(10);
    expect(AppMath.lerp(0.5, 10, 20)).toBe(15);
    expect(AppMath.lerp(1, 10, 20)).toBe(20);
    expect(AppMath.nearlyEqual(1.0, 1.00001)).toBe(true);
    expect(AppMath.nearlyEqual(1.0, 1.01)).toBe(false);
    expect(AppMath.degreesToRadians(180)).toBeCloseTo(Math.PI);
    expect(AppMath.uint8(0)).toBe(0);
    expect(AppMath.uint8(1)).toBe(255);
    expect(AppMath.largestPowerOfTwoLessThanN(16)).toBe(4);

    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(5, 0, 10)).toBe(5);
    expect(floorToNearest(13, 8)).toBe(8);
    expect(ceilToNearest(13, 8)).toBe(16);
    expect(roundToNearest(13, 8)).toBe(16);
    expect(between(5, 0, 10)).toBe(true);
    expect(between(0, 0, 10)).toBe(true);
    expect(between(11, 0, 10)).toBe(false);
    expect(mapRange(5, 0, 10, 100, 200)).toBe(150);
    expect(wayThrough(25, 0, 100)).toBe(0.25);

    expect(() => checkNaN(0, 1, -2.5)).not.toThrow();
    expect(() => checkNaN(0, NaN)).toThrow();
});

test('SmoothVariable supports clamped linear and log-space smoothing', () => {
    const linear = new SmoothVariable(0, 0.5);
    linear.setClamp(0, 10);
    linear.setTarget(100);
    expect(linear.getTarget()).toBe(10);
    expect(linear.isMoving()).toBe(true);
    linear.tick();
    expect(linear.getActual()).toBeCloseTo(5);

    const logVar = new SmoothVariable(1, 0.5);
    logVar.setClamp(0.01, 1000);
    logVar.setLogSpace(true);
    logVar.setTarget(16);
    logVar.tick();
    expect(logVar.getActual()).toBeCloseTo(4);
    for (let i = 0; i < 40; ++i) {
        logVar.tick();
    }
    expect(logVar.isMoving()).toBe(false);
    expect(logVar.getActual()).toBe(16);
});

test('SmoothVectorVariable approaches target smoothly', () => {
    const sv = new SmoothVectorVariable(new Vector3(0, 0, 0), 0.5);
    sv.setTarget(new Vector3(10, -4, 6));
    expect(sv.isMoving()).toBe(true);
    sv.tick();
    expect(sv.getActual().x).toBeCloseTo(5);
    expect(sv.getActual().y).toBeCloseTo(-2);
    expect(sv.getActual().z).toBeCloseTo(3);
    for (let i = 0; i < 40; ++i) {
        sv.tick();
    }
    expect(sv.isMoving()).toBe(false);
});

test('MathUtil wraps signed and unsigned 8-bit and 32-bit integers accurately', () => {
    expect(MathUtil.uint8(255)).toBe(255);
    expect(MathUtil.uint8(256)).toBe(0);
    expect(MathUtil.int8(127)).toBe(127);
    expect(MathUtil.int8(128)).toBe(-128);
    expect(MathUtil.int8(255)).toBe(-1);
    expect(MathUtil.uint32(-1)).toBe(4294967295);
    expect(MathUtil.int32(0x7fffffff)).toBe(2147483647);
    expect(MathUtil.int32(0x80000000)).toBe(-2147483648);
});
