import { len, scale, sub, type Vec3 } from './vec3';
import {
    children,
    indexLeaves,
    indexedNeighborDepths,
    nodeDir,
    nodeSize,
    type QNode,
} from './planetGrid';

type TreeNode = QNode & { children: TreeNode[] | null };

export class QuadtreeState {
    private roots: TreeNode[] = Array.from({ length: 6 }, (_, face) => ({
        face,
        depth: 0,
        ix: 0,
        iz: 0,
        children: null,
    }));
    private leaves: TreeNode[] = this.roots;
    private leafView: QNode[] = this.roots;
    private initialized = false;

    constructor(
        private maxDepth: number,
        private splitK: number
    ) {}

    update(shipPos: Vec3, radius: number): { leaves: QNode[]; changed: boolean } {
        let changed = !this.initialized;
        for (const root of this.roots) {
            changed = this.updateNode(root, shipPos, radius) || changed;
        }
        if (changed) {
            this.balance();
            this.leaves = this.collectLeaves();
            this.leafView = this.leaves.map(({ face, depth, ix, iz }) => ({ face, depth, ix, iz }));
        }
        this.initialized = true;
        return { leaves: this.leafView, changed };
    }

    private updateNode(n: TreeNode, shipPos: Vec3, radius: number): boolean {
        const dist = len(sub(shipPos, scale(nodeDir(n), radius)));
        const shouldSplit = n.depth < this.maxDepth && dist < this.splitK * nodeSize(n, radius);
        if (shouldSplit) {
            let changed = false;
            if (!n.children) {
                n.children = children(n).map((child) => ({ ...child, children: null }));
                changed = true;
            }
            for (const child of n.children) {
                changed = this.updateNode(child, shipPos, radius) || changed;
            }
            return changed;
        }
        if (!n.children) return false;
        n.children = null;
        return true;
    }

    private balance(): void {
        for (let pass = 0; pass < this.maxDepth + 2; pass++) {
            const leaves = this.collectLeaves();
            const index = indexLeaves(leaves);
            const toSplit = leaves.filter(
                (n) => Math.max(...indexedNeighborDepths(n, index)) > n.depth + 1
            );
            if (toSplit.length === 0) return;
            for (const n of toSplit) {
                n.children = children(n).map((child) => ({ ...child, children: null }));
            }
        }
    }

    private collectLeaves(): TreeNode[] {
        const leaves: TreeNode[] = [];
        const visit = (n: TreeNode): void => {
            if (n.children) for (const child of n.children) visit(child);
            else leaves.push(n);
        };
        for (const root of this.roots) visit(root);
        return leaves;
    }
}
