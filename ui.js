/**
 * UI Manager
 * ───────────
 * Gerencia toda a interface gráfica:
 *   - Renderização do canvas principal (grade, plantas, animais, terra)
 *   - Mini-gráfico temporal (canvas secundário)
 *   - Painel lateral de controles
 *   - HUD informativo
 *   - Modais (Sobre, Resultados)
 *   - Toasts de eventos estocásticos
 *   - Exportação JSON
 */
const UIManager = (() => {

  /* ── Constante de tamanho de célula ─────────────────────── */
  const CELL_SIZE = 10;

  /* ── Referências DOM ─────────────────────────────────────── */
  const canvas     = document.getElementById('world');
  const ctx        = canvas.getContext('2d');
  const chartEl    = document.getElementById('chart');
  const chartCtx   = chartEl.getContext('2d');
  const chartVitalsEl  = document.getElementById('chart-vitals');
  const chartVitalsCtx = chartVitalsEl ? chartVitalsEl.getContext('2d') : null;

  /* ── Estado de visualização ──────────────────────────────── */
  let showLand        = false;   // modo alternativo: exibir energia da terra
  let showChart        = true;
  let chartFullscreen  = false;   // gráfico temporal em tela cheia
  let vitalsFullscreen = false;   // gráfico vitais em tela cheia
  let panelOpen        = true;
  let maxAnimals       = 1;       // pico observado para normalizar gauge

  /* ── Toast de evento ─────────────────────────────────────── */
  let toastTimer = null;
  const toast    = _el('event-toast') || _makeToast();

  /* ═══════════════════════════════════════════════════════════
     INICIALIZAÇÃO
  ═══════════════════════════════════════════════════════════ */
  function init() {
    _resizeCanvas();
    _bindControls();
    _bindPanel();
    _bindModals();

    window.addEventListener('resize', () => {
      _resizeCanvas();
      MetamodelManager.setup(canvas.width, canvas.height, CELL_SIZE);
      MetamodelManager.restart();
    });

    // Configura o metamodelo com as dimensões iniciais
    MetamodelManager.setup(canvas.width, canvas.height, CELL_SIZE);

    // Registra callbacks
    MetamodelManager.onTurn(_onTurn);
    MetamodelManager.onIteration(_onIteration);
    MetamodelManager.onFinish(_onFinish);
    MetamodelManager.onEvent(_onEvent);

    // Inicia a simulação
    MetamodelManager.restart();
  }

  /* ─── Resize ──────────────────────────────────────────────── */
  function _resizeCanvas() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  /* ═══════════════════════════════════════════════════════════
     CALLBACKS DO METAMODELO
  ═══════════════════════════════════════════════════════════ */

  function _onTurn(turn, animals, grid, events) {
    _renderWorld(grid, animals);
    _updateHUD(turn, animals, grid, events);
    if (showChart) _renderChart();
    const fpVitals = _el('fp-chart-vitals');
    if (fpVitals && (!fpVitals.classList.contains('hidden') || vitalsFullscreen)) _renderVitalsChart();
  }

  function _onIteration(i, total) {
    _setText('hud-mode', `[ Iter: ${i}/${total} ]`);
  }

  function _onFinish(stats) {
    maxAnimals = 1;
    const pre = _el('results-text');
    if (!stats) return;
    const display = { ...stats };
    delete display.iteracoes; // muito verboso para exibir completo
    let text  = JSON.stringify(display, null, 2);
    text     += `\n\n— Detalhes por iteração —\n`;
    for (const it of stats.iteracoes) {
      const ext = it.extincao ? `↯ turno ${it.turnoExtincao}` : '—';
      text += `  #${it.iteracao}: pop.final=${it.populacaoFinal}  pico=${it.picoPopulacao}  extinção=${ext}\n`;
    }
    pre.textContent = text;
    _el('modal-results').classList.remove('hidden');
    _setText('hud-mode', '[ Modo: Vida ]');
    MetamodelManager.restart();
  }

  function _onEvent(events) {
    if (!events || events.length === 0) return;
    const labels = events.map(e => `${e.label} (${e.turnsLeft} turnos)`).join(' · ');
    _showToast('⚠ ' + labels);
  }

  /* ═══════════════════════════════════════════════════════════
     RENDERIZAÇÃO DO MUNDO
  ═══════════════════════════════════════════════════════════ */

  function _renderWorld(grid, animals) {
    if (!grid) return;
    const W = canvas.width;
    const H = canvas.height;
    const S = CELL_SIZE;
    const rows = grid.length;
    const cols = grid[0].length;

    // Fundo preto
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    // Células
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = grid[r][c];
        const px   = c * S;
        const py   = r * S;

        if (showLand && !cell.plant) {
          // Modo terra: gradiente amarelo → marrom conforme energia
          const frac = cell.landEnergy / EnergySubmodel.MAX_LAND_ENERGY;
          const v    = Math.floor(frac * 120);
          ctx.fillStyle = `rgb(${v},${Math.floor(v*0.7)},0)`;
          ctx.fillRect(px, py, S, S);
        } else if (cell.plant) {
          // Planta: verde escuro → verde brilhante conforme energia
          const frac = cell.plant.energy / EnergySubmodel.MAX_PLANT_ENERGY;
          const g    = 60 + Math.floor(frac * 140);
          ctx.fillStyle = `rgb(0,${g},0)`;
          ctx.fillRect(px, py, S, S);
        }
        // células sem planta (não-terra) → fundo preto, sem fill extra
      }
    }

    // Grade (linhas finas)
    ctx.strokeStyle = 'rgba(0,60,0,0.25)';
    ctx.lineWidth   = 0.5;
    ctx.beginPath();
    for (let c = 0; c <= cols; c++) { ctx.moveTo(c*S, 0); ctx.lineTo(c*S, rows*S); }
    for (let r = 0; r <= rows; r++) { ctx.moveTo(0, r*S); ctx.lineTo(cols*S, r*S); }
    ctx.stroke();

    // ── Animais ────────────────────────────────────────────────
    // Energia → mostarda (marrom escuro → amarelo vivo)
    // Idade   → branqueamento progressivo (jovem=cor pura → velho=branco)
    // Vermelho → pronto para reproduzir
    const agePad = { jovem: 3.5, adulto: 2, velho: 0.5 };
    const maxE   = MetamodelManager.getConfig().lifespan
                 * MetamodelManager.getConfig().metabolismRate * 12;

    for (const animal of animals) {
      if (!animal.alive) continue;
      const px  = animal.x * S;
      const py  = animal.y * S;

      // frac: nível de energia 0→1
      const frac    = Math.max(0, Math.min(1, animal.energia / maxE));
      // ageFrac: quão velho é o animal 0→1
      const ageFrac = Math.max(0, Math.min(1, animal.age / animal.maxLifespan));

      // Tamanho pelo tipo etário
      const pad = agePad[animal.classeEtaria] ?? 1.5;
      const sz  = S - pad * 2;

      let cr, cg, cb;
      let or_, og, ob, oa;

      if (animal.readyToReproduce) {
        // ── VERMELHO VIVO: pronto para reproduzir ─────────────
        cr = Math.floor(200 + frac * 55);
        cg = Math.floor(frac * 50);
        cb = Math.floor(frac * 30);
        // Velhos que reproduzem ficam rosas (vermelho + branqueamento)
        cr = Math.floor(cr + (255 - cr) * ageFrac);
        cg = Math.floor(cg + (255 - cg) * ageFrac * 0.6);
        cb = Math.floor(cb + (255 - cb) * ageFrac * 0.6);
        or_ = 255; og = 80; ob = 0; oa = 0.90;
      } else {
        // ── MOSTARDA: marrom escuro → amarelo-mostarda vivo ───
        cr = Math.floor(55  + frac * 190);  // 55  → 245
        cg = Math.floor(30  + frac * 165);  // 30  → 195
        cb = Math.floor(frac * 20);          // 0   → 20
        // Branqueamento por idade: interpola linearmente para branco
        cr = Math.floor(cr + (255 - cr) * ageFrac);
        cg = Math.floor(cg + (255 - cg) * ageFrac);
        cb = Math.floor(cb + (255 - cb) * ageFrac);
        or_ = 255; og = 210; ob = 20; oa = 0.60;
      }

      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.fillRect(px + pad, py + pad, sz, sz);

      ctx.strokeStyle = `rgba(${or_},${og},${ob},${oa})`;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(px + pad, py + pad, sz, sz);
    }
  }

  /* ═══════════════════════════════════════════════════════════
     HUD
  ═══════════════════════════════════════════════════════════ */

  function _updateHUD(turn, animals, grid, events) {
    const alive  = animals.filter(a => a.alive);
    const plants = _countPlants(grid);
    const totalCells = grid ? grid.length * grid[0].length : 1;
    const coverage   = Math.round(plants / totalCells * 100);
    const rawE   = EnergySubmodel.totalEnergy(alive);
    const energy = isNaN(rawE) ? '—' :
      rawE >= 1e6 ? (rawE / 1e6).toFixed(2) + 'M' :
      rawE >= 1e3 ? Math.round(rawE / 1e3) + 'k' :
      String(Math.round(rawE));
    const avgE = alive.length > 0
      ? Math.round(alive.reduce((s, a) => s + (a.energia || 0), 0) / alive.length)
      : 0;
    _setText('hud-turn',    `Turno: ${turn}`);
    _setText('hud-plants',  `Plantas: ${plants.toLocaleString()} (${coverage}%)`);
    _setText('hud-animals', `Animais: ${alive.length}`);
    _setText('hud-energy',  `Energia total: ${energy}`);
    _setText('hud-avg',     `Ē animal: ${avgE}`);
    // Evento ativo no HUD
    const hudEvent = _el('hud-event');
    if (hudEvent) {
      if (events && events.length > 0) {
        hudEvent.textContent = '⚠ ' + events.map(e => `${e.label} (${e.turnsLeft}t)`).join(' · ');
        hudEvent.style.display = '';
      } else {
        hudEvent.style.display = 'none';
      }
    }
    if (!MetamodelManager.isMultiRunning()) {
      _setText('hud-mode', showLand ? '[ Modo: Terra ]' : '[ Modo: Vida ]');
    }
    _updateGauges(alive, plants, totalCells);
  }

  function _countPlants(grid) {
    if (!grid) return 0;
    let count = 0;
    for (const row of grid) for (const cell of row) if (cell.plant) count++;
    return count;
  }

  /* ═══════════════════════════════════════════════════════════
     GAUGES DE INDICADORES
  ═══════════════════════════════════════════════════════════ */

  function _updateGauges(alive, plants, totalCells) {
    maxAnimals = Math.max(maxAnimals, alive.length);
    const coveragePct = Math.round(plants / totalCells * 100);
    const animalPct   = maxAnimals > 0 ? Math.round(alive.length / maxAnimals * 100) : 0;
    const avgE = alive.length > 0
      ? alive.reduce((s, a) => s + (a.energia || 0), 0) / alive.length
      : 0;
    const maxE = MetamodelManager.getConfig().lifespan
                * MetamodelManager.getConfig().metabolismRate * 12;
    const energyPct = Math.min(100, Math.round(avgE / maxE * 100));
    _setGauge('gauge-plants',  'lbl-gauge-plants',  coveragePct, coveragePct + '%');
    _setGauge('gauge-animals', 'lbl-gauge-animals', animalPct,   alive.length);
    _setGauge('gauge-energy',  'lbl-gauge-energy',  energyPct,   Math.round(avgE));
  }

  function _setGauge(fillId, labelId, pct, label) {
    const fill = _el(fillId);
    const lbl  = _el(labelId);
    if (fill) fill.style.width = pct + '%';
    if (lbl)  lbl.textContent  = label;
  }

  /* ═══════════════════════════════════════════════════════════
     MINI GRÁFICO TEMPORAL
  ═══════════════════════════════════════════════════════════ */

  function _renderChart() {
    const W  = chartEl.width;
    const H  = chartEl.height;
    const fs = chartFullscreen;

    // Padding generoso para as escalas
    const PAD = fs
      ? { top: 22, bottom: 36, left: 54, right: 52 }
      : { top: 14, bottom: 22, left: 40, right: 38 };

    const TICKS_Y = fs ? 5 : 4;   // divisões no eixo Y
    const TICKS_X = fs ? 8 : 4;   // divisões no eixo X
    const FONT    = fs ? '11px Courier New' : '8px Courier New';
    const LW_AXIS = fs ? 1   : 0.5;
    const LW_DATA = fs ? 2.5 : 1.5;

    const history = MetricsModule.getLastN(fs ? 800 : 200);
    if (history.length < 2) return;

    chartCtx.clearRect(0, 0, W, H);

    const maxPop    = Math.max(1, ...history.map(h => h.populacao));
    const maxPlant  = Math.max(1, ...history.map(h => h.plantas));
    const maxEnergy = Math.max(1, ...history.map(h => h.energiaTotal));

    const iW  = W - PAD.left - PAD.right;
    const iH  = H - PAD.top  - PAD.bottom;
    const xOf = (i) => PAD.left + (i / (history.length - 1)) * iW;
    const yOf = (norm) => PAD.top + iH * (1 - norm);

    // ── Gridlines horizontais ──────────────────────────────────
    chartCtx.strokeStyle = 'rgba(0,80,0,0.20)';
    chartCtx.lineWidth   = 0.5;
    chartCtx.setLineDash([3, 5]);
    for (let t = 0; t <= TICKS_Y; t++) {
      const y = PAD.top + (t / TICKS_Y) * iH;
      chartCtx.beginPath();
      chartCtx.moveTo(PAD.left, y);
      chartCtx.lineTo(PAD.left + iW, y);
      chartCtx.stroke();
    }
    // Gridlines verticais
    for (let t = 0; t <= TICKS_X; t++) {
      const x = PAD.left + (t / TICKS_X) * iW;
      chartCtx.beginPath();
      chartCtx.moveTo(x, PAD.top);
      chartCtx.lineTo(x, PAD.top + iH);
      chartCtx.stroke();
    }
    chartCtx.setLineDash([]);

    // ── Eixos (linhas sólidas) ─────────────────────────────────
    chartCtx.strokeStyle = 'rgba(80,120,80,0.60)';
    chartCtx.lineWidth   = LW_AXIS;
    // Y esquerdo
    chartCtx.beginPath();
    chartCtx.moveTo(PAD.left, PAD.top);
    chartCtx.lineTo(PAD.left, PAD.top + iH);
    chartCtx.stroke();
    // X inferior
    chartCtx.beginPath();
    chartCtx.moveTo(PAD.left, PAD.top + iH);
    chartCtx.lineTo(PAD.left + iW, PAD.top + iH);
    chartCtx.stroke();
    // Y direito
    chartCtx.beginPath();
    chartCtx.moveTo(PAD.left + iW, PAD.top);
    chartCtx.lineTo(PAD.left + iW, PAD.top + iH);
    chartCtx.stroke();

    // ── Escala Y esquerda — Plantas (verde) ───────────────────
    chartCtx.font      = FONT;
    chartCtx.fillStyle = '#3aaa3a';
    chartCtx.textAlign = 'right';
    for (let t = 0; t <= TICKS_Y; t++) {
      const frac = t / TICKS_Y;
      const val  = Math.round(maxPlant * frac);
      const y    = yOf(frac);
      // tick mark
      chartCtx.strokeStyle = '#3aaa3a';
      chartCtx.lineWidth   = LW_AXIS;
      chartCtx.beginPath();
      chartCtx.moveTo(PAD.left - (fs ? 5 : 3), y);
      chartCtx.lineTo(PAD.left, y);
      chartCtx.stroke();
      // label
      chartCtx.fillText(val, PAD.left - (fs ? 7 : 4), y + 3);
    }
    // rótulo do eixo esquerdo
    chartCtx.save();
    chartCtx.translate(fs ? 10 : 7, PAD.top + iH / 2);
    chartCtx.rotate(-Math.PI / 2);
    chartCtx.textAlign = 'center';
    chartCtx.fillStyle = '#3aaa3a';
    chartCtx.font      = fs ? '10px Courier New' : '7px Courier New';
    chartCtx.fillText('Plantas', 0, 0);
    chartCtx.restore();

    // ── Escala Y direita — Animais (cinza) ────────────────────
    chartCtx.fillStyle = '#cccccc';
    chartCtx.textAlign = 'left';
    for (let t = 0; t <= TICKS_Y; t++) {
      const frac = t / TICKS_Y;
      const val  = Math.round(maxPop * frac);
      const y    = yOf(frac);
      chartCtx.strokeStyle = '#999';
      chartCtx.lineWidth   = LW_AXIS;
      chartCtx.beginPath();
      chartCtx.moveTo(PAD.left + iW, y);
      chartCtx.lineTo(PAD.left + iW + (fs ? 5 : 3), y);
      chartCtx.stroke();
      chartCtx.fillText(val, PAD.left + iW + (fs ? 7 : 4), y + 3);
    }
    // rótulo do eixo direito
    chartCtx.save();
    chartCtx.translate(W - (fs ? 10 : 7), PAD.top + iH / 2);
    chartCtx.rotate(Math.PI / 2);
    chartCtx.textAlign = 'center';
    chartCtx.fillStyle = '#ccc';
    chartCtx.font      = fs ? '10px Courier New' : '7px Courier New';
    chartCtx.fillText('Animais', 0, 0);
    chartCtx.restore();

    // ── Escala X — Turnos ─────────────────────────────────────
    const firstTurn = history[0].turn;
    const lastTurn  = history[history.length - 1].turn;
    chartCtx.fillStyle   = '#667788';
    chartCtx.strokeStyle = 'rgba(80,120,80,0.50)';
    chartCtx.lineWidth   = LW_AXIS;
    chartCtx.font        = FONT;
    for (let t = 0; t <= TICKS_X; t++) {
      const frac = t / TICKS_X;
      const x    = PAD.left + frac * iW;
      const turn = Math.round(firstTurn + frac * (lastTurn - firstTurn));
      // tick mark
      chartCtx.beginPath();
      chartCtx.moveTo(x, PAD.top + iH);
      chartCtx.lineTo(x, PAD.top + iH + (fs ? 5 : 3));
      chartCtx.stroke();
      // label
      chartCtx.textAlign = t === 0 ? 'left' : t === TICKS_X ? 'right' : 'center';
      chartCtx.fillText(turn, x, PAD.top + iH + (fs ? 16 : 10));
    }
    // rótulo do eixo X
    chartCtx.textAlign = 'center';
    chartCtx.fillStyle = '#556677';
    chartCtx.font      = fs ? '10px Courier New' : '7px Courier New';
    chartCtx.fillText('Turno', PAD.left + iW / 2, H - (fs ? 6 : 2));

    // Título do gráfico
    chartCtx.font      = fs ? '12px Courier New' : '8px Courier New';
    chartCtx.fillStyle = 'rgba(100,160,100,0.70)';
    chartCtx.textAlign = 'center';
    chartCtx.fillText('Graf. Populacional', PAD.left + iW / 2, PAD.top - (fs ? 6 : 4));

    // ── Séries de dados ────────────────────────────────────────
    _drawLine(history, h => h.plantas      / maxPlant,  PAD, iH, xOf, '#3aaa3a', LW_DATA);
    _drawLine(history, h => h.populacao    / maxPop,    PAD, iH, xOf, '#dddddd', LW_DATA);
    _drawLine(history, h => h.energiaTotal / maxEnergy, PAD, iH, xOf, '#fa0',    LW_DATA * 0.7, [4, 3]);

    // ── Legenda inferior ──────────────────────────────────────
    const ly  = PAD.top + iH + (fs ? 28 : 18);
    const gap = fs ? Math.floor(iW / 3) : Math.min(70, Math.floor(iW / 3));
    chartCtx.font = fs ? '11px Courier New' : '8px Courier New';
    _legendDot(PAD.left,         ly, '#3aaa3a', '● Plantas');
    _legendDot(PAD.left + gap,   ly, '#ddd',    '● Animais');
    _legendDot(PAD.left + gap*2, ly, '#fa0',    '● Energia');
  }

  function _drawLine(history, valFn, PAD, iH, xOf, color, lw, dash) {
    chartCtx.beginPath();
    chartCtx.strokeStyle = color;
    chartCtx.lineWidth   = lw;
    if (dash) chartCtx.setLineDash(dash); else chartCtx.setLineDash([]);
    for (let i = 0; i < history.length; i++) {
      const x = xOf(i);
      const y = PAD.top + iH * (1 - valFn(history[i]));
      if (i === 0) chartCtx.moveTo(x, y); else chartCtx.lineTo(x, y);
    }
    chartCtx.stroke();
    chartCtx.setLineDash([]);
  }

  function _legendDot(x, y, color, label) {
    // font deve ser definida antes de chamar esta função
    chartCtx.fillStyle = color;
    chartCtx.fillRect(x, y - 4, 8, 2);
    chartCtx.textAlign = 'left';
    chartCtx.fillText(label, x + 11, y);
  }

  /* ═══════════════════════════════════════════════════════════
     GRÁFICO NATALIDADE / MORTALIDADE
  ═══════════════════════════════════════════════════════════ */

  function _renderVitalsChart() {
    if (!chartVitalsCtx) return;
    const W  = chartVitalsEl.width;
    const H  = chartVitalsEl.height;
    const PAD = { top: 14, bottom: 24, left: 36, right: 34 };
    const TICKS_Y = 4;
    const TICKS_X = 4;
    const FONT    = '8px Courier New';
    const LW_AXIS = 0.5;
    const LW_DATA = 1.5;

    const history = MetricsModule.getLastN(200);
    if (history.length < 2) return;

    const maxVal = Math.max(1, ...history.map(h => Math.max(h.nacimentos ?? 0, h.mortes ?? 0)));
    const iW  = W - PAD.left - PAD.right;
    const iH  = H - PAD.top  - PAD.bottom;
    const xOf = (i) => PAD.left + (i / (history.length - 1)) * iW;
    const yOf = (norm) => PAD.top + iH * (1 - norm);

    chartVitalsCtx.clearRect(0, 0, W, H);

    // Título
    chartVitalsCtx.font      = '8px Courier New';
    chartVitalsCtx.fillStyle = 'rgba(100,160,120,0.70)';
    chartVitalsCtx.textAlign = 'center';
    chartVitalsCtx.fillText('Graf. Natalidade/Morte', PAD.left + iW / 2, PAD.top - 3);

    // Gridlines
    chartVitalsCtx.strokeStyle = 'rgba(0,80,0,0.20)';
    chartVitalsCtx.lineWidth   = 0.5;
    chartVitalsCtx.setLineDash([3, 5]);
    for (let t = 0; t <= TICKS_Y; t++) {
      const y = PAD.top + (t / TICKS_Y) * iH;
      chartVitalsCtx.beginPath();
      chartVitalsCtx.moveTo(PAD.left, y);
      chartVitalsCtx.lineTo(PAD.left + iW, y);
      chartVitalsCtx.stroke();
    }
    for (let t = 0; t <= TICKS_X; t++) {
      const x = PAD.left + (t / TICKS_X) * iW;
      chartVitalsCtx.beginPath();
      chartVitalsCtx.moveTo(x, PAD.top);
      chartVitalsCtx.lineTo(x, PAD.top + iH);
      chartVitalsCtx.stroke();
    }
    chartVitalsCtx.setLineDash([]);

    // Eixos
    chartVitalsCtx.strokeStyle = 'rgba(80,120,80,0.60)';
    chartVitalsCtx.lineWidth   = LW_AXIS;
    chartVitalsCtx.beginPath();
    chartVitalsCtx.moveTo(PAD.left, PAD.top);
    chartVitalsCtx.lineTo(PAD.left, PAD.top + iH);
    chartVitalsCtx.stroke();
    chartVitalsCtx.beginPath();
    chartVitalsCtx.moveTo(PAD.left, PAD.top + iH);
    chartVitalsCtx.lineTo(PAD.left + iW, PAD.top + iH);
    chartVitalsCtx.stroke();

    // Escala Y esquerda
    chartVitalsCtx.font      = FONT;
    chartVitalsCtx.textAlign = 'right';
    for (let t = 0; t <= TICKS_Y; t++) {
      const frac = t / TICKS_Y;
      const val  = Math.round(maxVal * frac);
      const y    = yOf(frac);
      chartVitalsCtx.strokeStyle = 'rgba(80,120,80,0.50)';
      chartVitalsCtx.lineWidth   = LW_AXIS;
      chartVitalsCtx.beginPath();
      chartVitalsCtx.moveTo(PAD.left - 3, y);
      chartVitalsCtx.lineTo(PAD.left, y);
      chartVitalsCtx.stroke();
      chartVitalsCtx.fillStyle = '#667788';
      chartVitalsCtx.fillText(val, PAD.left - 4, y + 3);
    }
    // Rótulo eixo Y
    chartVitalsCtx.save();
    chartVitalsCtx.translate(7, PAD.top + iH / 2);
    chartVitalsCtx.rotate(-Math.PI / 2);
    chartVitalsCtx.textAlign = 'center';
    chartVitalsCtx.fillStyle = '#667788';
    chartVitalsCtx.font      = '7px Courier New';
    chartVitalsCtx.fillText('N/turno', 0, 0);
    chartVitalsCtx.restore();

    // Escala X — turnos
    const firstTurn = history[0].turn;
    const lastTurn  = history[history.length - 1].turn;
    chartVitalsCtx.fillStyle   = '#556677';
    chartVitalsCtx.strokeStyle = 'rgba(80,120,80,0.50)';
    chartVitalsCtx.lineWidth   = LW_AXIS;
    chartVitalsCtx.font        = FONT;
    for (let t = 0; t <= TICKS_X; t++) {
      const frac = t / TICKS_X;
      const x    = PAD.left + frac * iW;
      const turn = Math.round(firstTurn + frac * (lastTurn - firstTurn));
      chartVitalsCtx.beginPath();
      chartVitalsCtx.moveTo(x, PAD.top + iH);
      chartVitalsCtx.lineTo(x, PAD.top + iH + 3);
      chartVitalsCtx.stroke();
      chartVitalsCtx.textAlign = t === 0 ? 'left' : t === TICKS_X ? 'right' : 'center';
      chartVitalsCtx.fillText(turn, x, PAD.top + iH + 10);
    }
    chartVitalsCtx.textAlign = 'center';
    chartVitalsCtx.fillStyle = '#445566';
    chartVitalsCtx.font      = '7px Courier New';
    chartVitalsCtx.fillText('Turno', PAD.left + iW / 2, H - 2);

    // Séries
    _drawVitalsLine(history, h => (h.nacimentos ?? 0) / maxVal, PAD, iH, xOf, '#3aaa8a', LW_DATA);
    _drawVitalsLine(history, h => (h.mortes ?? 0)     / maxVal, PAD, iH, xOf, '#c84040', LW_DATA);

    // Legenda
    const ly  = PAD.top + iH + 18;
    const gap = Math.min(80, Math.floor(iW / 3));
    chartVitalsCtx.font = FONT;
    _vitalsLegendDot(PAD.left,       ly, '#3aaa8a', '\u25cf Nascimentos');
    _vitalsLegendDot(PAD.left + gap, ly, '#c84040', '\u25cf Mortes');
  }

  function _drawVitalsLine(history, valFn, PAD, iH, xOf, color, lw) {
    chartVitalsCtx.beginPath();
    chartVitalsCtx.strokeStyle = color;
    chartVitalsCtx.lineWidth   = lw;
    chartVitalsCtx.setLineDash([]);
    for (let i = 0; i < history.length; i++) {
      const x = xOf(i);
      const y = PAD.top + iH * (1 - Math.max(0, Math.min(1, valFn(history[i]))));
      if (i === 0) chartVitalsCtx.moveTo(x, y); else chartVitalsCtx.lineTo(x, y);
    }
    chartVitalsCtx.stroke();
  }

  function _vitalsLegendDot(x, y, color, label) {
    chartVitalsCtx.fillStyle = color;
    chartVitalsCtx.fillRect(x, y - 4, 8, 2);
    chartVitalsCtx.textAlign = 'left';
    chartVitalsCtx.fillText(label, x + 11, y);
  }

  /* ═══════════════════════════════════════════════════════════
     CONTROLES DO PAINEL
  ═══════════════════════════════════════════════════════════ */

  function _bindControls() {
    // Sliders em tempo real (não requerem reinício)
    _slider('cfg-plant-repro',  'lbl-plant-repro',  v => {
      MetamodelManager.setConfig('plantRepro', v);
      EnergySubmodel.setPlantReproThreshold(v);
    });
    _slider('cfg-animal-repro', 'lbl-animal-repro', v => {
      MetamodelManager.setConfig('animalRepro', v);
      ReproductionSubmodel.setThreshold(v);
    });
    _slider('cfg-lifespan', 'lbl-lifespan', v => {
      MetamodelManager.setConfig('lifespan', v);
      ReproductionSubmodel.setLifespan(v);
    });
    _slider('cfg-metabolism', 'lbl-metabolism', v => {
      MetamodelManager.setConfig('metabolismRate', v);
      MetabolismSubmodel.setMetabolismRate(v);
    });
    _slider('cfg-speed', 'lbl-speed', v => MetamodelManager.setConfig('speedMs', v));

    // Sliders que afetam label mas precisam de restart
    _slider('cfg-animals', 'lbl-animals',  v => MetamodelManager.setConfig('initialAnimals', v), false);
    _slider('cfg-density', 'lbl-density',  v => MetamodelManager.setConfig('plantDensity', v / 100), false);

    // Seed
    _el('cfg-seed').addEventListener('change', e => {
      MetamodelManager.setConfig('seed', +e.target.value);
    });

    // Seed aleatória
    _el('btn-rand-seed').addEventListener('click', () => {
      const s = Math.floor(Math.random() * 99999);
      _el('cfg-seed').value = s;
      MetamodelManager.setConfig('seed', s);
    });

    // Reiniciar
    _el('btn-restart').addEventListener('click', () => {
      MetamodelManager.setConfig('seed',           +_el('cfg-seed').value);
      maxAnimals = 1;
      MetamodelManager.restart();
    });

    // Pausar
    _el('btn-pause').addEventListener('click', () => {
      MetamodelManager.pause();
      _el('btn-pause').textContent = MetamodelManager.isPaused() ? '▶ Continuar' : '⏸ Pausar';
    });

    // Toggle terra
    _el('btn-toggle-land').addEventListener('click', () => {
      showLand = !showLand;
      _el('btn-toggle-land').style.color = showLand ? '#fa0' : '';
    });

    // Toggle gráfico
    _el('btn-toggle-chart').addEventListener('click', () => {
      showChart = !showChart;
      _el('btn-toggle-chart').classList.toggle('on', showChart);
      _el('btn-toggle-chart').textContent = showChart ? 'ON' : 'OFF';
      const wrapper = _el('chart-wrapper');
      if (wrapper) wrapper.classList.toggle('hidden', !showChart);
      if (!showChart && chartFullscreen) _setChartFullscreen(false);
    });

    // Toggle gráfico natalidade/mortalidade
    _el('btn-toggle-vitals').addEventListener('click', () => {
      const fp  = _el('fp-chart-vitals');
      const btn = _el('btn-toggle-vitals');
      const show = fp.classList.contains('hidden');
      fp.classList.toggle('hidden', !show);
      btn.classList.toggle('on', show);
      btn.textContent = show ? 'ON' : 'OFF';
      if (show) _bringToFront(fp);
      if (!show && vitalsFullscreen) _setVitalsFullscreen(false);
    });

    // Sync btn-toggle-vitals quando fp-close fecha o painel vitals
    _el('fp-chart-vitals').querySelector('.fp-close').addEventListener('click', () => {
      const btn = _el('btn-toggle-vitals');
      if (btn) { btn.classList.remove('on'); btn.textContent = 'OFF'; }
      if (vitalsFullscreen) _setVitalsFullscreen(false);
    }, true);

    // Toggle tela cheia do gráfico vitais
    _el('btn-vitals-fullscreen').addEventListener('click', () => {
      _setVitalsFullscreen(!vitalsFullscreen);
    });

    // Toggle tela cheia do gráfico temporal
    _el('btn-chart-fullscreen').addEventListener('click', () => {
      _setChartFullscreen(!chartFullscreen);
    });
    // ESC fecha qualquer gráfico fullscreen
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (chartFullscreen)  _setChartFullscreen(false);
        if (vitalsFullscreen) _setVitalsFullscreen(false);
      }
    });

    // Exportar
    _el('btn-export').addEventListener('click', () => {
      const data = MetricsModule.exportJSON();
      const blob = new Blob([data], { type: 'application/json' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `ecosim_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  /* ── Slider helper ────────────────────────────────────────── */
  function _slider(inputId, labelId, onChange, live = true) {
    const input = _el(inputId);
    const label = _el(labelId);
    if (!input) return;
    const update = () => {
      if (label) label.textContent = input.value;
      if (live) onChange(+input.value);
    };
    input.addEventListener('input', update);
    if (!live) {
      // para sliders de reinício, apenas atualiza config ao soltar
      input.addEventListener('change', () => onChange(+input.value));
    }
    update(); // aplica valor inicial
  }

  /* ═══════════════════════════════════════════════════════════     GRÁFICO FULLSCREEN
  ═════════════════════════════════════════════════════════ */

  function _setChartFullscreen(enable) {
    chartFullscreen = enable;
    const wrapper = _el('chart-wrapper');
    const btn     = _el('btn-chart-fullscreen');
    wrapper.classList.toggle('fullscreen', enable);
    btn.textContent = enable ? '✕' : '⛶';
    btn.title       = enable ? 'Sair da tela cheia (Esc)' : 'Gráfico tela cheia';
    if (enable) {
      chartEl.width  = window.innerWidth;
      chartEl.height = window.innerHeight;
    } else {
      chartEl.width  = 420;
      chartEl.height = 180;
    }
  }

  function _setVitalsFullscreen(enable) {
    vitalsFullscreen = enable;
    const fp  = _el('fp-chart-vitals');
    const btn = _el('btn-vitals-fullscreen');
    fp.classList.toggle('fullscreen', enable);
    if (btn) {
      btn.textContent = enable ? '✕' : '⛶';
      btn.title       = enable ? 'Sair da tela cheia (Esc)' : 'Tela cheia';
    }
    if (enable) {
      fp.classList.remove('hidden');
      // Sincroniza botão do menu
      const toggleBtn = _el('btn-toggle-vitals');
      if (toggleBtn) { toggleBtn.classList.add('on'); toggleBtn.textContent = 'ON'; }
      // Redimensiona canvas para cobrir a tela toda
      chartVitalsEl.width  = window.innerWidth;
      chartVitalsEl.height = window.innerHeight;
    } else {
      // Restaura dimensões compactas
      chartVitalsEl.width  = 420;
      chartVitalsEl.height = 160;
    }
  }

  /* ═══════════════════════════════════════════════════════════
     MENU + FLOATING PANELS + DRAG
  ═══════════════════════════════════════════════════════════ */

  function _bindPanel() {
    // ── btn-menu: toggle do fp-menu flutuante ───────────────
    _el('btn-menu').addEventListener('click', e => {
      e.stopPropagation();
      const fp = _el('fp-menu');
      fp.classList.toggle('hidden');
      if (!fp.classList.contains('hidden')) _bringToFront(fp);
    });

    // ── btn-about: abre janela flutuante ──────────────────────
    _el('btn-about').addEventListener('click', () => {
      const fp = _el('fp-about');
      fp.classList.toggle('hidden');
      if (!fp.classList.contains('hidden')) {
        // centraliza horizontalmente na primeira abertura
        fp.style.left = Math.max(8, (window.innerWidth - fp.offsetWidth) / 2) + 'px';
        fp.style.transform = '';
        _bringToFront(fp);
      }
    });

    // ── Botões do menu que abrem janelas flutuantes ─────────
    document.querySelectorAll('.menu-item[data-opens]').forEach(btn => {
      btn.addEventListener('click', () => {
        const fp = _el(btn.dataset.opens);
        if (!fp) return;
        fp.classList.toggle('hidden');
        if (!fp.classList.contains('hidden')) _bringToFront(fp);
      });
    });

    // ── Botão fechar de cada janela flutuante ───────────────
    document.querySelectorAll('.floating-panel .fp-close').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.closest('.floating-panel').classList.add('hidden');
      });
    });

    // ── Clicar numa janela traz para frente ─────────────────
    document.querySelectorAll('.floating-panel').forEach(fp => {
      fp.addEventListener('mousedown', () => _bringToFront(fp), true);
    });

    // ── Drag em todas as fp-header ──────────────────────────
    document.querySelectorAll('.fp-header').forEach(header => {
      _makeDraggable(header.closest('.floating-panel'), header);
    });
    // ── Drag do chart-wrapper ────────────────────────────────────
    const cw = _el('chart-wrapper');
    const cdh = _el('chart-drag-handle');
    if (cw && cdh) {
      cdh.addEventListener('mousedown', e => {
        if (chartFullscreen) return;
        e.preventDefault();
        const rect = cw.getBoundingClientRect();
        cw.style.left   = rect.left + 'px';
        cw.style.top    = rect.top  + 'px';
        cw.style.right  = 'auto';
        cw.style.bottom = 'auto';
        let ox = e.clientX - cw.offsetLeft;
        let oy = e.clientY - cw.offsetTop;
        function onMove(ev) {
          let nx = ev.clientX - ox;
          let ny = ev.clientY - oy;
          nx = Math.max(0, Math.min(window.innerWidth  - cw.offsetWidth,  nx));
          ny = Math.max(0, Math.min(window.innerHeight - cw.offsetHeight, ny));
          cw.style.left = nx + 'px';
          cw.style.top  = ny + 'px';
        }
        function onUp() {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup',   onUp);
        }
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup',   onUp);
      });
    }
    // ── Posicionar e abrir janelas default ──────────────────
    // fp-indicadores: abaixo do HUD (canto superior direito)
    const fpInd = _el('fp-indicadores');
    fpInd.style.right = '12px';
    fpInd.style.left  = 'auto';
    fpInd.style.top   = '170px';
    fpInd.classList.remove('hidden');
    _bringToFront(fpInd);

    // fp-legenda: canto inferior esquerdo
    const fpLeg = _el('fp-legenda');
    fpLeg.style.left = '8px';
    fpLeg.classList.remove('hidden');
    // posiciona no bottom-left após render (offsetHeight disponível)
    requestAnimationFrame(() => {
      fpLeg.style.top = (window.innerHeight - fpLeg.offsetHeight - 12) + 'px';
    });
    _bringToFront(fpLeg);
  }

  /* ── traz janela para a frente ─────────────────────────── */
  let _zTop = 310;
  function _bringToFront(fp) {
    _zTop++;
    fp.style.zIndex = _zTop;
  }

  /* ── drag-and-drop genérico ────────────────────────────── */
  function _makeDraggable(panel, handle) {
    let ox = 0, oy = 0;

    handle.addEventListener('mousedown', e => {
      if (e.target.classList.contains('fp-close')) return;
      e.preventDefault();

      // Converte right/bottom para left/top equivalentes antes do drag
      const rect = panel.getBoundingClientRect();
      panel.style.left   = rect.left + 'px';
      panel.style.top    = rect.top  + 'px';
      panel.style.right  = 'auto';
      panel.style.bottom = 'auto';

      ox = e.clientX - panel.offsetLeft;
      oy = e.clientY - panel.offsetTop;

      function onMove(e) {
        let nx = e.clientX - ox;
        let ny = e.clientY - oy;
        nx = Math.max(0, Math.min(window.innerWidth  - panel.offsetWidth,  nx));
        ny = Math.max(0, Math.min(window.innerHeight - panel.offsetHeight, ny));
        panel.style.left = nx + 'px';
        panel.style.top  = ny + 'px';
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup',   onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup',   onUp);
    });
  }

  /* ═══════════════════════════════════════════════════════════
     MODAIS
  ═══════════════════════════════════════════════════════════ */

  function _bindModals() {
    // fp-about é uma janela flutuante, gerenciada em _bindPanel
    _el('btn-results-close').addEventListener('click', () =>
      _el('modal-results').classList.add('hidden'));
    _el('modal-results').addEventListener('click', e => {
      if (e.target === e.currentTarget) _el('modal-results').classList.add('hidden');
    });
  }

  /* ═══════════════════════════════════════════════════════════
     TOAST DE EVENTOS ESTOCÁSTICOS
  ═══════════════════════════════════════════════════════════ */

  function _showToast(msg) {
    toast.textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), 4000);
  }

  function _makeToast() {
    const t = document.createElement('div');
    t.id    = 'event-toast';
    t.classList.add('hidden');
    document.body.appendChild(t);
    return t;
  }

  /* ═══════════════════════════════════════════════════════════
     UTILITÁRIOS
  ═══════════════════════════════════════════════════════════ */

  function _el(id) { return document.getElementById(id); }

  function _setText(id, text) {
    const el = _el(id);
    if (el) el.textContent = text;
  }

  /* ═══════════════════════════════════════════════════════════
     BOOTSTRAP
  ═══════════════════════════════════════════════════════════ */

  // Inicia tudo quando o DOM estiver pronto
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return { init };
})();
