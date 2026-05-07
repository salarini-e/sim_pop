/**
 * Módulo de Coleta de Métricas
 * ─────────────────────────────
 * Registra métricas por turno e agrega resultados de múltiplas iterações.
 *
 * Métricas por turno:
 *   energiaTotal, populacao, plantas, idadeMedia, energiaMedia, eventos
 *
 * Métricas por iteração:
 *   populacaoFinal, houve extinção, turno de extinção, turno de colapso
 *
 * Após N iterações:
 *   mediaPopulacaoFinal, varianciaPopulacao, probExtincao,
 *   tempoMedioExtincao, tempoMedioColapso
 */
const MetricsModule = (() => {

  /* ── Estado por iteração atual ───────────────────────────────── */
  let turnHistory    = [];  // [{turn, energiaTotal, populacao, plantas, idadeMedia, energiaMedia, eventos}]
  let extinctionTurn = null;
  let collapseTurn   = null;

  /* ── Resultados agregados de múltiplas iterações ─────────────── */
  let iterationResults = [];

  /* ── Constante: limiar de "colapso" (pop < X% do máximo) ─────── */
  const COLLAPSE_FRACTION = 0.10;
  let   peakPopulation    = 0;

  /* ── Inicializa / reseta para nova iteração ──────────────────── */
  function resetIteration() {
    turnHistory    = [];
    extinctionTurn = null;
    collapseTurn   = null;
    peakPopulation = 0;
  }

  /* ── Registra métricas de um turno ──────────────────────────── */
  function recordTurn(turn, animals, grid, events, nacimentos = 0, mortes = 0) {
    const alive   = animals.filter(a => a.alive);
    const pop     = alive.length;
    const plantas = _countPlants(grid);
    const energia = EnergySubmodel.totalEnergy(alive);
    const idadeMedia  = DemographySubmodel.averageAge(alive);
    const energiaMedia = pop > 0 ? alive.reduce((s, a) => s + a.energia, 0) / pop : 0;

    if (pop > peakPopulation) peakPopulation = pop;

    // Detectar extinção
    if (pop === 0 && extinctionTurn === null) {
      extinctionTurn = turn;
    }

    // Detectar colapso (população cai abaixo de 10% do pico)
    if (peakPopulation > 0 && pop < peakPopulation * COLLAPSE_FRACTION && collapseTurn === null) {
      collapseTurn = turn;
    }

    turnHistory.push({
      turn,
      energiaTotal: energia,
      populacao:    pop,
      plantas,
      idadeMedia:   +idadeMedia.toFixed(1),
      energiaMedia: +energiaMedia.toFixed(1),
      eventos:      events.map(e => e.label),
      nacimentos,
      mortes,
    });
  }

  /* ── Finaliza a iteração corrente e armazena resultado ───────── */
  function finalizeIteration(iterIndex) {
    const last    = turnHistory[turnHistory.length - 1];
    const popFinal = last ? last.populacao : 0;

    iterationResults.push({
      iteracao:        iterIndex + 1,
      populacaoFinal:  popFinal,
      extincao:        extinctionTurn !== null,
      turnoExtincao:   extinctionTurn,
      turnoColapso:    collapseTurn,
      picoPopulacao:   peakPopulation,
      historico:       [...turnHistory],
    });
  }

  /* ── Limpa todos os resultados acumulados ────────────────────── */
  function resetAll() {
    turnHistory      = [];
    extinctionTurn   = null;
    collapseTurn     = null;
    peakPopulation   = 0;
    iterationResults = [];
  }

  /* ── Calcula estatísticas agregadas após N iterações ─────────── */
  function computeAggregateStats() {
    if (iterationResults.length === 0) return null;
    const n = iterationResults.length;

    const pops   = iterationResults.map(r => r.populacaoFinal);
    const mean   = pops.reduce((a, b) => a + b, 0) / n;
    const variance = pops.reduce((s, p) => s + (p - mean) ** 2, 0) / n;

    const extincoes = iterationResults.filter(r => r.extincao);
    const probExtincao = extincoes.length / n;

    const temposExtincao = extincoes
      .filter(r => r.turnoExtincao !== null)
      .map(r => r.turnoExtincao);
    const tempoMedioExtincao = temposExtincao.length > 0
      ? temposExtincao.reduce((a, b) => a + b, 0) / temposExtincao.length
      : null;

    const colapsos = iterationResults.filter(r => r.turnoColapso !== null);
    const tempoMedioColapso = colapsos.length > 0
      ? colapsos.reduce((s, r) => s + r.turnoColapso, 0) / colapsos.length
      : null;

    return {
      n,
      mediaPopulacaoFinal: +mean.toFixed(2),
      varianciaPopulacao:  +variance.toFixed(2),
      desvioPadrao:        +Math.sqrt(variance).toFixed(2),
      probExtincao:        +(probExtincao * 100).toFixed(1) + '%',
      numExtincoes:        extincoes.length,
      tempoMedioExtincao:  tempoMedioExtincao !== null ? +tempoMedioExtincao.toFixed(1) : 'N/A',
      tempoMedioColapso:   tempoMedioColapso  !== null ? +tempoMedioColapso.toFixed(1)  : 'N/A',
      iteracoes:           iterationResults,
    };
  }

  /* ── Exporta tudo em JSON ────────────────────────────────────── */
  function exportJSON() {
    return JSON.stringify({
      metadados: {
        gerado:    new Date().toISOString(),
        descricao: 'Simulação de Ecossistema — Metamodelo',
      },
      estatisticas: computeAggregateStats(),
    }, null, 2);
  }

  /* ── Getters ─────────────────────────────────────────────────── */
  function getTurnHistory()      { return turnHistory; }
  function getLastN(n)           { return turnHistory.slice(-n); }
  function getIterationResults() { return iterationResults; }

  /* ── Helper ──────────────────────────────────────────────────── */
  function _countPlants(grid) {
    let count = 0;
    for (const row of grid) {
      for (const cell of row) {
        if (cell.plant && cell.plant.energy > 0) count++;
      }
    }
    return count;
  }

  return {
    resetIteration,
    recordTurn,
    finalizeIteration,
    resetAll,
    computeAggregateStats,
    exportJSON,
    getTurnHistory,
    getLastN,
    getIterationResults,
  };
})();
