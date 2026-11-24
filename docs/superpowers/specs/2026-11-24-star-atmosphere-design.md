# Star + Atmosphere + Distant Bodies — дизайн

Дата: 2026-11-24. Ветка: `feat/spacesim-prototype`. Статус: реализовано, 95/95 vitest, build green.

## Запрос

«добавить отображение центральной звезды, а также атмосферы вокруг планеты» + «освещение по-умолчанию поменьше, а то слишком яркое». Выбор пользователя: **честное single-scattering рассеяние** (не простое fresnel-свечение) и **далёкие сферы для остальных тел**.

Закрывает deferred minor из kickoff: «only central body rendered as 3D sphere (others on map only)».

## Видимый результат

- С поверхности: голубое небо, звёзды погасли, оранжевый закат при низкой звезде; солнечный диск ~0.53° с ореолом.
- С орбиты: голубой лимб, дневная сторона в дымке, ночная тёмная.
- В крейсере: Луна 1a-1, 1b/1c, соседние звёзды видны как сферы/диски.
- Свет: ambient 0.7→0.1, sun 2.0→1.5 — дневная сторона больше не клиппит в белое (без tone mapping), ночная почти тёмная.

## UML — компоненты (★ = новое)

```mermaid
flowchart TD
  GAME[Game orchestrator] --> SC[SceneManager]
  subgraph render["src/render — Three.js"]
    SC --> PV[planetView / quadtree]
    SC --> SV[shipView]
    SC --> SK[skybox]
    SC --> STV["starView ★"]
    SC --> ATV["atmosphereView ★"]
    SC --> BV["bodiesView ★"]
  end
  subgraph sim["src/sim — float64"]
    W[world: bodyPosition]
    A[atmosphere: density]
  end
  STV --> W
  BV --> W
  ATV --> W
  ATV --> A
  SC -->|"systemStar(central) ★ → sun.position"| W
  ATV -.->|"starFade(atm, alt) ★ → opacity"| SK
```

## UML — классы рендера

```mermaid
classDiagram
  class SceneManager {
    ambient 0.7→0.1 ★
    sun 2.0→1.5 ★
    render(game)
  }
  class StarView {
    -sprites: Map~id,Sprite~
    update(game, origin)
  }
  class AtmosphereView {
    -mesh: Mesh «BackSide, raymarch»
    -uniforms: uSunDir, uCenter, uRadii
    update(game, planetPos, origin, sunDir)
  }
  class BodiesView {
    -meshes: Map~id,Mesh~
    update(game, origin)
  }
  class Skybox {
    update(starOpacity) ★
  }
  SceneManager *-- StarView
  SceneManager *-- AtmosphereView
  SceneManager *-- BodiesView
  SceneManager *-- Skybox
  StarView ..> World : bodyPosition
  BodiesView ..> World : bodyPosition
  AtmosphereView ..> Body : radius, atm.top/H
  AtmosphereView ..> density : starFade
```

Поток кадра: `Game.frame → SceneManager.render`: origin = ship.r → starView/bodiesView ставят меши в `bodyPos − origin` → atmosphereView обновляет uniforms (камера в планет-локальных через `cameraPosition − uCenter`, sunDir) → `skybox.opacity = starFade` → свет от `systemStar(central)` (чинит захардкоженный 'star1') → render.

## Решения

- **Звёзды** (`starView.ts`): billboard-спрайты для всех `kind === 'star'`, canvas-градиент (белое ядро → жёлтый → прозрачный ореол ×`STAR_GLOW=4`), additive, `depthWrite: false`. Масштаб `2·radius·STAR_GLOW` — ядро (1/4 ширины) даёт реальный угловой размер `2·atan(R/d)`. На родной планете (1 игровая AU, решение пользователя 2026-11-24) диск ≈ 0.53°, как реальное Солнце; при прежних 10 AU он был 0.053° ≈ 1 px и не читался. Угловой пол не понадобился — дистанцию починили в мире (`createHomeWorld`: 1a/1b/1c = 1/1.5/2 AU).
- **Атмосфера** (`atmosphereView.ts`): оболочка `radius + atm.top`, `BackSide`, additive, `depthWrite: false`, `renderOrder: 10`. Фрагментный шейдер: аналитический ray–sphere вход/выход, клиппинг по сфере планеты, 16 view-сэмплов × 8 light-сэмплов, Rayleigh + Mie (Henyey–Greenstein g=0.76). Scale heights: HR = atm.H, HM = H/4; βR подобраны так что βR·H = земные вертикальные оптические толщины (0.046, 0.108, 0.265); βM = 20e-6, sun intensity 20. Работает изнутри (небо/закат) и снаружи (лимб) без переключений. Пропуск при удалении > 100 радиусов оболочки (`atmosphereVisible`).
- **Порядок прозрачности (решение пользователя 2026-11-24)**: первая версия была `depthTest: false` — аддитивное свечение рисовалось поверх корабля («призрак» на скриншоте). Рассмотрен пост-композит по depth-текстуре (реализован и откачен по просьбе пользователя как избыточный). Принят простой вариант: `depthTest: true` + `depthWrite: false` — дальняя стенка шелла фейлит глубину над кораблём/рельефом, свечение сквозь них не проходит. **Обязательно**: logdepth-чанки (`common` + `logdepthbuf_*`) в шейдере — при `logarithmicDepthBuffer` непрозрачные пишут log-глубину, и без чанков тест сравнивал бы стандартный NDC-depth (~1e-7) с log-глубиной (~0.45) и проходил везде. Трейдофф: с орбиты дымка на диске планеты исчезает (дальняя стенка глубже поверхности), остаётся лимб-кольцо; с поверхности небо/закат без изменений. Дымку на диске вернул бы только depth-aware пост-композит.
- **Далёкие тела** (`bodiesView.ts`): сферы для не-звёздных тел, `visible = id !== central` — центральное рисует quadtree (переход бесшовный: coarse-глоб quadtree уже сфера). Планеты 0x7f9fc4, луны 0x9a9a9a.
- **Звёзды skybox** гаснут по `starFade = 1 − min(1, 3·density/rho0)` — контрастный фактор: звёзды исчезают раньше, чем небо полностью темнеет.
- **Свет**: причина пересвета — AmbientLight 0.7 + DirectionalLight 2.0 без tone mapping (дневная сторона > 1.0 клиппит, ночная освещена на 70%). Новые значения 0.1 / 1.5. Корабль (MeshStandardMaterial без emissive) на ночной стороне чуть виден — реалистично, `shipView.ts` не менялся.
- **Баг направления света (найден пользователем на экране, исправлен)**: DirectionalLight ставился в `norm(ship − star)·1e7` — свет шёл position→target и освещал **антизвёздную** полусферу (закат в атмосфере расходился с освещением ровно на 180°). Баг был в исходном коде, но его маскировали ambient 0.7 и невидимое солнце. Фикс: position = `norm(star − ship)·1e7` (со стороны звезды).

## Тесты (чистые функции, без GL — конвенция planetQuadtree.test.ts)

- `tests/render/starView.test.ts` — угловой размер ядра ≈ 0.0093 рад (0.53°) на 1 AU; орбита родной планеты в `createUniverseWorld` = 1 игровая AU (защита от дрейфа масштаба).
- `tests/render/atmosphereView.test.ts` — systemStar для 1a/1a-1/2a/star3, shellRadius, starFade (0 на поверхности, 1 в космосе, монотонность), atmosphereVisible.
- `tests/render/bodiesView.test.ts` — distantBodies исключает звёзды и центральное, следует за сменой central.

Шейдер юнит-тестами не покрыть — параметры рассеяния и света подбираются визуально (`npm run dev`).

## Проверка

- `npm test`: 95/95 (было 83, +12 новых).
- `npm run build`: tsc + vite green.
- Визуальная проверка пользователем: небо/закат на площадке, лимб с орбиты, Луна и 1b в крейсере, тёмная ночная сторона.