/**
 * MetamodelManager
 * ─────────────────
 * Orquestra a execução sequencial de todos os submodelos,
 * garante conservação de energia e controla o fluxo
 * de simulações simples e multi-iteração.
 *
 * Fluxo por turno (executeTurn):
 *   1. Eventos estocásticos  → StochasticSubmodel
 *   2. Dinâmica energética   → EnergySubmodel
 *   3. Metabolismo + movimento → MetabolismSubmodel
 *   4. Reprodução            → ReproductionSubmodel
 *   5. Mortalidade           → MortalitySubmodel
 *   6. Estrutura etária      → DemographySubmodel
 *   7. Métricas              → MetricsModule
 *
 * PRNG determinístico: mulberry32
 */
const MetamodelManager = (() => {

  /* ═══════════════════════════════════════════════════════════════
     PRNG — mulberry32 (determinístico, seeded)
  ═══════════════════════════════════════════════════════════════ */
  function mulberry32(seed) {
    let s = seed >>> 0;
    return () => {
      s |= 0; s = s + 0x6D2B79F5 | 0;
      let t = Math.imul(s ^ s >>> 15, 1 | s);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ═══════════════════════════════════════════════════════════════
     ESTADO DO METAMODELO
  ═══════════════════════════════════════════════════════════════ */
  let rng     = null;
  let grid    = null;    // grade [rows][cols] = { landEnergy, plant, animal }
  let animals = [];      // array mestre de animais vivos

  let ROWS = 0;
  let COLS = 0;
  let CELL_SIZE = 10;

  // Configuração corrente (sincronizada com UI)
  let cfg = {
    seed:          42,
    initialAnimals: 2,
    plantDensity:  0.90,
    plantRepro:    5,
    animalRepro:   150,
    lifespan:      50,
    metabolismRate: 9,
    turnsPerIter:  500,
    iterations:    10,
    speedMs:       10,
  };

  // Controles de execução
  let currentTurn     = 0;
  let currentIteration = 0;
  let running         = false;
  let paused          = false;
  let multiRunning    = false;
  let _loopTimer      = null;

  // Energia total inicial (invariante)
  let totalEnergyTarget = 0;

  // Callbacks para a UI
  let onTurnCallback      = null;
  let onIterationCallback = null;
  let onFinishCallback    = null;
  let onEventCallback     = null;

  /* ═══════════════════════════════════════════════════════════════
     INICIALIZAÇÃO
  ═══════════════════════════════════════════════════════════════ */

  /**
   * Configura as dimensões do canvas e inicializa o metamodelo.
   * Chamado uma vez ao carregar e ao redimensionar.
   */
  function setup(canvasWidth, canvasHeight, cellSize) {
    CELL_SIZE = cellSize;
    COLS = Math.floor(canvasWidth  / CELL_SIZE);
    ROWS = Math.floor(canvasHeight / CELL_SIZE);
  }

  /**
   * Inicializa (ou reinicializa) uma iteração de simulação.
   * Cria a grade, distribui energia, semeia plantas e animais.
   */
  function initSimulation() {
    rng = mulberry32(cfg.seed);

    // ── Cria grade vazia ───────────────────────────────────────
    grid = [];
    for (let r = 0; r < ROWS; r++) {
      grid.push([]);
      for (let c = 0; c < COLS; c++) {
        grid[r].push({ landEnergy: 0, plant: null, animal: null });
      }
    }

    // ── Inicializa submodelos com referências ──────────────────
    EnergySubmodel.init(grid, rng);
    MetabolismSubmodel.init(grid, rng);
    ReproductionSubmodel.init(grid, rng);
    DemographySubmodel.init(rng);
    MortalitySubmodel.init(rng);
    MortalitySubmodel.setGrid(grid);
    StochasticSubmodel.init(rng);

    // Configura parâmetros ajustáveis
    MetabolismSubmodel.setMetabolismRate(cfg.metabolismRate);
    ReproductionSubmodel.setThreshold(cfg.animalRepro);
    ReproductionSubmodel.setLifespan(cfg.lifespan);
    ReproductionSubmodel.resetIdCounter();
    EnergySubmodel.setPlantReproThreshold(cfg.plantRepro);

    // ── Distribui energia inicial na terra ─────────────────────
    const cellCount = ROWS * COLS;
    totalEnergyTarget = cellCount * EnergySubmodel.MAX_LAND_ENERGY * 0.5;
    EnergySubmodel.distributeInitialEnergy(totalEnergyTarget);

    // ── Semeia plantas ─────────────────────────────────────────
    _seedPlants();

    // ── Recalcula energia total após plantas (conservação) ─────
    // As plantas já foram descontadas da terra em _seedPlants.
    // Apenas registra o target real.
    animals = [];
    totalEnergyTarget = EnergySubmodel.totalEnergy(animals);

    // ── Semeia animais ─────────────────────────────────────────
    _seedAnimals();

    // Recalcula target incluindo energia dos animais (tirada da terra)
    totalEnergyTarget = EnergySubmodel.totalEnergy(animals);

    // ── Reinicia métricas da iteração ──────────────────────────
    MetricsModule.resetIteration();
    currentTurn = 0;
  }

  /**
   * Semeia plantas no grid com a densidade configurada.
   * Energia das plantas é descontada da terra (conservação).
   */
  function _seedPlants() {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (rng() < cfg.plantDensity) {
          const cell = grid[r][c];
          const plantE = cell.landEnergy * (0.3 + rng() * 0.5);
          const actual = Math.min(plantE, cell.landEnergy);
          cell.landEnergy -= actual;
          cell.plant = { energy: actual };
        }
      }
    }
  }

  /**
   * Semeia animais em posições aleatórias.
   * Energia dos animais é descontada da terra (conservação).
   */
  function _seedAnimals() {
    const initialEnergy = cfg.lifespan * cfg.metabolismRate * 10; // energia inicial generosa
    for (let i = 0; i < cfg.initialAnimals; i++) {
      let tries = 0;
      while (tries++ < 1000) {
        const r = Math.floor(rng() * ROWS);
        const c = Math.floor(rng() * COLS);
        if (grid[r][c].animal) continue;
        // Retira energia da terra
        const takeFromLand = Math.min(initialEnergy, grid[r][c].landEnergy);
        grid[r][c].landEnergy -= takeFromLand;
        const animal = DemographySubmodel.createAnimal(c, r, takeFromLand, cfg.lifespan, i + 1);
        grid[r][c].animal = animal;
        animals.push(animal);
        break;
      }
    }
  }

  /* ═══════════════════════════════════════════════════════════════
     EXECUÇÃO DE TURNO
  ═══════════════════════════════════════════════════════════════ */

  /**
   * Executa um único turno da simulação.
   * Sequência obrigatória conforme especificação.
   */
  function executeTurn() {
    currentTurn++;

    // ── 1. Eventos estocásticos ────────────────────────────────
    const mods = StochasticSubmodel.executeTurn(currentTurn);
    const activeEvents = StochasticSubmodel.getActiveEvents();

    // Notifica UI sobre eventos ativos
    if (onEventCallback && activeEvents.length > 0) {
      onEventCallback(activeEvents);
    }

    // ── 2. Submodelo energético (crescimento de plantas) ───────
    EnergySubmodel.executeTurn(mods);

    // ── 3. Metabolismo + movimento ─────────────────────────────
    MetabolismSubmodel.executeTurn(animals, mods);

    // ── 4. Reprodução ──────────────────────────────────────────
    const newborn = ReproductionSubmodel.executeTurn(animals, mods);
    const births  = newborn.length;
    animals.push(...newborn);

    // ── 5. Mortalidade ─────────────────────────────────────────
    const { survivors, dead } = MortalitySubmodel.executeTurn(animals, mods);
    const deaths = dead.length;
    animals = survivors;

    // ── 6. Estrutura etária ────────────────────────────────────
    DemographySubmodel.ageTurn(animals);

    // ── 7. Métricas ────────────────────────────────────────────
    MetricsModule.recordTurn(currentTurn, animals, grid, activeEvents, births, deaths);

    // ── Callback de turno para UI ──────────────────────────────
    if (onTurnCallback) onTurnCallback(currentTurn, animals, grid, activeEvents);
  }

  /* ═══════════════════════════════════════════════════════════════
     LOOP DE SIMULAÇÃO (TEMPO REAL)
  ═══════════════════════════════════════════════════════════════ */

  function startLoop() {
    running = true;
    paused  = false;
    _scheduleNext();
  }

  function _scheduleNext() {
    if (!running || paused) return;
    _loopTimer = setTimeout(() => {
      executeTurn();
      _scheduleNext();
    }, cfg.speedMs);
  }

  function pause() {
    paused = !paused;
    if (!paused) _scheduleNext();
  }

  function stopLoop() {
    running = false;
    clearTimeout(_loopTimer);
  }

  /* ═══════════════════════════════════════════════════════════════
     MULTI-ITERAÇÃO
  ═══════════════════════════════════════════════════════════════ */

  /**
   * Roda N iterações em modo headless (sem animação = máxima velocidade).
   * Usa setTimeout chunked para não travar a UI.
   */
  function runMultiple() {
    stopLoop();
    multiRunning = true;
    MetricsModule.resetAll();
    currentIteration = 0;
    _runNextIteration();
  }

  function _runNextIteration() {
    if (!multiRunning || currentIteration >= cfg.iterations) {
      multiRunning = false;
      MetricsModule.finalizeIteration(currentIteration - 1);
      if (onFinishCallback) onFinishCallback(MetricsModule.computeAggregateStats());
      return;
    }

    if (currentIteration > 0) {
      MetricsModule.finalizeIteration(currentIteration - 1);
    }

    // Reinicia com seed incremental para variabilidade entre iterações
    cfg.seed = cfg.seed + currentIteration;
    initSimulation();
    cfg.seed = cfg.seed - currentIteration; // restaura seed base

    if (onIterationCallback) onIterationCallback(currentIteration + 1, cfg.iterations);

    _runIterationChunked(0, () => {
      currentIteration++;
      _runNextIteration();
    });
  }

  /**
   * Roda uma iteração em chunks de 50 turnos para não bloquear a UI.
   */
  function _runIterationChunked(turnsDone, onComplete) {
    const CHUNK = 50;
    const end   = Math.min(turnsDone + CHUNK, cfg.turnsPerIter);

    for (let i = turnsDone; i < end; i++) {
      executeTurn();
    }

    // Notifica UI com snapshot parcial
    if (onTurnCallback) onTurnCallback(currentTurn, animals, grid, []);

    if (end < cfg.turnsPerIter) {
      setTimeout(() => _runIterationChunked(end, onComplete), 0);
    } else {
      onComplete();
    }
  }

  function stopMulti() { multiRunning = false; }

  /* ═══════════════════════════════════════════════════════════════
     API PÚBLICA
  ═══════════════════════════════════════════════════════════════ */

  function setConfig(key, val) { cfg[key] = val; }
  function getConfig()         { return { ...cfg }; }
  function getGrid()           { return grid; }
  function getAnimals()        { return animals; }
  function getCurrentTurn()    { return currentTurn; }
  function getDimensions()     { return { ROWS, COLS, CELL_SIZE }; }
  function isPaused()          { return paused; }
  function isRunning()         { return running; }
  function isMultiRunning()    { return multiRunning; }
  function getTotalEnergyTarget() { return totalEnergyTarget; }

  function onTurn(cb)      { onTurnCallback = cb; }
  function onIteration(cb) { onIterationCallback = cb; }
  function onFinish(cb)    { onFinishCallback = cb; }
  function onEvent(cb)     { onEventCallback = cb; }

  /**
   * Reinicia a simulação com os parâmetros correntes e começa o loop.
   */
  function restart() {
    stopLoop();
    initSimulation();
    startLoop();
  }

  return {
    setup,
    restart,
    startLoop,
    stopLoop,
    pause,
    runMultiple,
    stopMulti,
    executeTurn,
    setConfig,
    getConfig,
    getGrid,
    getAnimals,
    getCurrentTurn,
    getDimensions,
    isPaused,
    isRunning,
    isMultiRunning,
    getTotalEnergyTarget,
    onTurn,
    onIteration,
    onFinish,
    onEvent,
  };
})();
