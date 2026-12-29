import { deflateRawSync, inflateRawSync } from 'node:zlib';

const OPEN_DAYS = 2;

/**
 * What a town writes much of and a reader wants a day of: the latest days lie open, the others are
 * packed and opened when somebody asks. A page is plain data.
 */
export class DayPages<T> {
  private readonly open = new Map<number, T>();
  private readonly packed = new Map<number, Buffer>();
  /** Old days somebody looked at last. */
  private readonly looked = new Map<number, T>();

  constructor(private readonly fresh: () => T) {}

  /** The page to write on. */
  write(day: number): T {
    const page = this.open.get(day) ?? this.read(day) ?? this.fresh();
    if (!this.open.has(day)) {
      this.open.set(day, page);
      this.packed.delete(day);
      this.looked.delete(day);
      for (const old of [...this.open.keys()].sort((a, b) => a - b).slice(0, -OPEN_DAYS)) {
        this.packed.set(old, deflateRawSync(JSON.stringify(this.open.get(old)), { level: 3 }));
        this.open.delete(old);
      }
    }
    return page;
  }

  read(day: number): T | undefined {
    const near = this.open.get(day) ?? this.looked.get(day);
    if (near !== undefined) return near;
    const packed = this.packed.get(day);
    if (packed === undefined) return undefined;
    const page = JSON.parse(inflateRawSync(packed).toString('utf8')) as T;
    this.looked.set(day, page);
    for (const old of [...this.looked.keys()].slice(0, -OPEN_DAYS)) this.looked.delete(old);
    return page;
  }
}
