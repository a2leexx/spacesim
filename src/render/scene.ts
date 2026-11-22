import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { add, sub, norm } from '../sim/vec3'
import { bodyPosition } from '../sim/world'
import type { Game } from '../game'
import { PlanetView } from './planetView'
import { ShipView } from './shipView'
import { Skybox } from './skybox'
import { OrbitLine } from './orbitLine'

export class SceneManager {
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private sun: THREE.DirectionalLight
  private planetView: PlanetView
  private shipView: ShipView
  private skybox: Skybox
  private orbitLine: OrbitLine | null = null

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true })
    this.renderer.setPixelRatio(window.devicePixelRatio)
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    container.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x000005)
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1e13)
    this.camera.position.set(30, 20, 30)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.set(0, 0, 0) // ship sits at the floating origin
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.minDistance = 5
    this.controls.maxDistance = 1e9

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.25))
    this.sun = new THREE.DirectionalLight(0xffffff, 2.0)
    this.scene.add(this.sun)
    this.scene.add(this.sun.target)

    this.planetView = new PlanetView(this.scene)
    this.shipView = new ShipView(this.scene)
    this.skybox = new Skybox(this.scene)

    window.addEventListener('resize', this.onResize)
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(window.innerWidth, window.innerHeight)
  }

  render(game: Game): void {
    const planetPos = bodyPosition(game.fullWorld, game.central.id, game.time)
    const shipWorld = add(planetPos, game.ship.r)
    const origin = shipWorld // floating origin: ship at local (0,0,0)

    this.planetView.update(game, planetPos, origin)
    this.shipView.update(game.ship, shipWorld, origin)
    this.skybox.update()
    if (!this.orbitLine) this.orbitLine = new OrbitLine(this.scene, game.fullWorld)
    this.orbitLine.update(game, origin)

    const starPos = bodyPosition(game.fullWorld, 'star1', game.time)
    const sunDir = norm(sub(shipWorld, starPos))
    this.sun.position.set(sunDir.x * 1e7, sunDir.y * 1e7, sunDir.z * 1e7)
    this.sun.target.position.set(0, 0, 0)

    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }
}