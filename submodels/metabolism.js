/**
 * Submodelo de Metabolismo
 * ────────────────────────
 * Responsável por:
 *   - Custo metabólico por turno (consumo de energia do animal)
 *   - Conversão eficiente de energia planta → animal ao comer
 *   - Movimento do animal pelo grid (busca por alimento)
 *
 * O custo metabólico não é destruído: vai para a terra (calor/detritos).
 * Isso garante conservação de energia.
 */
const MetabolismSubmodel = (() => {

  /* ── Eficiência de conversão planta → animal ─────────────────── */
  const CONVERSION_EFFICIENCY = 0.75; // 75% da energia da planta vira energia animal

  /* ── Quantidade de energia que o animal tenta comer/turno ─────── */
  const BITE_SIZE = 20;

  let grid           = null;
  let rng            = null;
  let metabolismRate = 3; // configurável via UI

  function init(gridRef, rngRef) {
    grid = gridRef;
    rng  = rngRef;
  }

  function setMetabolismRate(rate) {
    metabolismRate = rate;
  }

  /**
   * Executa o turno metabólico para todos os animais:
   * 1. Tenta comer planta na célula atual.
   * 2. Se sem planta, move para vizinho com planta (ou vizinho qualquer).
   * 3. Cobra custo metabólico; custo vai para a terra.
   *
   * @param {Array}  animals
   * @param {Object} stochasticMods - modificadores externos
   */
  function executeTurn(animals, stochasticMods) {
    const metabMod = stochasticMods ? (stochasticMods.metabolismMod ?? 1.0) : 1.0;
    const rows = grid.length;
    const cols = grid[0].length;

    for (const animal of animals) {
      if (!animal.alive) continue;

      // ── 1. Tentar comer na posição atual ───────────────────────
      const ate = _tryEat(animal);

      // ── 2. Mover (independente de ter comido, para explorar) ───
      _move(animal, rows, cols);

      // ── 3. Tentar comer novamente na nova posição ──────────────
      if (!ate) _tryEat(animal);

      // ── 4. Custo metabólico (baseado na classe etária) ─────────
      const cost = _metabolicCost(animal, metabMod);
      animal.energia -= cost;
      // Custo retorna à terra → conservação de energia
      EnergySubmodel.animalToLand(animal.y, animal.x, cost);
    }
  }

  /**
   * Tenta comer a planta na célula atual do animal.
   * Usa eficiência de conversão.
   * @returns {boolean} se comeu
   */
  function _tryEat(animal) {
    const cell = grid[animal.y]?.[animal.x];
    if (!cell || !cell.plant || cell.plant.energy <= 0) return false;

    const extracted = EnergySubmodel.plantToAnimal(animal.y, animal.x, BITE_SIZE);
    const gained    = extracted * CONVERSION_EFFICIENCY;
    animal.energia += gained;

    // Energia "perdida" na conversão (25%) vai para a terra
    const waste = extracted - gained;
    EnergySubmodel.animalToLand(animal.y, animal.x, waste);

    return true;
  }

  /**
   * Move o animal para uma célula vizinha.
   * Preferência: células com planta → células vazias → qualquer.
   * Pequena aleatoriedade para explorar.
   */
  function _move(animal, rows, cols) {
    const neighbors = EnergySubmodel.getNeighbors(animal.y, animal.x, rows, cols);
    if (neighbors.length === 0) return;

    // Filtra células sem outros animais, com planta
    const withPlant = neighbors.filter(([r, c]) =>
      grid[r][c].plant && grid[r][c].plant.energy > 2 && !grid[r][c].animal
    );
    const empty = neighbors.filter(([r, c]) => !grid[r][c].animal);

    let target;
    const roll = rng();
    if (withPlant.length > 0 && roll < 0.75) {
      // Vai para célula com planta (comportamento guloso com ruído)
      target = withPlant[Math.floor(rng() * withPlant.length)];
    } else if (empty.length > 0) {
      target = empty[Math.floor(rng() * empty.length)];
    } else {
      target = neighbors[Math.floor(rng() * neighbors.length)];
    }

    // Limpa referência na célula atual
    if (grid[animal.y][animal.x].animal === animal) {
      grid[animal.y][animal.x].animal = null;
    }

    animal.y = target[0];
    animal.x = target[1];

    // Seta referência na nova célula (sobrescreve se ocupada por outro)
    grid[animal.y][animal.x].animal = animal;
  }

  /**
   * Calcula custo metabólico por turno.
   * Velhos têm metabolismo reduzido; jovens têm custo base.
   */
  function _metabolicCost(animal, metabMod) {
    let factor = 1.0;
    if (animal.classeEtaria === 'velho')  factor = 0.7;
    if (animal.classeEtaria === 'jovem')  factor = 0.6;
    return metabolismRate * factor * metabMod;
  }

  return {
    init,
    setMetabolismRate,
    executeTurn,
    CONVERSION_EFFICIENCY,
    BITE_SIZE,
  };
})();
