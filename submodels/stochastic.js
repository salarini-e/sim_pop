/**
 * Submodelo de Eventos Estocásticos
 * ────────────────────────────────────
 * Simula eventos raros com baixa probabilidade por turno,
 * inspirado em modelagem de risco (Poisson de eventos raros).
 *
 * Eventos disponíveis:
 *   - drought    : seca — reduz fertilidade e crescimento vegetal
 *   - plague     : praga — aumenta mortalidade animal temporariamente
 *   - frost      : geada — reduz crescimento vegetal e dá custo metabólico extra
 *   - bloom      : florescimento — aumenta fertilidade e reprodução
 *
 * Cada evento tem: probabilidade por turno, duração em turnos, modificadores.
 */
const StochasticSubmodel = (() => {

  /* ── Catálogo de eventos ─────────────────────────────────────── */
  const EVENT_CATALOG = {
    drought: {
      label:       'Seca',
      probPerTurn: 0.008,
      duration:    { min: 10, max: 30 },
      mods: {
        fertilityMod:  0.2,
        growthMod:     0.3,
        mortalityMod:  1.5,
        metabolismMod: 1.3,
        reproMod:      0.5,
      },
    },
    plague: {
      label:       'Praga',
      probPerTurn: 0.006,
      duration:    { min: 5, max: 20 },
      mods: {
        fertilityMod:  1.0,
        growthMod:     1.0,
        mortalityMod:  3.0,
        metabolismMod: 1.5,
        reproMod:      0.7,
      },
    },
    frost: {
      label:       'Geada',
      probPerTurn: 0.007,
      duration:    { min: 8, max: 25 },
      mods: {
        fertilityMod:  0.4,
        growthMod:     0.2,
        mortalityMod:  1.8,
        metabolismMod: 1.6,
        reproMod:      0.4,
      },
    },
    bloom: {
      label:       'Florescimento',
      probPerTurn: 0.010,
      duration:    { min: 5, max: 15 },
      mods: {
        fertilityMod:  2.5,
        growthMod:     2.0,
        mortalityMod:  0.7,
        metabolismMod: 0.9,
        reproMod:      1.5,
      },
    },
  };

  /* ── Estado atual ────────────────────────────────────────────── */
  let activeEvents = [];   // [{type, label, turnsLeft, mods}]
  let eventLog     = [];   // [{turn, type, label, action}]
  let rng          = null;

  function init(rngRef) {
    rng = rngRef;
    activeEvents = [];
    eventLog     = [];
  }

  function reset() {
    activeEvents = [];
    eventLog     = [];
  }

  /**
   * Executa um turno estocástico:
   * 1. Tenta disparar novos eventos.
   * 2. Decrementa duração dos eventos ativos.
   * 3. Calcula modificadores compostos.
   *
   * @param {number} currentTurn
   * @returns {Object} mods compostos para os outros submodelos
   */
  function executeTurn(currentTurn) {
    // Tentar disparar novos eventos
    for (const [type, def] of Object.entries(EVENT_CATALOG)) {
      // Não dispara se já há evento do mesmo tipo ativo
      if (activeEvents.find(e => e.type === type)) continue;
      if (rng() < def.probPerTurn) {
        const dur = def.duration.min + Math.floor(rng() * (def.duration.max - def.duration.min + 1));
        activeEvents.push({ type, label: def.label, turnsLeft: dur, mods: { ...def.mods } });
        eventLog.push({ turn: currentTurn, type, label: def.label, action: 'inicio', duration: dur });
      }
    }

    // Decrementar duração e remover expirados
    const stillActive = [];
    for (const ev of activeEvents) {
      ev.turnsLeft--;
      if (ev.turnsLeft <= 0) {
        eventLog.push({ turn: currentTurn, type: ev.type, label: ev.label, action: 'fim' });
      } else {
        stillActive.push(ev);
      }
    }
    activeEvents = stillActive;

    // Compor modificadores (multiplicativos)
    return _composeMods();
  }

  /**
   * Combina os modificadores de todos os eventos ativos multiplica­tivamente.
   */
  function _composeMods() {
    const composed = {
      fertilityMod:  1.0,
      growthMod:     1.0,
      mortalityMod:  1.0,
      metabolismMod: 1.0,
      reproMod:      1.0,
    };
    for (const ev of activeEvents) {
      for (const key of Object.keys(composed)) {
        composed[key] *= (ev.mods[key] ?? 1.0);
      }
    }
    return composed;
  }

  /**
   * Retorna lista dos eventos atualmente ativos (para HUD/toast).
   */
  function getActiveEvents() {
    return activeEvents.map(e => ({ type: e.type, label: e.label, turnsLeft: e.turnsLeft }));
  }

  function getEventLog() { return eventLog; }

  return {
    init,
    reset,
    executeTurn,
    getActiveEvents,
    getEventLog,
    EVENT_CATALOG,
  };
})();
