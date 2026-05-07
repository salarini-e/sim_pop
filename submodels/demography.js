/**
 * Submodelo Demográfico (Estrutura Etária)
 * ─────────────────────────────────────────
 * Gerencia a estrutura etária dos animais e calcula taxas
 * de mortalidade dependentes da idade.
 *
 * Classes etárias:
 *   'jovem'    → 0  a  30% do tempo de vida máximo
 *   'adulto'   → 30 a  75% do tempo de vida máximo
 *   'velho'    → 75 a 100% do tempo de vida máximo
 */
const DemographySubmodel = (() => {

  /* ── Limites de classe etária (frações do tempo de vida máximo) */
  const AGE_YOUNG_MAX  = 0.30;
  const AGE_ADULT_MAX  = 0.75;
  // acima de 75% → 'velho'

  /* ── Taxas de mortalidade base por classe etária (por turno) ── */
  const BASE_MORTALITY = {
    jovem:  0.002,
    adulto: 0.001,
    velho:  0.018,
  };

  /* ── Parâmetros de reprodução por classe etária ─────────────── */
  // Apenas adultos e velhos jovens (< 85% vida) reproduzem
  const REPRO_MIN_AGE_FRACTION = 0.30; // mínimo para reproduzir

  let rng = null;

  function init(rngRef) {
    rng = rngRef;
  }

  /**
   * Cria um novo animal com atributos demográficos iniciais.
   * @param {number} x - coluna na grade
   * @param {number} y - linha na grade
   * @param {number} energy - energia inicial
   * @param {number} baseLifespan - tempo de vida base (configurável)
   * @param {number} idCounter - ID único
   * @returns {Object} animal
   */
  function createAnimal(x, y, energy, baseLifespan, idCounter) {
    // Variabilidade genética: lifespan ± 20%
    const variation = 0.8 + rng() * 0.4;
    const maxLifespan = Math.round(baseLifespan * variation);
    return {
      id:          idCounter,
      x:           x,
      y:           y,
      age:         0,
      classeEtaria:'jovem',
      energia:     energy,
      maxLifespan: maxLifespan,
      alive:       true,
    };
  }

  /**
   * Atualiza a classe etária de um animal baseado na sua idade atual.
   * @param {Object} animal
   */
  function updateAgeClass(animal) {
    const fraction = animal.age / animal.maxLifespan;
    if (fraction < AGE_YOUNG_MAX) {
      animal.classeEtaria = 'jovem';
    } else if (fraction < AGE_ADULT_MAX) {
      animal.classeEtaria = 'adulto';
    } else {
      animal.classeEtaria = 'velho';
    }
  }

  /**
   * Incrementa a idade de todos os animais e atualiza suas classes etárias.
   * @param {Array} animals
   */
  function ageTurn(animals) {
    for (const a of animals) {
      if (!a.alive) continue;
      a.age++;
      updateAgeClass(a);
    }
  }

  /**
   * Retorna a taxa de mortalidade por turno para um animal,
   * levando em conta sua classe etária e modificadores externos.
   * @param {Object} animal
   * @param {number} mortalityMod - multiplicador de eventos estocásticos
   * @returns {number} probabilidade de morte neste turno
   */
  function getMortalityRate(animal, mortalityMod = 1.0) {
    const base = BASE_MORTALITY[animal.classeEtaria] ?? BASE_MORTALITY.adulto;
    return base * mortalityMod;
  }

  /**
   * Verifica se um animal pode reproduzir (apenas por critério de idade).
   * @param {Object} animal
   * @returns {boolean}
   */
  function canReproduceByAge(animal) {
    return (animal.age / animal.maxLifespan) >= REPRO_MIN_AGE_FRACTION;
  }

  /**
   * Calcula a distribuição etária da população.
   * @param {Array} animals
   * @returns {Object} { jovem, adulto, velho, total }
   */
  function getAgeDistribution(animals) {
    const dist = { jovem: 0, adulto: 0, velho: 0, total: 0 };
    for (const a of animals) {
      if (!a.alive) continue;
      dist[a.classeEtaria]++;
      dist.total++;
    }
    return dist;
  }

  /**
   * Calcula a idade média da população.
   * @param {Array} animals
   * @returns {number}
   */
  function averageAge(animals) {
    const alive = animals.filter(a => a.alive);
    if (alive.length === 0) return 0;
    return alive.reduce((s, a) => s + a.age, 0) / alive.length;
  }

  return {
    init,
    createAnimal,
    updateAgeClass,
    ageTurn,
    getMortalityRate,
    canReproduceByAge,
    getAgeDistribution,
    averageAge,
    REPRO_MIN_AGE_FRACTION,
  };
})();
