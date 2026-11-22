import * as THREE from 'three'
import { heightAt } from '../physics/rapierShip'
import type { Body } from '../sim/body'
import { sub, scale, norm, len, type Vec3 } from '../sim/vec3'
import type { Game } from '../game'

const TERRAIN_SIZE = 400
const TERRAIN_SEG = 64
const NEAR_ALT = 5000

export class PlanetView {
  private sphere: THREE.Mesh
  private terrain: THREE.Mesh | null = null
  private terrainBody: Body | null = null

  constructor(private scene: THREE.Scene) {
    const geo = new THREE.SphereGeometry(1, 64, 32)
    const mat = new THREE.MeshStandardMaterial({ color: 0x3a7d44, roughness: 1 })
    this.sphere = new THREE.Mesh(geo, mat)
    this.scene.add(this.sphere)
  }

  private buildTerrain(body: Body): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEG, TERRAIN_SEG)
    geo.rotateX(-Math.PI / 2) // lie in XZ plane, normal +Y
    const pos = geo.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      pos.setY(i, heightAt(body, x, z))
    }
    geo.computeVertexNormals()
    const mat = new THREE.MeshStandardMaterial({ color: 0x6b8f3a, roughness: 1 })
    const mesh = new THREE.Mesh(geo, mat)
    this.scene.add(mesh)
    return mesh
  }

  update(game: Game, planetPos: Vec3, origin: Vec3): void {
    const body = game.central
    const local = sub(planetPos, origin)
    this.sphere.position.set(local.x, local.y, local.z)
    this.sphere.scale.setScalar(body.radius)

    const shipRel = sub(game.ship.r, planetPos) // planet-centered ship position
    const alt = len(shipRel) - body.radius
    if (alt < NEAR_ALT) {
      if (!this.terrain || this.terrainBody !== body) {
        if (this.terrain) this.scene.remove(this.terrain)
        this.terrain = this.buildTerrain(body)
        this.terrainBody = body
      }
      const radial = norm(shipRel)
      // surface point relative to ship (planetPos cancels against origin)
      const surfaceLocal = sub(scale(radial, body.radius), shipRel)
      this.terrain.position.set(surfaceLocal.x, surfaceLocal.y, surfaceLocal.z)
      this.terrain.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(radial.x, radial.y, radial.z))
      this.terrain.visible = true
      this.sphere.visible = alt > 500
    } else if (this.terrain) {
      this.terrain.visible = false
      this.sphere.visible = true
    }
  }
}