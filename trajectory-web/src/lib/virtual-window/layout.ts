import type {
  VirtualLayout,
  VirtualLayoutOptions,
  VirtualAnchor,
} from "./model.ts";
import {
  DEFAULT_VIRTUAL_ITEM_HEIGHT,
  DEFAULT_MAX_MEASUREMENTS,
  finitePositive,
  boundedIndex,
} from "./model.ts";
const CORRECTION_BLOCK_SIZE = 64;
interface Measurement {
  index: number;
  height: number;
}

class MeasuredLayout<Key> {
  private keys: readonly Key[] = [];
  private blockCount = 0;
  private fenwick = new Float64Array(1);
  private correctionsByBlock = new Map<number, Map<number, number>>();
  private readonly measurements = new Map<Key, Measurement>();
  readonly estimate: number;
  private readonly measurementLimit: number;
  constructor({
    itemKeys = [],
    estimatedHeight = DEFAULT_VIRTUAL_ITEM_HEIGHT,
    maxMeasurements = DEFAULT_MAX_MEASUREMENTS,
  }: VirtualLayoutOptions<Key>) {
    this.estimate = finitePositive(
      estimatedHeight,
      DEFAULT_VIRTUAL_ITEM_HEIGHT,
    );
    this.measurementLimit = Math.max(0, Math.trunc(maxMeasurements) || 0);
    this.setItems(itemKeys);
  }
  get count() {
    return this.keys.length;
  }
  get measuredCount() {
    return this.measurements.size;
  }
  fenwickAdd(blockIndex: number, delta: number): void {
    for (
      let cursor = blockIndex + 1;
      cursor < this.fenwick.length;
      cursor += cursor & -cursor
    ) {
      this.fenwick[cursor] += delta;
    }
  }

  fenwickPrefix(blockEnd: number): number {
    let sum = 0;
    for (let cursor = blockEnd; cursor > 0; cursor -= cursor & -cursor)
      sum += this.fenwick[cursor];
    return sum;
  }

  changeCorrection(index: number, delta: number): void {
    if (!delta || index < 0 || index >= this.keys.length) return;
    const blockIndex = Math.floor(index / CORRECTION_BLOCK_SIZE);
    let block = this.correctionsByBlock.get(blockIndex);
    if (!block) {
      block = new Map();
      this.correctionsByBlock.set(blockIndex, block);
    }
    const next = (block.get(index) ?? 0) + delta;
    if (Math.abs(next) < 0.01) block.delete(index);
    else block.set(index, next);
    if (block.size === 0) this.correctionsByBlock.delete(blockIndex);
    this.fenwickAdd(blockIndex, delta);
  }

  rebuildCorrections(): void {
    this.blockCount = Math.ceil(this.keys.length / CORRECTION_BLOCK_SIZE);
    this.fenwick = new Float64Array(this.blockCount + 1);
    this.correctionsByBlock = new Map<number, Map<number, number>>();
    for (const [key, measurement] of this.measurements) {
      const index = measurement.index;
      if (index < 0 || index >= this.keys.length || this.keys[index] !== key)
        continue;
      const delta = measurement.height - this.estimate;
      this.changeCorrection(index, delta);
    }
  }

  setItems(nextKeys: readonly Key[]): boolean {
    const normalized: readonly Key[] = Array.isArray(nextKeys) ? nextKeys : [];
    if (normalized === this.keys) return false;

    const nextIndexByKey = new Map<Key, number>();
    for (let index = 0; index < normalized.length; index += 1)
      nextIndexByKey.set(normalized[index], index);

    for (const [key, measurement] of this.measurements) {
      const index = nextIndexByKey.get(key);
      if (index == null) this.measurements.delete(key);
      else measurement.index = index;
    }
    this.keys = normalized;
    this.rebuildCorrections();
    return true;
  }

  offsetForIndex(index: number): number {
    const end = boundedIndex(index, this.keys.length);
    const fullBlocks = Math.floor(end / CORRECTION_BLOCK_SIZE);
    const partialItems = end % CORRECTION_BLOCK_SIZE;
    let correction = this.fenwickPrefix(fullBlocks);
    if (partialItems) correction += this.partialCorrection(fullBlocks, end);
    return end * this.estimate + correction;
  }

  private partialCorrection(blockIndex: number, end: number): number {
    const block = this.correctionsByBlock.get(blockIndex);
    if (!block) return 0;
    let correction = 0;
    for (const [index, delta] of block) {
      if (index < end) correction += delta;
    }
    return correction;
  }

  findIndexAt(offset: number): number {
    if (!this.keys.length) return 0;
    const target = Math.max(0, Number.isFinite(offset) ? offset : 0);
    let low = 0;
    let high = this.keys.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.offsetForIndex(middle + 1) <= target) low = middle + 1;
      else high = middle;
    }
    return Math.min(low, this.keys.length - 1);
  }

  measure(key: Key, rawHeight: number, indexHint?: number): boolean {
    const height = finitePositive(rawHeight, 0);
    if (!height || this.measurementLimit === 0) return false;
    const index = this.measurementIndex(key, indexHint);
    if (index < 0) return false;

    const previous = this.measurements.get(key);
    if (previous && Math.abs(previous.height - height) < 0.5) {
      this.measurements.delete(key);
      this.measurements.set(key, previous);
      return false;
    }

    if (previous)
      this.changeCorrection(previous.index, this.estimate - previous.height);
    this.changeCorrection(index, height - this.estimate);
    this.measurements.delete(key);
    this.measurements.set(key, { index, height });

    this.evictMeasurements();
    return true;
  }

  private measurementIndex(key: Key, indexHint?: number): number {
    const hinted =
      typeof indexHint === "number" && Number.isInteger(indexHint)
        ? indexHint
        : -1;
    return hinted >= 0 && this.keys[hinted] === key
      ? hinted
      : this.keys.indexOf(key);
  }

  private evictMeasurements(): void {
    while (this.measurements.size > this.measurementLimit) {
      const oldest = this.measurements.entries().next();
      if (oldest.done) break;
      const [oldestKey, oldestMeasurement] = oldest.value;
      this.changeCorrection(
        oldestMeasurement.index,
        this.estimate - oldestMeasurement.height,
      );
      this.measurements.delete(oldestKey);
    }
  }

  anchorAt(offset: number): VirtualAnchor<Key> | null {
    if (!this.keys.length) return null;
    const index = this.findIndexAt(offset);
    return {
      key: this.keys[index],
      index,
      offsetWithinItem: Math.max(0, offset - this.offsetForIndex(index)),
    };
  }

  indexOfKey(key: Key): number {
    const measurement = this.measurements.get(key);
    if (measurement && this.keys[measurement.index] === key)
      return measurement.index;
    return this.keys.indexOf(key);
  }
}
export function createVirtualLayout<Key = string>(
  options: VirtualLayoutOptions<Key> = {},
): VirtualLayout<Key> {
  const layout = new MeasuredLayout(options);
  return {
    get count() {
      return layout.count;
    },
    get measuredCount() {
      return layout.measuredCount;
    },
    get totalHeight() {
      return layout.offsetForIndex(layout.count);
    },
    estimatedHeight: layout.estimate,
    offsetForIndex: (index) => layout.offsetForIndex(index),
    findIndexAt: (offset) => layout.findIndexAt(offset),
    anchorAt: (offset) => layout.anchorAt(offset),
    indexOfKey: (key) => layout.indexOfKey(key),
    measure: (key, height, index) => layout.measure(key, height, index),
    setItems: (keys) => layout.setItems(keys),
  };
}
