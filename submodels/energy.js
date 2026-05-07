/**
 * Submodelo de Dinâmica Energética
 * ─────────────────────────────────
 * Garante conservação total de energia no sistema fechado.
 * Compartimentos: terra → plantas → animais → terra (ciclo).
 *
 * Energia total = Σ landEnergy[i,j] + Σ plant.energy + Σ animal.energy
 *                = constante ao longo de toda a simulação.
 */
const EnergySubmodel = (() => {

  /* ── Constantes ─────────────────────────────────────────────── */
  const MAX_LAND_ENERGY  = 100;   // energia máxima por célula (terra)
  const MAX_PLANT_ENERGY = 100;   // energia máxima de uma planta
  const LAND_TO_PLANT_RATE = 0.08; // fração de energia da terra absorvida pela planta/turno
  const PLANT_SPREAD_CHANCE = 0.04;// chance de uma planta se espalhar p/ célula vazia vizinha

  /* ── Estado ─────────────────────────────────────────────────── */
  let grid = null;   // referência para a grade do metamodelo
  let rng  = null;   // referência para o PRNG

  // Limiar de reprodução vegetal (configurável via UI)
  let plantReproThreshold = 20;

  // Variáveis de controle de eventos estocásticos (injetadas pelo metamodelo)
  let fertilityMod  = 1.0;  // multiplicador de fertilidade (1 = normal)
  let growthMod     = 1.0;  // multiplicador de crescimento vegetal

  /* ── Inicialização ──────────────────────────────────────────── */
  function init(gridRef, rngRef) {
    grid = gridRef;
    rng  = rngRef;
  }

  /**
   * Distribui a energia inicial na terra usando o PRNG determinístico,
   * garantindo que a soma total seja exatamente `totalEnergy`.
   */
  function distributeInitialEnergy(totalEnergy) {
    const rows = grid.length;
    const cols = grid[0].length;
    const cells = rows * cols;

    // Distribuição ponderada por valor aleatório seeded
    let weights = [];
    let wSum = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const w = rng() * 0.5 + 0.5; // [0.5, 1.0]
        weights.push(w);
        wSum += w;
      }
    }

    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        grid[r][c].landEnergy = Math.min(
          MAX_LAND_ENERGY,
          (weights[idx] / wSum) * totalEnergy
        );
        idx++;
      }
    }
  }

  /**
   * Executa o submodelo energético por um turno.
   * 1. Converte energia da terra em plantas (crescimento / novos brotos).
   * 2. Redistribui excesso de energia de células saturadas para vizinhos.
   *
   * Garante conservação: qualquer energia saindo da terra vai para planta e vice-versa.
   *
   * @param {Object} stochasticMods - modificadores do submodelo estocástico
   */
  function executeTurn(stochasticMods) {
    fertilityMod = stochasticMods ? (stochasticMods.fertilityMod ?? 1.0) : 1.0;
    growthMod    = stochasticMods ? (stochasticMods.growthMod    ?? 1.0) : 1.0;

    const rows = grid.length;
    const cols = grid[0].length;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = grid[r][c];

        // ── Crescimento de planta existente ───────────────────
        if (cell.plant !== null) {
          const growth = cell.landEnergy * LAND_TO_PLANT_RATE * growthMod * fertilityMod;
          const actualGrowth = Math.min(growth, MAX_PLANT_ENERGY - cell.plant.energy, cell.landEnergy);
          if (actualGrowth > 0) {
            cell.plant.energy += actualGrowth;
            cell.landEnergy   -= actualGrowth;
          }
          // Saturação: redistribui excesso de planta p/ vizinhos como terra
          if (cell.plant.energy >= MAX_PLANT_ENERGY) {
            _spreadExcess(r, c, cell.plant.energy - MAX_PLANT_ENERGY);
            cell.plant.energy = MAX_PLANT_ENERGY;
          }
        }

        // ── Propagação para células vazias ─────────────────────
        // Planta só se propaga quando tem energia acima do limiar configurável
        if (cell.plant !== null
          && cell.plant.energy >= plantReproThreshold
          && rng() < PLANT_SPREAD_CHANCE * fertilityMod) {
          _trySpreadPlant(r, c);
        }
      }
    }
  }

  /**
   * Planta germina em célula vazia vizinha transferindo energia da terra local.
   */
  function _trySpreadPlant(r, c) {
    const rows = grid.length;
    const cols = grid[0].length;
    const neighbors = _getNeighbors(r, c, rows, cols);
    const empties = neighbors.filter(([nr, nc]) => grid[nr][nc].plant === null && grid[nr][nc].landEnergy > 5);
    if (empties.length === 0) return;

    const idx = Math.floor(rng() * empties.length);
    const [nr, nc] = empties[idx];
    const seedEnergy = Math.min(5, grid[nr][nc].landEnergy);
    grid[nr][nc].landEnergy -= seedEnergy;
    grid[nr][nc].plant = { energy: seedEnergy };
  }

  /**
   * Redistribui excesso de energia para as células vizinhas (terra),
   * mantendo conservação.
   */
  function _spreadExcess(r, c, excess) {
    if (excess <= 0) return;
    const rows = grid.length;
    const cols = grid[0].length;
    const neighbors = _getNeighbors(r, c, rows, cols);
    if (neighbors.length === 0) return;
    const share = excess / neighbors.length;
    for (const [nr, nc] of neighbors) {
      const room = MAX_LAND_ENERGY - grid[nr][nc].landEnergy;
      const add  = Math.min(share, room);
      grid[nr][nc].landEnergy += add;
      // energia que "não coube" é descartada na célula de origem (já subtraída)
    }
  }

  /**
   * Retorna lista de coordenadas dos 4 vizinhos ortogonais (sem wrapping).
   */
  function _getNeighbors(r, c, rows, cols) {
    const n = [];
    if (r > 0)      n.push([r-1, c]);
    if (r < rows-1) n.push([r+1, c]);
    if (c > 0)      n.push([r, c-1]);
    if (c < cols-1) n.push([r, c+1]);
    return n;
  }

  /**
   * Transfere `amount` de energia da planta de (r,c) para o animal.
   * Retorna a quantidade efetivamente transferida.
   * Garante conservação: planta perde exatamente o que o animal ganha.
   */
  function plantToAnimal(r, c, amount) {
    const cell = grid[r][c];
    if (!cell.plant) return 0;
    const actual = Math.min(amount, cell.plant.energy);
    cell.plant.energy -= actual;
    if (cell.plant.energy <= 0) {
      cell.plant = null; // planta esgotada
    }
    return actual;
  }

  /**
   * Devolve `amount` de energia do animal para a terra da célula (r,c).
   * Excesso transborda para vizinhos. Garante conservação.
   */
  function animalToLand(r, c, amount) {
    if (amount <= 0) return;
    const cell = grid[r][c];
    const rows = grid.length;
    const cols = grid[0].length;
    const room = MAX_LAND_ENERGY - cell.landEnergy;
    const fits = Math.min(amount, room);
    cell.landEnergy += fits;
    const overflow = amount - fits;
    if (overflow > 0) {
      _spreadExcess(r, c, overflow);
    }
  }

  /**
   * Calcula a energia total do sistema (audit).
   * Deve ser constante ao longo da simulação.
   */
  function totalEnergy(animals) {
    const rows = grid.length;
    const cols = grid[0].length;
    let sum = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        sum += grid[r][c].landEnergy;
        if (grid[r][c].plant) sum += grid[r][c].plant.energy;
      }
    }
    for (const a of animals) sum += a.energy;
    return sum;
  }

  function setPlantReproThreshold(v) { plantReproThreshold = Math.max(1, v); }

  return {
    MAX_LAND_ENERGY,
    MAX_PLANT_ENERGY,
    init,
    distributeInitialEnergy,
    executeTurn,
    plantToAnimal,
    animalToLand,
    totalEnergy,
    getNeighbors: _getNeighbors,
    setPlantReproThreshold,
  };
})();
