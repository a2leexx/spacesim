import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './game';
import { createUniverseWorld } from './content/world';
import { SceneManager } from './render/scene';
import { Input } from './ui/input';
import { Hud } from './ui/hud';
import { TouchControls } from './ui/touch';
import { Map3DView } from './ui/map3d';
import { dist } from './sim/vec3';
import { bodyPosition } from './sim/world';

async function boot(): Promise<void> {
    await RAPIER.init();
    const app = document.querySelector<HTMLDivElement>('#app')!;
    app.innerHTML =
        '<div id="view"></div>' +
        '<pre id="hud"></pre>' +
        '<div id="help">mouse: orbit/zoom · W/S pitch · A/D yaw · Q/E roll · Shift/Ctrl throttle · Z full · X cut · T sas · G/H pro/retro · N/B normal/anti · R/F radial out/in · &lt;/&gt; warp · M map · P physics debug · ` reset ref</div>';

    const scene = new SceneManager(document.querySelector<HTMLDivElement>('#view')!);
    const game = new Game(createUniverseWorld());
    const map = new Map3DView(app, scene.mapRenderer(), scene.surfaceMaterials());
    const input = new Input();
    input.attach();
    new TouchControls(app, input);
    const hud = new Hud(document.querySelector<HTMLPreElement>('#hud')!);

    let last = performance.now();
    const loop = (now: number): void => {
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        game.command = input.consume();
        game.update(dt);
        scene.render(game);

        const h = game.hudValues();
        let targetLine = '';
        if (game.target) {
            const tp = bodyPosition(game.fullWorld, game.target.id, game.time);
            const d = dist(game.ship.r, tp);
            targetLine = `target: ${game.target.name}   dist: ${(d / 1.496e10).toFixed(3)} AU`;
        }
        hud.update(h, game.warp, game.hudRef().name, game.ship.throttle, game.sasMode, targetLine);

        map.setVisible(game.view === 'map');
        if (game.view === 'map') map.update(game);

        requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
}

void boot();
