/**
 * Submodelo de Mortalidade
 * ─────────────────────────
 * Implementa quatro causas de morte:
 *   1. Por idade (excedeu maxLifespan)
 *   2. Por falta de energia (energia ≤ 0)
 *   3. Mortalidade probabilística (dependente da classe etária)
 *   4. Mortalidade associada a eventos ambientais (stochastic mod)
 *
 * Quando um animal morre, sua energia retorna integralmente à terra —
 * garantindo conservação total de energia.
 */
const MortalitySubmodel = (() => {

  /* ── Limiar energético de morte por inanição ─────────────────── */
  const STARVATION_THRESHOLD = 0;

  let rng = null;

  function init(rngRef) {
    rng = rngRef;
  }

  /**
   * Executa o turno de mortalidade.
   * Remove animais mortos do array e devolve energia à terra.
   *
   * @param {Array}  animals         - array mutable de todos os animais
   * @param {Object} stochasticMods  - { mortalityMod }
   * @returns {{ dead: Array, survivors: Array }} listas para log
   */
  function executeTurn(animals, stochasticMods) {
    const mortalityMod = stochasticMods ? (stochasticMods.mortalityMod ?? 1.0) : 1.0;
    const dead      = [];
    const survivors = [];

    for (const animal of animals) {
      if (!animal.alive) {
        dead.push(animal);
        continue;
      }

      const cause = _checkDeath(animal, mortalityMod);
      if (cause) {
        animal.alive = false;
        animal.deathCause = cause;
        dead.push(animal);
        // Devolve energia à terra
        EnergySubmodel.animalToLand(animal.y, animal.x, Math.max(0, animal.energia));
        animal.energia = 0;
        // Remove referência da célula
        const cell = _getCell(animal.y, animal.x);
        if (cell && cell.animal === animal) cell.animal = null;
      } else {
        survivors.push(animal);
      }
    }

    return { dead, survivors };
  }

  /**
   * Verifica se o animal morre neste turno.
   * @returns {string|null} causa da morte ou null se sobreviveu
   */
  function _checkDeath(animal, mortalityMod) {
    // 1. Morte por idade
    if (animal.age >= animal.maxLifespan) return 'idade';

    // 2. Morte por inanição
    if (animal.energia <= STARVATION_THRESHOLD) return 'inanição';

    // 3. Mortalidade probabilística (idade + eventos)
    const rate = DemographySubmodel.getMortalityRate(animal, mortalityMod);
    if (rng() < rate) return 'probabilística';

    return null;
  }

  /**
   * Acessa a grade global via variável capturada pelo metamodelo.
   * Resolvemos via fechamento injetado.
   */
  let _gridRef = null;
  function setGrid(gridRef) { _gridRef = gridRef; }

  function _getCell(r, c) {
    if (!_gridRef || r < 0 || c < 0) return null;
    const row = _gridRef[r];
    if (!row) return null;
    return row[c] ?? null;
  }

  return {
    init,
    setGrid,
    executeTurn,
    STARVATION_THRESHOLD,
  };
})();
