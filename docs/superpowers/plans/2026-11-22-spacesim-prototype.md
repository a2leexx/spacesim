# spacesim Prototype Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Играбельный прототип-песочница упрощённого Orbiter: взлёт → орбита → перелёт → посадка, до других звёзд включительно.

**Architecture:** Тела на аналитических кеплеровых рельсах (float64). На x1 кораблём владеет Rapier: rigid body в локальной сцене с плавающим origin (f32-safe), силы = гравитация из суммарного поля всех тел + тяга + drag, контакт с ground, аэродинамика в будущем сюда же. На таймварпе (>x1) Rapier отключён — корабль пропагируется float64 leapfrog (KDK) в суммарном поле; handoff Rapier↔leapfrog при входе/выходе из варпа. Three.js рендер с плавающим origin. Оркестратор `Game`: пользовательский вид `flight|map`, переключение движка — внутреннее по варпу.

**Tech Stack:** TypeScript (strict) + Vite SPA, Three.js, @dimforge/rapier3d-compat, vitest. Без Next.js.

**Spec:** `docs/superpowers/specs/2026-11-22-spacesim-prototype-design.md`

## Global Constraints

- Небесная механика (рельсы тел, пропагация на варпе, гравитационное поле) — float64. Сим-модули `src/sim/*` не импортируют Three.js и Rapier.
- Rapier — локальная сцена с центром на корабле (плавающий origin держит координаты малыми, f32-safe). Гравитация считается во float64 и прикладывается к телу как сила. Rapier активен на x1, отключён на варпе.
- 1 игровая AU = 1.496·10¹⁰ м; радиусы планет = real/10; GM планет = real/100; GM звезды ≈ 1.327·10²⁰.
- Рендер и UI не содержат физики — только читают состояние.
- Тесты: `npm run test` (vitest run). Сборка/типы: `npm run build` (tsc --noEmit && vite build).
- Прототип: минимально, без абстракций «на будущее» (YAGNI). Каждый этап играбелен.

## Review Focus

- Энергия/дрейф орбиты: leapfrog на круговой орбите не должен заметно дрейфовать за ~100 витков (тест на сохранение большой полуоси).
- Handoff Rapier↔leapfrog: вход/выход из варпа передаёт состояние без скачка скорости/энергии (тест на continuity).
- Таймварп у поверхности: варп обязан падать до ~x1 при малой высоте, иначе корабль «проскакивает» ground (тест maxWarp).
- Сингулярности Кеплера: e=0 и гипербола (e≥1) не должны давать NaN в элементах/пропагации (тест).
- Плавающий origin: recenter не должен прыгать картинку/ломать локальную сцену Rapier (тест/визуальная проверка).

---

## Архитектура (UML)

### Компонентная диаграмма

```mermaid
flowchart TD
  subgraph sim["src/sim — float64, без зависимостей"]
    V[vec3]
    K[kepler]
    W[world / body]
    G[gravity]
    I[integrator leapfrog]
    S[ship]
    A[atmosphere]
    TW[timewarp]
  end
  subgraph phys["src/physics — Rapier (x1)"]
    SF[rapierShip: body + scene + ground]
  end
  subgraph render["src/render — Three.js"]
    SC[scene + floating origin]
    PV[planetView LOD]
    SV[shipView]
    SK[skybox]
    OL[orbitLine]
  end
  subgraph ui["src/ui — DOM/canvas"]
    IN[input]
    H[hud]
    M[map]
  end
  GAME[Game orchestrator]

  IN --> GAME
  GAME --> TW
  GAME --> I
  I --> G
  G --> W
  W --> K
  K --> V
  I --> S
  S --> A
  GAME --> SF
  SF -. local r,v .-> GAME
  GAME --> SC
  SC --> PV
  SC --> SV
  SC --> SK
  SC --> OL
  GAME --> H
  GAME --> M
  K -. osculating elements .-> H
```

### Диаграмма классов (ядро sim)

```mermaid
classDiagram
  class Vec3 { x:number; y:number; z:number }
  class Body {
    id:string; name:string; kind:star|planet|moon
    mu:number; radius:number; parent:string|null
    orbit:Orbit|null; spin:number
    atmosphere:Atmosphere|null
  }
  class Orbit { a:number; e:number; i:number; phase0:number }
  class World { bodies:Body[]; byId:Map; epoch:number }
  class ShipState { r:Vec3; v:Vec3; attitude:Quat; omega:Vec3; throttle:number; thrustAccel:number; mass:number }
  class Elements { a;e;i;Omega;omega;nu;mu }
  class Game {
    world:World; ship:ShipState; time:number; warp:number
    view:flight|map
    frame(dtReal:number)
  }
  World "1" o-- "*" Body
  Body "1" *-- "0..1" Orbit
  Body "1" *-- "0..1" Atmosphere
  Game --> World
  Game --> ShipState
  ShipState --> Vec3
  kepler ..> Elements : produces
  kepler ..> Vec3 : uses
  integrator ..> ShipState : warp propagation
  gravity ..> World : sums field
```

Поток кадра: `input → Game.frame(dtReal)` → если warp>1: `integrate` (float64 leapfrog в суммарном поле, субшаги), Rapier отключён; иначе (x1): `rapierShip.step` (гравитация+тяга+drag как силы, контакт с ground). Handoff при входе/выходе из варпа → `render` (recenter, меши, камера) → `hud`/`map` из оскулирующих элементов. Вид flight/map переключается по M.

---

## File Structure

| Файл | Ответственность |
|---|---|
| `src/sim/vec3.ts` | float64 3-вектор: add/sub/scale/dot/cross/len/norm/dist |
| `src/sim/kepler.ts` | solveKepler, elementsFromState, stateFromElements, propagate |
| `src/sim/body.ts` | тип Body/Orbit/Atmosphere, positionAt (рекурсивно по parent) |
| `src/sim/world.ts` | World, createWorld, bodyPosition, dominantBody |
| `src/sim/gravity.ts` | accelerationAt — сумма mu/d² по всем телам |
| `src/sim/ship.ts` | ShipState, Quat, shipAccel (gravity+thrust+drag) |
| `src/sim/integrator.ts` | leapfrogStep (KDK), integrate — пропагация корабля на варпе (float64) |
| `src/sim/atmosphere.ts` | density(h), dragAccel |
| `src/sim/timewarp.ts` | maxWarp(altitude, underThrust), warpSteps |
| `src/physics/rapierShip.ts` | Rapier rigid body корабля + локальная сцена, heightAt (шум), ground-коллайдер, step (x1), handoff seed |
| `src/render/scene.ts` | SceneManager: renderer/camera, recenter, log depth |
| `src/render/planetView.ts` | сфера+текстура вдали, heightfield-меш LOD вблизи |
| `src/render/shipView.ts` | меш корабля |
| `src/render/skybox.ts` | звёзды-точки, дальние солнца-спрайты |
| `src/render/orbitLine.ts` | линия орбиты/траектории |
| `src/ui/input.ts` | клавиатура → Command |
| `src/ui/hud.ts` | DOM-приборы |
| `src/ui/map.ts` | 2D canvas карта системы |
| `src/game.ts` | Game: оркестрация, вид flight/map, движок Rapier(x1)/leapfrog(warp) |
| `src/main.ts` | bootstrap, requestAnimationFrame loop |
| `src/content/world.ts` | определения тел (Star 1, 1a, …) — данные |
| `tests/sim/*.test.ts` | юнит-тесты sim-модулей |

---

## M1 — одна планета: взлёт → орбита → посадка

Видимый результат этапа: корабль на площадке, старт, выход на орбиту с апо/перицентром на HUD, посадка на холмы.

### Task 1: Скаффолд + vec3

**Files:** Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`, `src/sim/vec3.ts`, `tests/sim/vec3.test.ts`

**Interfaces:** Produces: `Vec3`, `v3(x,y,z)`, `add/sub/scale/dot/cross/len/norm/dist` (чистые функции).

- [ ] **Step 1:** Скаффолд Vite TS-SPA: `npm create vite@latest . -- --template vanilla-ts`, добавить `three`, `@dimforge/rapier3d-compat`, `vitest`. Скрипты: `test: vitest run`, `build: tsc --noEmit && vite build`. `tsconfig` strict.
- [ ] **Step 2:** Тест `vec3.test.ts`: `add(v3(1,2,3), v3(4,5,6))` → `{5,7,9}`; `dot`/`cross`/`len` на известных векторах; `norm` даёт длину 1.
- [ ] **Step 3:** Запустить `npm run test` — FAIL (модуль пуст).
- [ ] **Step 4:** Реализовать `vec3.ts` (сигнатуры выше).
- [ ] **Step 5:** `npm run test` — PASS. `npm run build` — OK.
- [ ] **Step 6:** Commit `chore: scaffold + vec3`.

### Task 2: Кеплер

**Files:** Create: `src/sim/kepler.ts`, `tests/sim/kepler.test.ts`

**Interfaces:** Consumes: `Vec3`. Produces: `Elements`, `solveKepler(M,e)`, `elementsFromState(r,v,mu)`, `stateFromElements(el)`, `meanMotion(mu,a)`, `propagate(el,t)`.

- [ ] **Step 1:** Тесты: (a) круговая e=0: `elementsFromState` даёт e≈0, a≈|r|; round-trip `stateFromElements(elementsFromState(r,v,mu))` ≈ (r,v). (b) эллипс e=0.5: round-trip точность 1e-9. (c) гипербола e=1.5: `solveKepler` не NaN, a<0. (d) `propagate` на период T=2π/n возвращает исходное r (точность 1e-6).
- [ ] **Step 2:** `npm run test` — FAIL.
- [ ] **Step 3:** Реализовать: `solveKepler` Newton для эллипса, отдельная ветка для гиперболы; элементы из r,v через вектор эксцентриситета и наклонение; `propagate` через среднюю аномалию M=n·t.
- [ ] **Step 4:** `npm run test` — PASS.
- [ ] **Step 5:** Commit `feat(sim): kepler elements + propagation`.

### Task 3: Мир, тела, гравитация + контент M1

**Files:** Create: `src/sim/body.ts`, `src/sim/world.ts`, `src/sim/gravity.ts`, `src/content/world.ts`, `tests/sim/world.test.ts`

**Interfaces:** Consumes: kepler, vec3. Produces: `Body/Orbit/Atmosphere`, `positionAt`, `World`, `createWorld`, `bodyPosition`, `dominantBody`, `accelerationAt`.

- [ ] **Step 1:** Тесты: (a) `positionAt` планеты на круговой орбите a, через период T возвращается в старт (1e-6). (b) `accelerationAt` у поверхности 1a ≈ g=9.8 направлено к центру. (c) `dominantBody` у поверхности 1a = 1a, вдали от всех = Star 1.
- [ ] **Step 2:** `npm run test` — FAIL.
- [ ] **Step 3:** Реализовать body/world/gravity. Контент M1: Star 1 (mu=1.327e20, radius=6.96e7) + 1a (mu=3.986e12, radius=6.371e5, a=1.496e10, атмосфера rho0=1.2, H=5000, top=100000). Остальные тела — заглушки на M2.
- [ ] **Step 4:** `npm run test` — PASS.
- [ ] **Step 5:** Commit `feat(sim): world, bodies, gravity + M1 content`.

### Task 4: Интегратор + корабль + атмосфера

**Files:** Create: `src/sim/integrator.ts`, `src/sim/ship.ts`, `src/sim/atmosphere.ts`, `tests/sim/integrator.test.ts`, `tests/sim/atmosphere.test.ts`

**Interfaces:** Consumes: gravity, world, vec3, kepler. Produces: `leapfrogStep`, `integrate`, `ShipState/Quat/Command`, `shipAccel`, `density`, `dragAccel`.

- [ ] **Step 1:** Тест интегратора: круговая орбита 1a (r=R+200км, v=circular), `integrate` на 100 витков → большая полуось дрейфует < 0.1% (leapfrog сохраняет энергию). Тест атмосферы: `density` убывает по exp; `dragAccel` против скорости, на высоте > top ≈ 0.
- [ ] **Step 2:** `npm run test` — FAIL.
- [ ] **Step 3:** Реализовать leapfrog KDK; `integrate` дробит [t0,t1] на субшаги (dt ограничен локальной динамикой, cap maxSubsteps) — используется на варпе. `shipAccel` = gravity + thrust·dir(attitude) + drag (силы для Rapier на x1 и для leapfrog на варпе). Ориентация на x1 — моменты Rapier (Task 6).
- [ ] **Step 4:** `npm run test` — PASS.
- [ ] **Step 5:** Commit `feat(sim): leapfrog integrator, ship forces, atmosphere`.

### Task 5: Таймварп

**Files:** Create: `src/sim/timewarp.ts`, `tests/sim/timewarp.test.ts`

**Interfaces:** Produces: `maxWarp(altitude, underThrust)`, `WARP_STEPS`.

- [ ] **Step 1:** Тест: `maxWarp(0, false)` ≈ 1; `maxWarp(1000, false)` ≤ 5; `maxWarp(1e7, false)` ≥ 1000; `maxWarp(any, true)` ≤ 1 (под тягой варп выключен). Монотонно растёт с высотой.
- [ ] **Step 2:** `npm run test` — FAIL.
- [ ] **Step 3:** Реализовать: предел по высоте над ближайшим телом (лог-шкала), под тягой → 1. `WARP_STEPS = [1,2,5,10,50,100,500,1000,5000,10000]`.
- [ ] **Step 4:** `npm run test` — PASS.
- [ ] **Step 5:** Commit `feat(sim): timewarp with near-body limit`.

### Task 6: Rapier-корабль + локальная сцена + ground + handoff

**Files:** Create: `src/physics/rapierShip.ts`, `tests/physics/rapierShip.test.ts`

**Interfaces:** Consumes: Body, vec3, ShipState, `accelerationAt`. Produces: `heightAt(body,x,z)`, `RapierShip` (`step(dt, accelWorld, thrustAccel, attitude)`, `state(): ShipState`, `seed(state)`).

- [ ] **Step 1:** Тесты (await `RAPIER.init()`): `heightAt` детерминирован, амплитуда в пределах; свободное падение — `step` с гравитацией ≈ g даёт прирост скорости ≈ g·dt (без ground); handoff — `seed(r,v)` → `state()` ≈ (r,v), скачок < 1%; контакт — над ground корабль не проваливается (grounded, высота ≥ поверхности).
- [ ] **Step 2:** `npm run test` — FAIL.
- [ ] **Step 3:** Реализовать: локальная сцена с центром на корабле (плавающий origin, f32-safe), корабль — rigid body; гравитация/тяга/drag как силы (force = mass·accelWorld, accelWorld из `accelerationAt` во float64). heightfield 2–3 октавы simplex, ground-коллайдер когда рядом поверхность; плоская площадка на спавне. `step` шагает Rapier, `state()` возвращает мировые r,v,attitude; `seed` задаёт состояние из leapfrog.
- [ ] **Step 4:** `npm run test` — PASS.
- [ ] **Step 5:** Commit `feat(physics): rapier ship body, local scene, ground, handoff`.

### Task 7: Рендер + ввод + HUD + Game → играбельный M1

**Files:** Create: `src/render/{scene,planetView,shipView,skybox}.ts`, `src/ui/{input,hud}.ts`, `src/game.ts`; Modify: `src/main.ts`

**Interfaces:** Consumes: все sim-модули, `rapierShip`. Produces: `SceneManager`, `Game.frame(dtReal)`, `Command`.

- [ ] **Step 1:** `SceneManager`: renderer (logarithmicDepthBuffer), camera, `recenter(origin)` при уходе > 10 км. `planetView`: сфера вдали + heightfield-меш вблизи. `shipView`: цилиндр+конус. `skybox`: точки-звёзды.
- [ ] **Step 2:** `input`: клавиши → Command (тангаж/рыскание/крен, тяга, throttle, варп </>, гашение вращения). `hud`: высота, скорость, апо/перицентр, период, варп.
- [ ] **Step 3:** `Game.frame`: input → если warp>1: `integrate` (leapfrog), Rapier отключён; иначе `rapierShip.step` (x1). Handoff seed при входе/выходе из варпа. `view: flight|map` по M. recenter → render → hud.
- [ ] **Step 4:** `npm run build` — OK. Ручная проверка: старт с площадки, выход на орбиту (апо/перицентр на HUD), посадка на холмы. (Визуальная проверка уместна — этап про рендер.)
- [ ] **Step 5:** Commit `feat: playable M1 — launch, orbit, landing`.

---

## M2 — домашняя система: карта, перелёт, таймварп

Видимый результат: карта системы, выбор цели, варп, перелёт и посадка на другой планете.

### Task 8: Полный контент системы + карта + линия орбиты

**Files:** Modify: `src/content/world.ts`; Create: `src/render/orbitLine.ts`, `src/ui/map.ts`; Modify: `src/game.ts`, `src/ui/hud.ts`

**Interfaces:** Consumes: world, kepler. Produces: `MapView`, `OrbitLine`, выбор цели в Game.

- [ ] **Step 1:** Контент: 1b (a=15 AU, тонкая атмосфера), 1c (a=20 AU), 1a-1 (луна 1a). Все на круговых рельсах.
- [ ] **Step 2:** `orbitLine`: линия оскулирующей орбиты корабля + орбиты тел. `map`: 2D canvas вид сверху, тела, траектория, клик = выбор цели. HUD: дистанция/встреча с целью.
- [ ] **Step 3:** `npm run build` — OK. Ручная проверка: карта показывает планеты на орбитах, выбор цели, линия орбиты корабля.
- [ ] **Step 4:** Commit `feat: home system content, map, orbit lines`.

### Task 9: Межпланетный перелёт + таймварп в Game

**Files:** Modify: `src/game.ts`, `src/ui/input.ts`

**Interfaces:** Consumes: timewarp, integrator, dominantBody.

- [ ] **Step 1:** Game: варп множит sim-dt, `integrate` с адаптивными субшагами; у тел варп ограничен (maxWarp по высоте над ближайшим). Под тягой варп сбрасывается. HUD-индикатор варпа.
- [ ] **Step 2:** Тест (sim-уровень): перелёт 1a→1b с гомановским импульсом даёт встречу (пропагация до сферы влияния 1b, dominantBody переключается).
- [ ] **Step 3:** `npm run test` — PASS; `npm run build` — OK. Ручная проверка: разгон, варп, перелёт, торможение, посадка на 1b.
- [ ] **Step 4:** Commit `feat: interplanetary transfer + timewarp`.

---

## M3 — другие звёзды

Видимый результат: варп к другой звезде, посадка на её планете. Гравитационные манёвры возникают сами из суммарного поля.

### Task 10: Соседние звёзды + межзвёздный cruise

**Files:** Modify: `src/content/world.ts`, `src/game.ts`, `src/ui/map.ts`

**Interfaces:** Consumes: всё выше.

- [ ] **Step 1:** Контент: Star 2 (mu≈1.327e20, позиция ~10000 AU по +X) + 2a; Star 3 (иное направление) + 3a. Звёзды фиксированы, планеты на рельсах вокруг них.
- [ ] **Step 2:** Карта: масштабирование/переключение между системами (обзор «всё» и «система»). Интегратор уже суммирует поле всех звёзд — межзвёздный coasting/burn работает без нового кода; проверить, что вдали от тел доступен большой варп.
- [ ] **Step 3:** Тест: `accelerationAt` в середине между звёздами ≈ векторная сумма тяг обеих (не NaN, не доминирование одной). Coast-траектория под coasting искривляется полем (интегратор даёт отклонение от прямой).
- [ ] **Step 4:** `npm run test` — PASS; `npm run build` — OK. Ручная проверка: разгон к Star 2, варп cruise, торможение, посадка на 2a.
- [ ] **Step 5:** Commit `feat: neighbor stars + interstellar flight`.

---

## Self-review notes

- Покрытие спеки: масштаб/контент (T3,T8,T10), leapfrog+поле на варпе (T4,T10), Rapier-корабль на x1 (T6), таймварп-лимит (T5,T9), рендер/floating origin (T7), HUD/карта + вид flight/map (T7,T8), песочница без миссий. ✓
- Типы сквозные: `Vec3`, `Elements`, `Body`, `ShipState`, `World`, `accelerationAt`, `integrate`, `maxWarp`, `RapierShip.step/state/seed` — одинаковы во всех задачах. ✓
- Review Focus закрыт тестами: дрейф (T4), handoff Rapier↔leapfrog (T6), варп у поверхности (T5), сингулярности Кеплера (T2), recenter (T7 визуальная). ✓