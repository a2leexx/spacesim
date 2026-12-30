import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './game';
import { createUniverseWorld } from './content/world';
import { SceneManager } from './render/scene';
import { Input } from './ui/input';
import { Hud, fmt, fmtTime } from './ui/hud';
import { TouchControls } from './ui/touch';
import { Map3DView } from './ui/map3d';
import { GameMenu } from './ui/GameMenu';
import { loadRenderSettings, saveRenderSettings } from './render/renderSettings';
import { dist } from './sim/vec3';
import { bodyPosition, type World } from './sim/world';
import { createGameSave, type GameSave, type WorldId } from './save/gameSave';
import { readSave, writeSave, clearSave } from './save/saveStore';

// Autosave cadence. Saves are only written while the engine is off, so this
// checkpoints the last resting/idle state rather than a transient burn.
const AUTOSAVE_SECONDS = 5;
// Cap scene drawing to 60 Hz on high-refresh (ProMotion) displays; physics keeps
// stepping on every rAF. 1.5 ms tolerance avoids jitter skipping every 3rd frame.
const TARGET_RENDER_FPS = 60;
const MIN_RENDER_INTERVAL_MS = TARGET_RENDER_FPS > 0 ? 1000 / TARGET_RENDER_FPS - 1.5 : 0;

const WORLD_FACTORIES: Record<WorldId, () => World> = {
    universe: createUniverseWorld,
};

async function boot(): Promise<void> {
    if (import.meta.env.DEV) {
        void import('./debug/devBridge').then((m) => m.startDevBridge());
    }
    await RAPIER.init();
    const app = document.querySelector<HTMLDivElement>('#app')!;
    app.innerHTML =
        '<div id="view"></div>' +
        '<pre id="hud"></pre>' +
        '<div id="help">mouse: orbit/zoom · W/S pitch · A/D yaw · Q/E roll · Shift/Ctrl throttle · Z full · X cut · T sas · G/H pro/retro · N/B normal/anti · R/F radial out/in · V maneuver · &lt;/&gt; warp · M map · P physics debug · ` reset target/ref · Esc menu</div>';

    let renderSettings = loadRenderSettings(localStorage);
    const scene = new SceneManager(
        document.querySelector<HTMLDivElement>('#view')!,
        renderSettings
    );
    const map = new Map3DView(app, scene.mapRenderer(), scene.surfaceMaterials());
    // Map3DView's constructor sets a default pixelRatio on the shared renderer;
    // re-apply the chosen settings after both views exist.
    scene.applyRenderSettings(renderSettings);
    const input = new Input();
    input.attach();
    const touch = new TouchControls(app, input, {
        toggleMenu: () => togglePauseMenu(),
    });
    const hud = new Hud(document.querySelector<HTMLPreElement>('#hud')!);

    let game: Game | null = null;
    let worldId: WorldId = 'universe';
    let paused = true;
    let sinceSave = 0;

    const saveIfIdle = (): void => {
        if (!game || game.ship.throttle !== 0) return;
        const save = createGameSave(worldId, game.time, game.ship, game.sas, game.sasMode);
        writeSave(localStorage, save);
    };

    const startGame = (save?: GameSave): void => {
        worldId = save?.world ?? 'universe';
        game = new Game(WORLD_FACTORIES[worldId](), save);
        paused = false;
        sinceSave = 0;
        menu.close();
    };

    const menu = new GameMenu({
        onContinue: () => {
            if (game) {
                paused = false;
                menu.close();
                return;
            }
            const save = readSave(localStorage);
            if (save) startGame(save);
        },
        onNewGame: () => {
            clearSave(localStorage);
            startGame();
        },
        onRenderSettingsChange: (next) => {
            renderSettings = next;
            saveRenderSettings(localStorage, renderSettings);
            scene.applyRenderSettings(renderSettings);
            menu.setRenderSettings(renderSettings);
        },
        getRenderInfo: () => describeRenderInfo(),
    });
    menu.setRenderSettings(renderSettings);

    function describeRenderInfo(): string {
        const gl = scene.mapRenderer().getContext();
        const msaaLabel = renderSettings.msaa === 0 ? 'без MSAA' : `MSAA ${renderSettings.msaa}×`;
        return `${gl.drawingBufferWidth}×${gl.drawingBufferHeight} · ${msaaLabel}`;
    }

    function togglePauseMenu(): void {
        if (menu.isOpen) {
            if (game) {
                paused = false;
                menu.close();
            }
        } else {
            touch.releaseFlightInputs();
            paused = true;
            menu.open(game !== null);
        }
    }

    document.addEventListener('keydown', (e) => {
        if (e.code !== 'Escape') return;
        if (menu.isOpen && menu.isSettingsOpen) {
            menu.showMain();
            return;
        }
        togglePauseMenu();
    });

    window.addEventListener('pagehide', saveIfIdle);

    let last = performance.now();
    let lastRender = -Infinity;
    const loop = (now: number): void => {
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        if (game && !paused) {
            game.command = input.consume();
            game.update(dt);
            const renderFrame = now - lastRender >= MIN_RENDER_INTERVAL_MS;
            if (renderFrame) {
                lastRender = now;
                scene.render(game);
            }

            const h = game.hudValues();
            let targetLine = '';
            if (game.target) {
                const tp = bodyPosition(game.fullWorld, game.target.id, game.time);
                const d = dist(game.ship.r, tp);
                targetLine = `target: ${game.target.name}   dist: ${(d / 1.496e10).toFixed(3)} AU`;
            }
            let maneuverLine = '';
            const mi = game.maneuverInfo();
            if (mi) {
                if (mi.executing) {
                    const phase =
                        mi.phase === 'warping'
                            ? 'WARP'
                            : mi.phase === 'aligning'
                              ? 'ALIGN'
                              : 'BURN';
                    maneuverLine = `mnv: ${phase}   T− ${fmtTime(mi.timeToNode)}   left: ${fmt(
                        mi.remainingDv
                    )}`;
                } else {
                    maneuverLine = `mnv: dv ${fmt(mi.forecast.dv)}   T− ${fmtTime(
                        mi.timeToNode
                    )}   [Execute in map]`;
                }
            }
            let sasRefName: string | null = null;
            if (game.sasMode && game.sasMode !== 'hold') {
                if (game.sasMode === 'maneuver') {
                    sasRefName = game.maneuver ? game.hudRef().name : null;
                } else {
                    sasRefName = (game.target ?? game.central).name;
                }
            }
            let gpuLine = '';
            if (game.view !== 'map') {
                const gpuMs = scene.gpuFrameTimer().averageMs();
                if (gpuMs !== null) gpuLine = `gpu: ${gpuMs.toFixed(2)} ms`;
            }
            hud.update(
                h,
                game.warp,
                game.hudRef().name,
                game.ship.throttle,
                game.sasMode,
                sasRefName,
                targetLine,
                maneuverLine,
                gpuLine
            );

            touch.setMapOpen(game.view === 'map');
            map.setVisible(game.view === 'map');
            if (renderFrame && game.view === 'map') map.update(game);

            sinceSave += dt;
            if (sinceSave >= AUTOSAVE_SECONDS) {
                sinceSave = 0;
                saveIfIdle();
            }
        }
        requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);

    menu.open(readSave(localStorage) !== null);
}

void boot();
