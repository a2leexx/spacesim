import RAPIER from '@dimforge/rapier3d-compat'
import { Game } from './game'
import { createUniverseWorld } from './content/world'
import { SceneManager } from './render/scene'
import { Input } from './ui/input'
import { Hud, computeHud } from './ui/hud'
import { MapView } from './ui/map'
import { dist } from './sim/vec3'
import { bodyPosition } from './sim/world'

async function boot(): Promise<void> {
  await RAPIER.init()
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML =
    '<div id="view"></div>' +
    '<pre id="hud"></pre>' +
    '<div id="help">W/S pitch · A/D yaw · Q/E roll · Shift/Ctrl throttle · Space engine · &lt;/&gt; warp · X kill-rot · M map</div>'

  const scene = new SceneManager(document.querySelector<HTMLDivElement>('#view')!)
  const game = new Game(createUniverseWorld(), scene)
  const map = new MapView(app)
  const input = new Input()
  input.attach()
  const hud = new Hud(document.querySelector<HTMLPreElement>('#hud')!)

  let last = performance.now()
  const loop = (now: number): void => {
    const dt = Math.min((now - last) / 1000, 0.1)
    last = now
    game.command = input.consume()
    game.frame(dt)

    const h = computeHud(game.ship.r, game.ship.v, game.central.mu, game.central.radius)
    let targetLine = ''
    if (game.target) {
      const tp = bodyPosition(game.fullWorld, game.target.id, game.time)
      const d = dist(game.ship.r, tp)
      targetLine = `target: ${game.target.name}   dist: ${(d / 1.496e10).toFixed(3)} AU`
    }
    hud.update(h, game.warp, game.central.name, targetLine)

    map.setVisible(game.view === 'map')
    if (game.view === 'map') map.update(game)

    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

void boot()