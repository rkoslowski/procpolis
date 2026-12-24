import { describe, expect, it, vi } from 'vitest';

import { Building } from '../../layout/buildings';
import { buildModel, modelOf, pack, sectionOf, unpack, type Order, type Parcel } from './numbered';
import { Style } from './section';
import { Workshop } from './workshop';

const HOUSE = modelOf(Building.Text, 1);

/** A worker that finishes an order when it is told to. */
class SlowBuilder {
  readonly orders: Order[] = [];
  private readonly listeners = new Map<string, (event: unknown) => void>();

  postMessage(order: Order): void {
    this.orders.push(order);
  }

  addEventListener(name: string, listener: (event: unknown) => void): void {
    this.listeners.set(name, listener);
  }

  finish(order: Order): void {
    this.listeners.get('message')?.({ data: pack(order) });
  }

  fail(): void {
    this.listeners.get('error')?.({});
  }
}

const start = (): { workshop: Workshop; builder: SlowBuilder } => {
  const builder = new SlowBuilder();
  return { workshop: new Workshop(() => builder), builder };
};

describe('models as parcels', () => {
  it.each([HOUSE, sectionOf(0b0101, 1, 5, Style.Tenement)])('come back the same: %i', (model) => {
    const { geometry, triangles } = buildModel(model, true);
    const parcel: Parcel = structuredClone(pack({ model, detailed: true }));
    const back = unpack(parcel);
    expect(back.triangles).toBe(triangles);
    expect(back.geometry.index?.array).toEqual(geometry.index?.array);
    expect(Object.keys(back.geometry.attributes)).toEqual(Object.keys(geometry.attributes));
    for (const [name, { array, itemSize }] of Object.entries(geometry.attributes)) {
      expect(back.geometry.getAttribute(name).array).toEqual(array);
      expect(back.geometry.getAttribute(name).itemSize).toBe(itemSize);
    }
    expect(parcel.eaves).toBeGreaterThan(0);
    expect(parcel.eaves).toBeLessThanOrEqual(1);
  });
});

describe('Workshop', () => {
  it('orders each model once, and hands it out once', () => {
    const { workshop, builder } = start();
    const order = { model: HOUSE, detailed: false };
    workshop.order(order);
    workshop.order(order);
    expect(builder.orders).toEqual([order]);
    expect(workshop.hasNews).toBe(false);
    builder.finish(order);
    expect(workshop.hasNews).toBe(true);
    expect(workshop.take()).toHaveLength(1);
    expect(workshop.take()).toHaveLength(0);
  });

  it('keeps the list short, and goes on when something is finished', () => {
    const { workshop, builder } = start();
    const orders = Array.from({ length: 20 }, (_, i) => ({
      model: modelOf(Building.Text, i % 5) + 100 * i,
      detailed: false,
    }));
    for (const order of orders) {
      workshop.order(order);
    }
    expect(builder.orders).toHaveLength(8);
    const another = { model: HOUSE, detailed: true };
    workshop.order(another);
    expect(builder.orders).toHaveLength(8);
    builder.finish({ model: modelOf(Building.Text, 0), detailed: false });
    workshop.order(another);
    expect(builder.orders).toHaveLength(9);
  });

  it('builds here if there is no worker, for a short time at once', () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue();
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    const { workshop, builder } = start();
    const none = new Workshop(() => {
      throw new Error('refused');
    });
    builder.fail();
    expect(warn).toHaveBeenCalledTimes(2);
    for (const each of [workshop, none]) {
      time.mockReturnValue(0);
      each.take();
      each.order({ model: HOUSE, detailed: false });
      time.mockReturnValue(6);
      each.order({ model: HOUSE, detailed: true });
      expect(each.take().map(({ detailed }) => detailed)).toEqual([false]);
    }
    expect(builder.orders).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
