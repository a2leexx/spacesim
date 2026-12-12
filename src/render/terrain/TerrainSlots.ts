import type { QNode } from '../../sim/planetGrid';
import { terrainTileKey } from './TerrainTypes';

export class TerrainSlots {
    private slots = new Map<string, number>();
    private free: number[];

    constructor(capacity: number) {
        this.free = Array.from({ length: capacity }, (_, i) => capacity - 1 - i);
    }

    slotOf(node: QNode): number | undefined {
        return this.slots.get(terrainTileKey(node));
    }

    has(node: QNode): boolean {
        return this.slots.has(terrainTileKey(node));
    }

    keys(): Iterable<string> {
        return this.slots.keys();
    }

    ensure(nodes: readonly QNode[]): boolean {
        let need = 0;
        for (const n of nodes) if (!this.slots.has(terrainTileKey(n))) need++;
        if (need > this.free.length) return false;
        for (const n of nodes) {
            const key = terrainTileKey(n);
            if (!this.slots.has(key)) this.slots.set(key, this.free.pop()!);
        }
        return true;
    }

    release(keys: Iterable<string>): void {
        for (const key of keys) {
            const slot = this.slots.get(key);
            if (slot === undefined) continue;
            this.slots.delete(key);
            this.free.push(slot);
        }
    }
}
