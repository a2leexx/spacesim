import RAPIER from '@dimforge/rapier3d-compat'
import { Game } from './game'
import { createM1World } from './content/world'
import { SceneManager } from './render/scene'
import { Input } from './ui/input'
import { Hud, computeHud } from './ui/hud'

async function boot(): Promise<void> {
  await RAPIER.init()
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML =
    '<div id="view"></div>' +
    '<pre id="hud"></pre>' +
    '<div id="help">W/S pitch · A/D yaw · Q/E roll · Shift/Ctrl throttle · Space engine · &lt;/&gt; warp · X kill-rot · M map</div>'

  const scene = new SceneManager(document.querySelector<HTMLDivElement>('#view')!)
  const game = new Game(createM1World(), scene)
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
    hud.update(h, game.warp, game.central.name)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

void boot()