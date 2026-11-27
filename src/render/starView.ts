import * as THREE from 'three';
import { sub, type Vec3 } from '../sim/vec3';
import { bodyPosition } from '../sim/world';
import type { Game } from '../game';

export const STAR_GLOW = 4;

// Sprite world size: the core disk (1/STAR_GLOW of the width) equals 2*radius,
// so it subtends the star's true angular size; the rest is the glow halo.
export function starSpriteScale(radius: number): number {
    return 2 * radius * STAR_GLOW;
}

function makeGlowTexture(): THREE.Texture {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    const core = 1 / STAR_GLOW; // core edge as a fraction of the gradient radius
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(core * 0.85, 'rgba(255,248,230,1)');
    g.addColorStop(core, 'rgba(255,224,160,0.9)');
    g.addColorStop(0.5, 'rgba(255,190,90,0.25)');
    g.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
}

// Visible disks for every star: billboard sprites at the true positions,
// core at the true angular size, additive glow halo.
export class StarView {
    private sprites = new Map<string, THREE.Sprite>();
    private texture = makeGlowTexture();

    constructor(private scene: THREE.Scene) {}

    update(game: Game, origin: Vec3): void {
        for (const b of game.fullWorld.bodies) {
            if (b.kind !== 'star') continue;
            let sprite = this.sprites.get(b.id);
            if (!sprite) {
                const mat = new THREE.SpriteMaterial({
                    map: this.texture,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false,
                    transparent: true,
                });
                sprite = new THREE.Sprite(mat);
                const s = starSpriteScale(b.radius);
                sprite.scale.set(s, s, 1);
                this.sprites.set(b.id, sprite);
                this.scene.add(sprite);
            }
            const p = sub(bodyPosition(game.fullWorld, b.id, game.time), origin);
            sprite.position.set(p.x, p.y, p.z);
        }
    }
}
