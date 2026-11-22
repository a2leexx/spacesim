import * as THREE from 'three'
import { elementsFromState, stateFromElements, meanMotion } from '../sim/kepler'
import { orbitPosition } from '../sim/body'
import { sub, add, type Vec3 } from '../sim/vec3'
import { bodyPosition, bodyVelocity, type World } from '../sim/world'
import type { Game } from '../game'

const SEG = 128

function makeLine(color: number): THREE.Line {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 3), 3))
  return new THREE.Line(geo, new THREE.LineBasicMaterial({ color }))
}

function setPoint(line: THREE.Line, i: number, p: Vec3): void {
  const attr = line.geometry.attributes.position as THREE.BufferAttribute
  attr.setXYZ(i, p.x, p.y, p.z)
  attr.needsUpdate = true
}

export class OrbitLine {
  private shipLine: THREE.Line
  private bodyLines: { id: string; line: THREE.Line }[] = []

  constructor(private scene: THREE.Scene, world: World) {
    this.shipLine = makeLine(0x44ddff)
    this.scene.add(this.shipLine)
    for (const b of world.bodies) {
      if (!b.orbit) continue
      const line = makeLine(0x445566)
      this.scene.add(line)
      this.bodyLines.push({ id: b.id, line })
    }
  }

  update(game: Game, origin: Vec3): void {
    const central = game.central
    const cPos = bodyPosition(game.fullWorld, central.id, game.time)
    const cVel = bodyVelocity(game.fullWorld, central.id, game.time)
    const el = elementsFromState(sub(game.ship.r, cPos), sub(game.ship.v, cVel), central.mu)
    if (el.e < 1 && el.a > 0) {
      for (let i = 0; i <= SEG; i++) {
        const nu = (i / SEG) * Math.PI * 2
        const rel = stateFromElements({ ...el, nu }).r
        setPoint(this.shipLine, i, sub(add(cPos, rel), origin))
      }
      this.shipLine.visible = true
    } else {
      this.shipLine.visible = false
    }

    for (const { id, line } of this.bodyLines) {
      const b = game.fullWorld.byId.get(id)!
      const parent = game.fullWorld.byId.get(b.parent!)!
      const parentPos = bodyPosition(game.fullWorld, parent.id, game.time)
      const period = (2 * Math.PI) / meanMotion(parent.mu, b.orbit!.a)
      for (let i = 0; i <= SEG; i++) {
        const rel = orbitPosition(b.orbit!, parent.mu, (i / SEG) * period)
        setPoint(line, i, sub(add(parentPos, rel), origin))
      }
    }
  }
}