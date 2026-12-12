# Архитектурный рефакторинг рельефа и surface-рендера

Дата: 2026-12-13
Статус: реализовано, проверки записаны в разделе 12

## Видимый результат

После рефакторинга запуск, полёт, посадка, карта, внешний вид планеты и управление камерой остаются прежними. Меняется только внутренняя структура: у высоты рельефа есть один авторитетный контракт, зависимости модулей односторонние, генерация не принадлежит материалам, кэши не выполняют чужую работу, а `Game` не зависит от Three.js.

Океаны, газовые гиганты, новые типы тел, галактическая иерархия и изменения рельефа в эту работу не входят.

## 1. Исходные проблемы

### 1.1. Циклическая зависимость

Сейчас `planetSurfaceMaterial.ts` импортирует `applyGpuTerrainVertex` из `gpuTerrain.ts`, а `gpuTerrain.ts` импортирует `BIOME_GLSL` и `permutationTexture` из `planetSurfaceMaterial.ts`.

Материал знает устройство terrain-геометрии, а terrain-генератор знает устройство материала. Изменение одной подсистемы требует понимания приватных деталей другой.

### 1.2. Два неформальных владельца поля высоты

CPU-функция `surfaceHeight()` в `sim/noise.ts` обслуживает Rapier и камеру. GLSL-функция `terrainFields()` в `planetSurfaceMaterial.ts` обслуживает geometry atlas и цветовой cubemap.

Seed и permutation-таблицы общие, но формулы, константы и seed offsets дублируются вручную. Ни типы, ни тесты не фиксируют их соответствие.

### 1.3. Смешанные ответственности

- `SurfaceMaterialCache` создаёт материалы, запекает cubemap, планирует bake, меняет скомпилированное поведение материала после шести граней и освобождает промежуточные ресурсы.
- `GpuTerrain` владеет GPU bake, atlas slots, очередью, выбором готового предка, stitching, instanced mesh, shader injection и lifecycle.
- `RapierShip` помимо физики владеет генерацией и кэшированием terrain-тайлов.
- `Game.frame()` выполняет симуляцию и сам вызывает конкретный `SceneManager.render()`.

Это затрудняет замену backend-а, тестирование и контроль времени жизни ресурсов.

## 2. Цели

1. Устранить циклические импорты между terrain, material и physics.
2. Сделать CPU-поле авторитетным для физики и камеры, а GPU-поле — явно производной render-реализацией.
3. Иметь единый `TerrainDefinition` для амплитуд, частот, октав, seed offsets и параметров площадки.
4. Проверять численное соответствие CPU/GPU browser parity-тестом с readback.
5. Разделить генерацию тайлов, планирование GPU bake, atlas storage и отрисовку.
6. Разделить material factory, texture baker и material cache.
7. Убрать зависимость `Game` от renderer: главный цикл сначала обновляет игру, затем рисует её состояние.
8. Сохранить существующие LOD, stitching, bake budget, parent fallback, Rapier ground и внешний вид.

## 3. Не входит в объём

- Океаны, газовые гиганты, новые `Body`/surface types.
- Изменение формулы рельефа, биомов, цветов, разрешения cubemap и LOD-констант.
- Web Workers и асинхронная физика.
- Перенос geometry atlas и цветового cubemap на CPU.
- GPU-readback в игровом цикле.
- Галактический spatial index, LRU-вытеснение тел и масштабирование карты на тысячи объектов.
- Генератор TypeScript → GLSL или собственный expression DSL.
- Рефакторинг систем, не связанных с рельефом, surface-материалами и порядком кадра.

### Сознательное ограничение решения

Арифметика шума временно остаётся реализованной на TypeScript и GLSL. Это не два равных источника истины: CPU задаёт физический контракт, `TerrainDefinition` задаёт общие параметры, GPU является производным backend-ом и обязан проходить parity-тест.

Полный CPU-only pipeline отклонён для этого рефакторинга: он потребует заменить не только height atlas, но и GPU cubemap bake, ввести асинхронную генерацию и заново решить производительность первоначального появления планеты. Это отдельное изменение архитектуры исполнения, а не необходимая часть разведения текущих ответственностей.

## 4. Целевые границы модулей

### 4.1. Domain / simulation

#### `src/sim/terrain/TerrainDefinition.ts`

Единый набор значений и раскладки:

- амплитуды равнин и гор;
- частоты biome, terrain и warp;
- количество октав;
- параметры ridged noise и mountain mask;
- pad radius;
- seed offsets и шаг между октавами;
- упорядоченная раскладка permutation rows для GPU.

Модуль не импортирует Three.js и renderer. CPU и GPU получают значения отсюда, а не объявляют независимые литералы.

#### `src/sim/noise.ts`

Только CPU noise primitives и общие seeded permutation-таблицы. Не импортирует renderer.

#### `src/sim/terrain/TerrainField.ts`

Публичный CPU-контракт:

```ts
surfaceHeight(body: Body, point: Vec3): number
terrainFields(body: Body, point: Vec3): { height: number; mountainMask: number }
```

Использует `TerrainDefinition`. Остаётся синхронным: Rapier и camera clamp не становятся асинхронными.

#### `src/sim/terrain/TerrainTile.ts`

Общие чистые типы и вычисления terrain-тайла, не зависящие от Rapier и Three.js:

- `TerrainTileKey = bodyId + face/depth/ix/iz`;
- cube-sphere sampling координат;
- CPU heights для сетки `17×17` и, при необходимости, border `19×19`;
- immutable `Float32Array` результата.

`neighborDepths` не входит в ключ: высоты не зависят от stitching.

### 4.2. Physics

#### `src/physics/TerrainTileCache.ts`

CPU-кэш готовых высот для physics. Хранит производные immutable tiles, а не вторую формулу рельефа. Отвечает только за lookup, retain/release активных ключей и очистку при смене тела.

#### `src/physics/RapierGround.ts`

Из `RapierShip` выделяется владелец ground:

- выбирает deepest physics leaves через существующий `selectNodes()`;
- получает высоты из `TerrainTileCache`;
- создаёт и удаляет Rapier bodies/colliders;
- двигает kinematic ground при floating-origin update;
- предоставляет `RapierShip` операции над активными ground leaves.

`RapierShip` больше не вычисляет шум и не владеет самостоятельной реализацией tile cache.

### 4.3. Render / terrain

#### `src/render/terrain/GpuTerrainField.ts`

GLSL-реализация производного render-поля и permutation texture. Импортирует `TerrainDefinition`, но ничего не знает о `MeshStandardMaterial`.

#### `src/render/terrain/TerrainHeightAtlas.ts`

Только GPU-хранилище высот:

- `R32F` render target;
- выделение и освобождение slots;
- bake переданного тайла в переданный slot;
- проверка framebuffer;
- dispose.

Не выбирает LOD, не решает, какой предок видим, и не создаёт материалы.

#### `src/render/terrain/TerrainTileScheduler.ts`

Владеет readiness:

- очередь requested tiles;
- существующий бюджет `24` bake за update;
- coarse-first;
- nearest ready ancestor;
- удержание pending/display tiles;
- освобождение ненужных slots.

Не выполняет noise самостоятельно и не обновляет instance matrices.

#### `src/render/terrain/TerrainMeshRenderer.ts`

Только представление:

- общая сетка `17×17`;
- `InstancedMesh`;
- tile/slot/stitch attributes;
- rotation и floating-origin matrices;
- draw count и visibility.

#### `src/render/terrain/TerrainVertexShader.ts`

Vertex displacement, normals и stitching shader. Не импортирует material factory. Material factory использует этот модуль односторонне.

#### `src/render/terrain/GpuTerrain.ts`

Небольшой facade, координирующий scheduler, atlas и mesh renderer. Приватные классы текущего `GpuTerrain` не обязаны становиться публичным API приложения.

### 4.4. Render / surface material

#### `src/render/SurfaceMaterialFactory.ts`

Создаёт procedural и baked material variants. Только factory знает, как подключаются surface color и terrain vertex shader.

После возврата материала factory не заменяет его `onBeforeCompile`, `vertexColors` или `customProgramCacheKey`.

#### `src/render/SurfaceTextureBaker.ts`

Владеет bake scene, bake material, текущей гранью и очередью тел. Запекает существующие шесть граней cubemap, используя производное `GpuTerrainField`.

После завершения помечает запись готовой. Не создаёт постоянные материалы тел и не хранит глобальный cache.

#### `src/render/SurfaceMaterialCache.ts`

Только хранит `SurfaceEntry`:

```text
body
procedural/baked materials
cubemap
baking/ready state
```

Предоставляет текущий material и explicit `dispose(bodyId)` / `dispose()`. Вытеснение по LRU в объём не входит, но lifecycle не должен быть скрыт внутри bake.

Переход procedural → baked является состоянием entry, а не поздней мутацией уже выданного shader callback. Consumers запрашивают текущий material при update и заменяют ссылку на mesh при смене variant.

## 5. UML: зависимости и владение

```mermaid
classDiagram
    direction LR

    class Main {
        +frame(dt)
    }
    class Game {
        +update(dt)
        +ship
        +fullWorld
        +central
    }
    class SceneManager {
        +render(game)
    }
    class RapierShip {
        +buildGround(body, shipLocal)
        +step(dt, ...)
    }
    class RapierGround {
        +rebuild(body, shipLocal)
        +moveGround(origin)
        +clear()
    }
    class TerrainTileCache {
        +get(body, key)
        +retain(keys)
        +release(keys)
        +clear()
    }
    class TerrainField {
        +surfaceHeight(body, point)
        +terrainFields(body, point)
    }
    class TerrainDefinition {
        +parameters
        +permutationRows
    }

    class PlanetView {
        +update(game, planetPos, origin)
    }
    class GpuTerrain {
        +update(body, leaves, ...)
        +setVisible(visible)
        +dispose()
    }
    class TerrainTileScheduler {
        +schedule(leaves)
    }
    class TerrainHeightAtlas {
        +reserve(nodes)
        +bake(batch, budget)
        +release(keys)
        +dispose()
    }
    class TerrainMeshRenderer {
        +draw(displayLeaves, ...)
    }
    class GpuTerrainField {
        +glslChunk
        +permutationTexture(body)
    }

    class SurfaceMaterialFactory {
        +create(body, geometryKind)
    }
    class SurfaceTextureBaker {
        +update()
        +dispose()
    }
    class SurfaceMaterialCache {
        +material(body, geometryKind)
        +dispose(bodyId)
        +dispose()
    }

    Main --> Game
    Main --> SceneManager
    Game --> RapierShip
    RapierShip --> RapierGround
    RapierGround --> TerrainTileCache
    TerrainTileCache --> TerrainField
    TerrainField --> TerrainDefinition

    SceneManager --> PlanetView
    SceneManager --> SurfaceMaterialCache
    SceneManager --> SurfaceTextureBaker
    PlanetView --> GpuTerrain
    GpuTerrain --> TerrainTileScheduler
    GpuTerrain --> TerrainHeightAtlas
    GpuTerrain --> TerrainMeshRenderer
    TerrainHeightAtlas --> GpuTerrainField
    SurfaceTextureBaker --> GpuTerrainField
    SurfaceMaterialCache --> SurfaceMaterialFactory
    GpuTerrainField --> TerrainDefinition
```

Правила направления зависимостей:

- `sim/terrain` не импортирует `render`, `physics` или Three.js.
- `physics` зависит от CPU terrain API, но не от GPU terrain API.
- `render` может читать `Body`, `World` и `TerrainDefinition`.
- material factory зависит от terrain shader, но terrain shader не зависит от material factory.
- `Game` не импортирует `SceneManager` или Three.js.

## 6. UML: порядок кадра

```mermaid
sequenceDiagram
    autonumber
    participant Main
    participant Game
    participant Ground as RapierGround
    participant CPUField as TerrainField
    participant Scene as SceneManager
    participant Terrain as GpuTerrain
    participant Scheduler as TerrainTileScheduler
    participant Atlas as TerrainHeightAtlas
    participant GPUField as GpuTerrainField

    Main->>Game: update(dt)
    Game->>Ground: rebuild(body, shipLocal)
    Ground->>CPUField: heights for new physics tiles
    CPUField-->>Ground: Float32Array
    Game->>Game: rapier.step(dt)
    Game-->>Main: updated state

    Main->>Scene: render(game)
    Scene->>Terrain: update(body, leaves, planetPos, origin)
    Terrain->>Scheduler: schedule(leaves)
    Scheduler->>Atlas: bake(batch, budget = 24)
    Atlas->>GPUField: derived terrainFields(...)
    GPUField-->>Atlas: signed height
    Scheduler-->>Terrain: display leaves / nearest ready ancestors
    Terrain->>Terrain: meshRenderer.draw(display)
    Scene->>Scene: materials, atmosphere, camera, composite
```

Свойства порядка:

- Physics получает синхронные CPU-высоты до `rapier.step()`.
- Renderer не участвует в физическом состоянии.
- GPU-readback отсутствует в игровом кадре.
- Render bake остаётся ограниченным и может показывать готового предка.
- Camera clamp продолжает использовать CPU `surfaceHeight()` после обновления состояния игры.

## 7. Материалы и lifecycle

Каждый `SurfaceEntry` проходит явный путь:

```text
absent → procedural/baking → baked/ready → disposed
```

- При обращении cache создаёт entry через factory и ставит его в очередь baker.
- До готовности cubemap consumers получают procedural material.
- Baker запекает не более одной грани за существующий update, как сейчас.
- После шестой грани entry становится ready, consumers получают baked material.
- Промежуточная permutation texture освобождается baker после завершения работы.
- Смена варианта не меняет displacement, terrain uniforms или stitching.
- `dispose(bodyId)` освобождает оба material variants, cubemap и незавершённые bake-ссылки на тело.

Никакой модуль не меняет shader callback материала после того, как material был выдан consumer-у.

## 8. Порядок реализации

Каждый шаг самостоятельно оставляет приложение работоспособным; объединять всё в один безусловный rewrite не требуется.

### Шаг 1. Зафиксировать текущее поведение

- Добавить characterization-тесты для текущих height samples, tile keys, material transition и порядка кадра там, где их нет.
- Снять baseline: старт, полёт со сменой LOD, посадка, карта, смена центрального тела.
- Записать p95 frame time и время появления новых terrain leaves до изменений.

### Шаг 2. Ввести `TerrainDefinition` и разорвать цикл

- Перенести общие параметры и seed row layout в `TerrainDefinition`.
- Вынести `GpuTerrainField` и `TerrainVertexShader` из material/gpuTerrain.
- Перевести CPU и GPU на общий definition.
- Добавить browser readback parity-тест существующих формул до любого перемещения кода.

### Шаг 3. Разделить terrain generation, scheduling и drawing

- Выделить `TerrainHeightAtlas`, `TerrainTileScheduler`, `TerrainMeshRenderer` и facade `GpuTerrain`.
- Сохранить atlas capacity, `24` bake/update, coarse-first, nearest ready ancestor и stitch masks.
- Не менять LOD selection и vertex formulas.

### Шаг 4. Отделить physics ground от ship dynamics

- Перенести CPU tile generation/cache и ground leaves в `RapierGround` и `TerrainTileCache`.
- Оставить в `RapierShip` состояние корабля, силы, substeps, floating origin и интеграцию.
- Не менять deepest-only physics set и координаты Rapier vertices.

### Шаг 5. Разделить material factory, baker и cache

- Ввести явные procedural/baked variants и состояние entry.
- Убрать позднюю мутацию `onBeforeCompile`, `vertexColors` и `customProgramCacheKey`.
- Обновить consumers, чтобы они принимали смену material variant без потери terrain displacement.
- Добавить explicit dispose.

### Шаг 6. Убрать renderer из `Game`

- Переименовать текущую симуляционную часть `Game.frame()` в `Game.update()`.
- В `main.ts` вызывать последовательно `game.update(dt)`, затем `scene.render(game)`.
- Обновить HUD/map orchestration без изменения их видимого поведения.
- Удалить `SceneManager`-поле и render imports из `Game`.

## 9. Тестирование

### 9.1. Unit tests

- `TerrainDefinition`: CPU offsets и GPU permutation rows совпадают по порядку и значениям.
- `TerrainField`: существующие determinism, boundedness, continuity и pad tests остаются зелёными.
- `TerrainTile`: одинаковый key даёт одинаковые heights; neighbor mask не влияет на tile.
- `TerrainTileCache`: retain/release, смена тела и отсутствие повторной генерации активного tile.
- `TerrainTileScheduler`: бюджет, coarse-first, ready ancestor, release и atlas overflow.
- `RapierGround`: deepest-only set, создание/удаление leaves и сохранение существующих bodies.
- `SurfaceMaterialCache`: procedural → ready → dispose, смена тела и отсутствие обращения к disposed cubemap.
- `Game.update()`: не требует renderer и даёт то же состояние, что прежняя симуляционная часть `frame()`.

### 9.2. Browser CPU/GPU parity

Readback используется только в диагностическом тесте:

- одинаковые face/UV на не менее чем двух гранях;
- площадка, равнины и горы;
- внутренние и border texels;
- несколько глубин;
- signed height в метрах.

Начальный проектный допуск — `5 см`, как в существующей GPU terrain spec. Если он не выполняется, сначала измерить и объяснить float32/float64 и shader differences; нельзя молча увеличивать допуск.

Stitched vertices сравниваются с грубой хордой, а не напрямую с исходным `surfaceHeight()`.

### 9.3. Регрессионная проверка

- `npm test`, `npm run build`, `npm run lint`.
- Стартовая площадка и посадка: нет изменения высоты, проседания и контакта.
- Полёт со сменой LOD: нет исчезнувшей планеты, щелей и нового popping сверх существующего parent fallback.
- Ребро куба: геометрия и освещение сохраняются.
- Смена центрального тела: старые terrain/material resources не используются.
- Procedural → baked transition: цвет не исчезает, displacement и normals не отключаются.
- Flight camera orbit/zoom и map controls работают раздельно.
- WebGL console не содержит новых ошибок.

## 10. Критерии принятия

1. Цикла `planetSurfaceMaterial ↔ gpuTerrain` больше нет; terrain shader не импортирует material module.
2. `Game` не импортирует Three.js/`SceneManager`; главный цикл явно вызывает update затем render.
3. Все terrain-константы и seed row layout имеют единый источник в `TerrainDefinition`.
4. CPU остаётся единственным поставщиком высот для Rapier и camera clamp.
5. GPU height/color fields объявлены производными render backend-ами и проходят browser parity-проверку.
6. `SurfaceMaterialCache` не запекает текстуры и не меняет shader callbacks уже выданных материалов.
7. `GpuTerrain` является facade; atlas storage, scheduling и mesh drawing имеют отдельные владельцы.
8. `RapierShip` не генерирует noise; ground lifecycle вынесен в отдельный компонент.
9. Существующие LOD, stitching, `24` bake/update, parent fallback и physics deepest set сохранены.
10. Автоматические проверки зелёные, визуальные регрессии отсутствуют, результаты baseline/after frame-time измерений записаны в спеку после реализации.

## 11. Что эта архитектура упрощает дальше, но не реализует сейчас

- Замену GPU height backend на CPU/Worker без возврата циклических material dependencies.
- Ограничение и вытеснение ресурсов при большом числе тел через explicit cache lifecycle.
- Введение разных surface renderers без добавления их ответственности в `TerrainField`.
- Независимое тестирование physics ground и render readiness.
- Профилирование отдельно CPU generation, GPU bake, scheduling и draw.

## 12. Результаты реализации и проверок

Реализованы все шаги 2–6: общий `TerrainDefinition`, раздельные CPU terrain/tiles, `RapierGround` и `TerrainTileCache`, render atlas/scheduler/mesh/facade, procedural/baked material variants с отдельными factory/baker/cache и последовательный `Game.update()` → `SceneManager.render()`.

Проверки 2026-12-13:

- `npm test`: 36 файлов, 199 тестов — успешно.
- `npm run build`: TypeScript и production Vite build — успешно. Сохранилось существующее предупреждение Vite о размере основного chunk.
- `npm run lint`: успешно.
- Browser CPU/GPU parity: 1083 samples, три грани и три глубины, включая border texels; максимальная абсолютная ошибка `0.033599853515625 m`, что меньше допуска `0.05 m`.
- Во время диагностики найдена и исправлена регрессия переноса GLSL: у `BA`, `AB` и `BB` на дальней Z-грани Perlin отсутствовал `+1` к permutation index. До исправления ошибка достигала `2589.507598876953 m`; допуск не изменялся. В исходном `planetSurfaceMaterial.ts` эти индексы были правильными.
- Fullscreen triangle baker восстановлен до трёх вершин; regression-тест проверяет `position.count === 3` и конечный bounding sphere.
- После исправлений стартовая поверхность отображается, procedural → baked transition не даёт чёрной поверхности, в WebGL console нет NaN и shader errors. Отдельная 404 относится к favicon и не связана с рефакторингом.
- Контакт корабля с ground, deepest-only physics set и движение ground frame покрыты зелёными `RapierShip`/`Game` regression-тестами; material transition, LOD scheduler и map consumers покрыты unit-тестами.

Сравнительный baseline/after frame-time эксперимент не проводился, поэтому численная часть критерия 10 о производительности не подтверждена. Никакого изменения bake budget, LOD selection или формул vertex displacement при рефакторинге не производилось, кроме исправления ошибочно перенесённых Perlin corner indices.
