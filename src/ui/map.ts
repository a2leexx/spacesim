import { bodyPosition } from '../sim/world'
import { dist, v3 } from '../sim/vec3'
import type { Game } from '../game'
import type { Body } from '../sim/body'

const AU = 1.496e10

export class MapView {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private game: Game | null = null
  private scale = 1
  private cx = 0
  private cy = 0
  private zoomMode: 'system' | 'all' = 'system'
  private zoomFactor = 1

  constructor(private container: HTMLElement) {
    this.canvas = document.createElement('canvas')
    this.canvas.style.position = 'fixed'
    this.canvas.style.inset = '0'
    this.canvas.style.display = 'none'
    this.container.appendChild(this.canvas)
    this.ctx = this.canvas.getContext('2d')!
    this.canvas.addEventListener('click', this.onClick)
    this.canvas.addEventListener('wheel', this.onWheel)
    window.addEventListener('keydown', this.onKey)
    this.resize()
    window.addEventListener('resize', this.resize)
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyZ') this.zoomMode = this.zoomMode === 'system' ? 'all' : 'system'
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    this.zoomFactor *= e.deltaY < 0 ? 1.2 : 1 / 1.2
    this.zoomFactor = Math.min(50, Math.max(0.05, this.zoomFactor))
  }

  private resize = (): void => {
    this.canvas.width = window.innerWidth
    this.canvas.height = window.innerHeight
  }

  setVisible(v: boolean): void {
    this.canvas.style.display = v ? 'block' : 'none'
  }

  private toScreen(x: number, y: number): [number, number] {
    return [this.cx + x * this.scale, this.cy - y * this.scale]
  }

  update(game: Game): void {
    this.game = game
    const ctx = this.ctx
    const w = this.canvas.width
    const h = this.canvas.height
    ctx.fillStyle = '#05070d'
    ctx.fillRect(0, 0, w, h)

    let maxA = 20 * AU
    for (const b of game.fullWorld.bodies) {
      if (b.orbit && b.parent === 'star1') maxA = Math.max(maxA, b.orbit.a)
    }
    if (this.zoomMode === 'all') maxA = 11000 * AU
    this.scale = (Math.min(w, h) / (2 * maxA * 1.15)) * this.zoomFactor
    this.cx = w / 2
    this.cy = h / 2

    // body orbits (around Star 1)
    ctx.strokeStyle = '#223044'
    for (const b of game.fullWorld.bodies) {
      if (!b.orbit || b.parent !== 'star1') continue
      ctx.beginPath()
      ctx.arc(this.cx, this.cy, b.orbit.a * this.scale, 0, Math.PI * 2)
      ctx.stroke()
    }

    // bodies
    for (const b of game.fullWorld.bodies) {
      const p = bodyPosition(game.fullWorld, b.id, game.time)
      const [sx, sy] = this.toScreen(p.x, p.y)
      ctx.fillStyle = b.kind === 'star' ? '#ffdd66' : '#7fb2ff'
      ctx.beginPath()
      ctx.arc(sx, sy, b.kind === 'star' ? 6 : 4, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#9fb4cc'
      ctx.font = '12px monospace'
      ctx.fillText(b.name, sx + 7, sy + 4)
      if (game.target === b) {
        ctx.strokeStyle = '#44ddff'
        ctx.beginPath()
        ctx.arc(sx, sy, 9, 0, Math.PI * 2)
        ctx.stroke()
      }
    }

    // ship
    const [sx, sy] = this.toScreen(game.ship.r.x, game.ship.r.y)
    ctx.fillStyle = '#44ff88'
    ctx.beginPath()
    ctx.arc(sx, sy, 3, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#8899aa'
    ctx.font = '12px monospace'
    ctx.fillText('map — click body to target · Z system/all · wheel zoom · M return', 12, h - 12)
  }

  private onClick = (e: MouseEvent): void => {
    if (!this.game) return
    const wx = (e.clientX - this.cx) / this.scale
    const wy = -(e.clientY - this.cy) / this.scale
    const click = v3(wx, wy, 0)
    let best: Body | null = null
    let bestD = Infinity
    for (const b of this.game.fullWorld.bodies) {
      const p = bodyPosition(this.game.fullWorld, b.id, this.game.time)
      const d = dist(click, v3(p.x, p.y, 0))
      if (d < bestD) {
        bestD = d
        best = b
      }
    }
    if (best && bestD * this.scale < 30) this.game.target = best
  }
}