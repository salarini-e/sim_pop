/**
 * Submodelo de Reprodução
 * ───────────────────────
 * Reprodução assexuada por fissão: quando um animal tem energia suficiente
 * e atinge a idade mínima, pode gerar um filhote transferindo metade de sua energia.
 *
 * Conservação de energia: pai perde exatamente o que o filho ganha.
 * Nenhuma energia é criada.
 */
const ReproductionSubmodel = (() => {

  /* ── Probabilidade base de reprodução (por turno, se elegível) ─ */
  const BASE_REPRO_PROB = 0.08;

  /* ── Fração de energia transferida ao filhote ──────────────────  */
  const ENERGY_TRANSFER_FRACTION = 0.50;

  let grid           = null;
  let rng            = null;
  let reproThreshold = 150; // energia mínima do animal para reproduzir (configurável)
  let baseLifespan   = 120; // tempo de vida base (configurável)
  let idCounter      = 0;

  function init(gridRef, rngRef) {
    grid = gridRef;
    rng  = rngRef;
    idCounter = 0;
  }

  function setThreshold(val)   { reproThreshold = val; }
  function setLifespan(val)    { baseLifespan = val; }
  function resetIdCounter()    { idCounter = 0; }
  function nextId()            { return ++idCounter; }

  /**
   * Executa o turno de reprodução.
   * Retorna lista de novos animais criados (mas NÃO adiciona ao array principal —
   * isso é responsabilidade do MetamodelManager para poder registrar eventos).
   *
   * @param {Array}  animals
   * @param {Object} stochasticMods
   * @returns {Array} newAnimals
   */
  function executeTurn(animals, stochasticMods) {
    const reproMod = stochasticMods ? (stochasticMods.reproMod ?? 1.0) : 1.0;
    const rows = grid.length;
    const cols = grid[0].length;
    const newAnimals = [];

    for (const animal of animals) {
      if (!animal.alive) continue;

      // Marca/limpa flag visual de pronto-para-reproduzir
      const eligible = animal.energia >= reproThreshold
                    && DemographySubmodel.canReproduceByAge(animal);
      animal.readyToReproduce = eligible;

      if (!eligible) continue;

      const prob = BASE_REPRO_PROB * reproMod;
      if (rng() > prob) continue;

      // Busca célula vazia vizinha para o filhote
      const neighbors = EnergySubmodel.getNeighbors(animal.y, animal.x, rows, cols);
      const empty = neighbors.filter(([r, c]) => !grid[r][c].animal);
      if (empty.length === 0) continue;

      const [nr, nc] = empty[Math.floor(rng() * empty.length)];

      // Transferência de energia: conservação garantida
      const childEnergy = animal.energia * ENERGY_TRANSFER_FRACTION;
      animal.energia   -= childEnergy;
      animal.readyToReproduce = false; // acabou de reproduzir, energia caiu

      // Cria filhote
      const child = DemographySubmodel.createAnimal(nc, nr, childEnergy, baseLifespan, nextId());
      grid[nr][nc].animal = child;
      newAnimals.push(child);
    }

    return newAnimals;
  }

  return {
    init,
    setThreshold,
    setLifespan,
    resetIdCounter,
    executeTurn,
    BASE_REPRO_PROB,
    ENERGY_TRANSFER_FRACTION,
  };
})();
