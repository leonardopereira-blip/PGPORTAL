const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const hoje = '2026-10-14';
const plan = 'Coleta/Internalização de estoque final (re) plan';
const tabelas = ['MarcaTiragem', 'MarcaPct', 'GraficaTiragem', 'GraficaPct'];
const row = (id, extra = {}) => ({
  _SOURCE: 'PCP', _ROW_ID: id, JOIN_KEY: id, SKU_REAL: id, SKU: id,
  MARCA_FINAL: 'SAS', UNIDADE: 'SAS', GRAFICA_FINAL: 'LOGPRINT', 'GRÁFICA': 'LOGPRINT',
  'SÉRIE': '1 ANO', ENVIO: 'V1', CD_MAPA: 'CD JDI', CD_FINAL: 'CD JDI',
  'CD DESTINO': 'CD JDI', TIRAGEM: 100, 'TIRAGEM COLETADA': 0, 'TIRAGEM AGENDADA': 100,
  Mapa_Agendado: '2026-10-15', Coleta_TP: '', [plan]: '2026-10-13', ...extra
});

// Executa os scripts completos e o renderizador real do Funil. Apenas o DOM,
// a pintura da curva e a comunicação de exportação são simulados.
function portal(rows, fases = ['col_mapa', 'col_tp'], recorte = {}) {
  const destino = recorte.destino || 'TODOS';
  const origem = recorte.origem || 'TODOS';
  const baseCanonica = recorte.baseCanonica || rows;
  const controles = new Map([
    ['filtroReferencia', { value: 'replan' }],
    ['pgFiltroOrigem', { value: origem }],
    ['pgFiltroDestino', { value: destino }],
    ['containerFunilVisual', { innerHTML: '' }],
    ...tabelas.flatMap(s => [
      ['thFunil' + s, { innerHTML: '' }], ['tbFunil' + s, { innerHTML: '' }]
    ])
  ]);
  let fasesAtivas = fases;
  let exportados;
  const run = {
    withSuccessHandler() { return this; },
    withFailureHandler() { return this; },
    gerarPlanilhaGiroFiltrado(itens) { exportados = itens; }
  };
  const elemento = () => ({
    classList: { add() {}, remove() {} }, style: {}, appendChild() {}, addEventListener() {}
  });
  const c = {
    console: { info() {}, warn() {}, error() {} },
    MAPA_SAIDA_CACHE: recorte.mapa || {}, PG_MATRIZ_SLA: recorte.sla, dadosGlobais: rows,
    arredondar: v => Math.round(Number(v) || 0), formatarBR: String,
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    performance: { now: () => 0 }, addEventListener() {}, dispatchEvent() {}, Event: class {},
    open: () => ({ close() {} }), alert: mensagem => assert.fail(mensagem),
    google: { script: { run } }
  };
  c.document = {
    getElementById: id => controles.get(id) || null,
    querySelector: () => null,
    querySelectorAll: seletor => seletor === '.chk-fase-funil:checked'
      ? fasesAtivas.map(value => ({ value })) : [],
    addEventListener() {}, createElement: elemento, body: elemento(), head: elemento()
  };
  c.window = c;
  vm.createContext(c);
  for (const nome of ['Scripts_Eventos_TP.html', 'Scripts_Conclusao_SKU.html', 'Scripts_Globais_2.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', nome), 'utf8');
    for (const [, script] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      vm.runInContext(script, c, { filename: nome });
    }
  }
  c.baseCanonicaTeste = baseCanonica;
  vm.runInContext(`dtHojeISO='${hoje}';dtHoje=new Date('${hoje}T12:00:00');dadosFiltrados=baseCanonicaTeste;`, c);
  c.pgOrigemAtivaPortal = origem;
  c.pgDestinoAtivoPortal = destino;
  c.dadosSemFiltroCD = rows;
  c.dadosDestinoCDFinal = baseCanonica;
  c.dadosDestinoCDOrigem = baseCanonica;
  c.dadosBaseTPPortal = baseCanonica;
  c.dadosBaseForecastColeta = baseCanonica;
  c.dadosTotalCanonico = baseCanonica;
  c.dadosTotalPCPBase = rows.filter(l => l._SOURCE === 'PCP');
  c.dadosFasesEstaticas = rows;
  c.dadosAcabamentoOrigem = recorte.acabamento ? rows : [];
  c.pgBaseGeralReportExecutiva = baseCanonica;
  c.renderColetaFinalFunil = () => c.pgObterResumoColeta();
  c.processarFunil();
  return {
    w: c, controles,
    get exportados() { return exportados; },
    selecionarFases(novas) { fasesAtivas = novas; c.processarFunil(); }
  };
}

function contagem(p) {
  const html = p.controles.get('containerFunilVisual').innerHTML;
  const camada = [...html.matchAll(/<div\b[^>]*>([^<]*)<\/div>/g)].at(-1)?.[1];
  const valores = camada?.match(/\((\d+)\/(\d+)\s*\|\s*([\d.]+)%\)/);
  assert.ok(valores, 'Funil renderiza contagem e percentual de séries');
  return [Number(valores[1]), Number(valores[2]), Number(valores[3])];
}

test('Funil real reconhece 98,1% coletado nas etapas anteriores, preservando total e Coleta TP', () => {
  const linha = row('material-parcial', {
    TIRAGEM:1000,'TIRAGEM COLETADA':981,'TIRAGEM AGENDADA':19,Coleta_TP:hoje,
    _PG_TP_LINHA:2
  });
  const mapa = {__agendaTPCompleta:true,__forecastTP:{conferido:true},eventos:[{
    eventoTPVersao:1,linhaMapa:2,marca:'SAS',grafica:'LOGPRINT',sku:'material-parcial',
    destino:'CD JDI',envio:'V1',volumeColetado:981,coletaTP:hoje,entregaTP:hoje
  }]};
  const p = portal([linha],['env','rec','apv','imp','cus','oc','acab','kit','col_tp'],
    {mapa,acabamento:true});
  const funil = p.controles.get('containerFunilVisual').innerHTML;
  assert.match(funil,/Total Base \(1000 \| 100%\)/);
  for(const fase of ['Env. Arq','Rec. Bon','Apv. Bon','Impressão','Val. Custo','O.C.','Acabamento','Form. Kit'])
    assert.match(funil,new RegExp(fase.replace('.','\\.')+' \\(98\\.1%\\)'),fase);
  assert.match(funil,/Coleta TP \(98\.1%\)/);
  assert.equal(linha['ENV ARQUIVO REAL'],undefined,'não grava data na linha');
});

test('produção limita a coleta ao SKU e os indicadores TP conservam o realizado bruto', () => {
  const sobra = row('sobra', {
    'TIRAGEM COLETADA':150, 'TIRAGEM AGENDADA':0, Coleta_TP:hoje, Entrega_TP:hoje
  });
  const falta = row('falta', {
    'TIRAGEM COLETADA':50, 'TIRAGEM AGENDADA':0, Coleta_TP:hoje, Entrega_TP:hoje
  });
  const p = portal([sobra,falta],['env','rec','apv','imp','cus','oc','acab','kit','col_mapa','col_tp','ent_tp'],
    {acabamento:true});
  const html = p.controles.get('containerFunilVisual').innerHTML;
  const fases = [...html.matchAll(/\((\d+\.\d+)%\)/g)].map(m => Number(m[1]));
  assert.deepEqual(fases,[...Array(8).fill(75),100,100,100]);
  for (const tabela of ['MarcaPct','GraficaPct'])
    linhaIndicador(p,tabela,'10 - Coleta TP').forEach(celula => assert.match(celula,/>100%<\/span>/));
  for (const tabela of ['MarcaTiragem','GraficaTiragem'])
    assert.deepEqual(linhaIndicador(p,tabela,'10 - Coleta TP').map(celula => celula.replace(/<[^>]*>/g,'')),['200','200']);
});

test('Coleta TP concentrada conta todas as linhas do mesmo SKU nas etapas anteriores', () => {
  const lote1 = row('lote-1', {SKU:'MESMO',SKU_REAL:'MESMO',TIRAGEM:544,
    'TIRAGEM COLETADA':610,'TIRAGEM AGENDADA':0,Coleta_TP:hoje});
  const lote2 = row('lote-2', {SKU:'MESMO',SKU_REAL:'MESMO',TIRAGEM:66,'TIRAGEM AGENDADA':0});
  const p = portal([lote1,lote2],['imp','acab','kit','col_tp'],{acabamento:true});
  const html = p.controles.get('containerFunilVisual').innerHTML;
  for (const fase of ['Impressão','Acabamento','Form. Kit','Coleta TP'])
    assert.ok(html.includes(fase + ' (100.0%)'),fase);
});

test('Custo e OC usam o mesmo total canônico das outras fases', () => {
  const real = {'Validação de Custo Final Real':hoje,'OC Final Real':hoje};
  const pcp = row('pcp', real);
  const acabadora = row('acabadora', {...real,_SOURCE:'ACABADORA',GRAFICA_FINAL:'HR','GRÁFICA':'HR'});
  const p = portal([pcp,acabadora],['cus','oc']);
  const html = p.controles.get('containerFunilVisual').innerHTML;
  assert.match(html,/Total Base \(200 \| 100%\)/);
  assert.match(html,/Val\. Custo \(50\.0%\)/);
  assert.match(html,/O\.C\. \(50\.0%\)/);
  assert.doesNotMatch(html,/200\.0%/);
});

test('Impressão e Kit comprovam as etapas anteriores dos próprios lotes, mesmo com fases ocultas', () => {
  const impressao = row('impressao', {'Impressão Final Real.':hoje});
  const kit = row('kit', {'Formação de kit/Encaixotamento Final Real':hoje});
  const futuro = row('futuro', {'Formação de kit/Encaixotamento Final Real':'2026-10-15'});
  const p = portal([impressao,kit,futuro],['env','rec','apv','imp','acab','kit']);
  const html = p.controles.get('containerFunilVisual').innerHTML;
  for (const fase of ['Env. Arq','Rec. Bon','Apv. Bon','Impressão'])
    assert.ok(html.includes(fase + ' (66.7%)'),fase);
  for (const fase of ['Acabamento','Form. Kit'])
    assert.ok(html.includes(fase + ' (33.3%)'),fase);
  p.selecionarFases(['env','acab']);
  const resumido = p.controles.get('containerFunilVisual').innerHTML;
  assert.ok(resumido.includes('Env. Arq (66.7%)'));
  assert.ok(resumido.includes('Acabamento (33.3%)'));
  const pendencias = p.w.pgPendenciasCaixaFunil({fase:'acab',tipo:'marca',grupo:'SAS'});
  assert.deepEqual(Array.from(pendencias,r=>r.sku),['impressao','futuro']);
  assert.equal(kit['Acbto Final Real'],undefined);
});

test('saída do PCP para a acabadora comprova apenas a perna já percorrida', () => {
  for (const [destino, recorte] of [['HR',{}],['ATHOS',{origem:'GRAFICA',destino:'ACAB'}]]) {
    const l = row('transferencia', {CD_MAPA:destino,CD_FINAL:destino,'CD DESTINO':destino,
      DT_ENTREGA_DG:hoje,Coleta_TP:hoje,'TIRAGEM COLETADA':100,'TIRAGEM AGENDADA':0});
    const p = portal([l],['env','imp','oc','acab','kit'],recorte);
    const html = p.controles.get('containerFunilVisual').innerHTML;
    assert.ok(html.includes('Impressão (100.0%)'),destino);
    assert.ok(html.includes('O.C. (100.0%)'),destino);
    assert.ok(html.includes('Acabamento (0.0%)'),destino);
    assert.ok(html.includes('Form. Kit (0.0%)'),destino);
  }
});

function linhaSeries(p, tabela) {
  const html = p.controles.get('tbFunil' + tabela).innerHTML;
  const linha = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
    .find(([, conteudo]) => /Séries\s+(?:100%\s+)?[Ff]inalizadas/.test(conteudo));
  assert.ok(linha, 'Tabela renderiza Séries finalizadas');
  return linha[1];
}

function linhaIndicador(p, tabela, nome) {
  const html = p.controles.get('tbFunil' + tabela).innerHTML;
  const linha = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
    .find(([, conteudo]) => conteudo.match(/<td\b[^>]*>([^<]*)<\/td>/)?.[1] === nome);
  assert.ok(linha, tabela + ' renderiza ' + nome);
  return [...linha[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)]
    .slice(1).map(([, conteudo]) => conteudo);
}

for (const variasMarcas of [false, true]) {
  test('total CD por marca e gráfica conserva o recorte e as fases iniciais: ' +
    (variasMarcas ? 'vários grupos' : 'COC da imagem'), () => {
    const inicial = { 'ENV ARQUIVO PLAN': '2026-10-13', 'ENV ARQUIVO REAL': '2026-10-13' };
    const coc = { MARCA_FINAL: 'COC', UNIDADE: 'COC' };
    const direto = row('coc-cd', { ...inicial, ...coc, TIRAGEM: 1833433 });
    const transferencia = row('coc-acabadora', {
      ...inicial, ...coc, TIRAGEM: 763799, CD_MAPA: 'HR', CD_FINAL: 'HR', 'CD DESTINO': 'HR'
    });
    const baseCanonica = [direto];
    const rows = [direto, transferencia];
    if (variasMarcas) {
      const outraGrafica = { GRAFICA_FINAL: 'LEOGRAF', 'GRÁFICA': 'LEOGRAF' };
      const outroCD = row('sas-cd', { ...inicial, ...outraGrafica, TIRAGEM: 500000 });
      baseCanonica.push(outroCD);
      rows.push(outroCD, row('sas-acabadora', {
        ...inicial, ...outraGrafica, TIRAGEM: 200000,
        CD_MAPA: 'HR', CD_FINAL: 'HR', 'CD DESTINO': 'HR'
      }));
    }
    const p = portal(rows, ['env', 'col_mapa'], { destino: 'CD', baseCanonica });
    const totais = variasMarcas ? ['1833433', '500000', '2333433'] : ['1833433', '1833433'];
    const fasesAntes = new Map();
    for (const tabela of ['MarcaTiragem', 'GraficaTiragem']) {
      const valores = linhaIndicador(p, tabela, '00 - Tiragem Total');
      assert.deepEqual(valores, totais, tabela);
      assert.equal(valores.slice(0, -1).reduce((s, v) => s + Number(v), 0),
        Number(valores.at(-1)), 'soma dos grupos coincide com Total Geral');
      const faseInicial = linhaIndicador(p, tabela, '01 - Env. Arq');
      assert.deepEqual(faseInicial, totais, 'fase inicial usa a mesma coorte do Total Base');
      fasesAntes.set(tabela, faseInicial);
    }
    for (const tabela of ['MarcaPct', 'GraficaPct']) {
      const faseInicial = linhaIndicador(p, tabela, '01 - Env. Arq');
      assert.equal(faseInicial.length, totais.length);
      faseInicial.forEach(celula => assert.match(celula, />100%<\/span>/));
      fasesAntes.set(tabela, faseInicial);
    }
    p.selecionarFases(['col_mapa']);
    for (const tabela of ['MarcaTiragem', 'GraficaTiragem']) {
      assert.deepEqual(linhaIndicador(p, tabela, '00 - Tiragem Total'), totais,
        'desmarcar fase inicial conserva total CD');
    }
    p.selecionarFases(['env', 'col_mapa']);
    for (const tabela of tabelas) {
      assert.deepEqual(linhaIndicador(p, tabela, '01 - Env. Arq'), fasesAntes.get(tabela),
        'remarcar fase inicial conserva realizado e percentual');
    }
  });
}

test('mapa integral com volume agendado não finaliza série sem Coleta TP', () => {
  const l = row('agenda');
  const p = portal([l]);
  assert.equal(p.w.pgMapaSolicitadoAtual(l), 100);
  assert.equal(p.w.pgTiragemColetadaReal(l), 0);
  assert.deepEqual(contagem(p), [0, 1, 0]);
  assert.match(linhaSeries(p, 'MarcaTiragem'), />0<\/td>/);
  assert.match(linhaSeries(p, 'GraficaPct'), />0%<\/span>/);
});

test('coleta parcial permanece pendente e Coleta TP integral finaliza a série', () => {
  const parcial = row('parcial', { 'TIRAGEM COLETADA': 60, 'TIRAGEM AGENDADA': 40, Coleta_TP: hoje });
  const completa = row('completa', {
    'SÉRIE': '2 ANO', TIRAGEM: 10000, 'TIRAGEM COLETADA': 10000,
    'TIRAGEM AGENDADA': 0, Coleta_TP: hoje
  });
  const p = portal([parcial, completa]);
  assert.deepEqual(contagem(p), [1, 2, 50]);
  for (const tabela of ['MarcaPct', 'GraficaPct']) {
    assert.match(linhaSeries(p, tabela), />50%<\/span>/);
  }
  for (const tabela of ['MarcaTiragem', 'GraficaTiragem']) {
    assert.match(linhaSeries(p, tabela), />1<\/td>/);
  }
});

test('conclusão por marca e gráfica conserva seus próprios recortes da mesma série', () => {
  const p = portal([
    row('concluida', { 'TIRAGEM COLETADA': 100, 'TIRAGEM AGENDADA': 0, Coleta_TP: hoje }),
    row('outra-marca', { MARCA_FINAL: 'COC', UNIDADE: 'COC',
      GRAFICA_FINAL: 'LEOGRAF', 'GRÁFICA': 'LEOGRAF' })
  ]);
  assert.deepEqual(contagem(p), [0, 1, 0], 'uma chave pendente mantém a série geral aberta');
  for (const tabela of ['MarcaTiragem', 'GraficaTiragem']) {
    const valores = [...linhaSeries(p, tabela).matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)]
      .slice(1).map(([, texto]) => texto.replace(/<[^>]*>/g, '').trim());
    assert.deepEqual(valores.slice(0, -1).sort(), ['0', '1'], tabela);
    assert.equal(valores.at(-1), '1', 'total da tabela conserva a soma das séries por grupo');
  }
  for (const tabela of ['MarcaPct', 'GraficaPct']) {
    assert.match(linhaSeries(p, tabela), />100%<\/span>/);
    assert.match(linhaSeries(p, tabela), />0%<\/span>/);
    assert.match(linhaSeries(p, tabela), />50%<\/span>/);
  }
});

test('Coleta TP posterior ao corte não finaliza a série', () => {
  const l = row('futura', {
    'TIRAGEM COLETADA': 100, 'TIRAGEM AGENDADA': 0, Coleta_TP: '2026-10-15'
  });
  const p = portal([l]);
  assert.equal(p.w.pgTiragemColetadaReal(l), 0);
  assert.deepEqual(contagem(p), [0, 1, 0]);
});

test('excedente de uma chave não compensa coleta incompleta de outra na mesma série', () => {
  const p = portal([
    row('sobra', { 'TIRAGEM COLETADA': 150, 'TIRAGEM AGENDADA': 0, Coleta_TP: hoje }),
    row('saldo', { 'TIRAGEM COLETADA': 50, 'TIRAGEM AGENDADA': 50, Coleta_TP: hoje })
  ]);
  assert.deepEqual(contagem(p), [0, 1, 0]);
});

test('Séries finalizadas mantém Coleta TP quando seu checkbox está desmarcado', () => {
  const p = portal([row('pendente')]);
  const marcada = contagem(p);
  p.selecionarFases(['col_mapa']);
  assert.deepEqual(contagem(p), marcada);
  assert.deepEqual(contagem(p), [0, 1, 0]);
});

test('título de Séries finalizadas fica simples no gráfico e nas quatro tabelas', () => {
  const p = portal([row('titulo')]);
  const grafico = p.controles.get('containerFunilVisual').innerHTML;
  assert.match(grafico, /Séries finalizadas \(/);
  assert.doesNotMatch(grafico, /Séries[^<]*(?:Mapa Solicitado|Coleta TP|100% Finalizadas)/);
  for (const tabela of tabelas) {
    const linha = linhaSeries(p, tabela);
    const titulo = linha.match(/<td\b[^>]*>([^<]*)<\/td>/)?.[1];
    assert.match(titulo, /^\d+ - Séries finalizadas$/);
  }
});

test('tooltip e extração de séries mostram saldo de Coleta TP mesmo com mapa integral', () => {
  const p = portal([row('detalhe', {
    'TIRAGEM COLETADA': 30, 'TIRAGEM AGENDADA': 70, Coleta_TP: hoje
  })]);
  const contexto = { fase: 'series', tipo: 'marca', grupo: 'SAS', atrasados: true };
  assert.match(p.w.pgTooltipAtrasosFunil(contexto), /^Em atraso: 70\n/);
  const itens = p.w.pgPendenciasCaixaFunil(contexto);
  assert.equal(itens.length, 1);
  assert.equal(itens[0].tiragem, 70);
  const id = p.w.pgCaixasFunil.push(contexto) - 1;
  p.w.extrairCaixaFunil(id);
  assert.equal(p.exportados.length, 1);
  assert.equal(p.exportados[0].tiragem, 70);
});

test('prazo de coleta hoje ou amanhã não fica atrasado pelo prazo anterior do mapa', () => {
  for (const prazo of [hoje, '2026-10-15']) {
    const p = portal([row('prazo-' + prazo, {
      'TIRAGEM COLETADA': 30, 'TIRAGEM AGENDADA': 0, Coleta_TP: hoje, [plan]: prazo
    })]);
    const contexto = { fase: 'series', tipo: 'marca', grupo: 'SAS', atrasados: true };
    assert.match(p.w.pgTooltipAtrasosFunil(contexto), /^Em atraso: 0\n/, prazo);
    assert.equal(p.w.pgPendenciasCaixaFunil(contexto).length, 0, prazo);
    const abertas = p.w.pgPendenciasCaixaFunil({ ...contexto, atrasados: false });
    assert.equal(abertas.length, 1);
    assert.equal(abertas[0].tiragem, 70);
  }
});

test('Farol: 0 cinza; abaixo do plan vermelho; no plan ou acima com saldo vencido amarelo', () => {
  const atraso = (sku, volume) => row(sku, { 'TIRAGEM AGENDADA': volume, [plan]: '2026-10-13' });
  const futuro = (sku, volume) => row(sku, { 'TIRAGEM AGENDADA': volume, [plan]: '2026-10-15' });
  for (const [linhas, cor] of [
    [[futuro('nao-chegou', 0)], 'slate'],
    [[atraso('zero-atrasado', 0)], 'slate'],
    [[atraso('abaixo', 40)], 'rose'],
    [[atraso('atrasado', 80), futuro('adiantado', 50)], 'amber'],
    [[atraso('atrasado-empatado', 80), futuro('adiantado-empatado', 20)], 'amber'],
    [[atraso('planejado-feito', 100), futuro('futuro-ainda-sem-mapa', 0)], 'blue'],
    [[row('arredondado-abaixo', { TIRAGEM: 500, 'TIRAGEM AGENDADA': 499 }),
      row('outro-arredondado', { TIRAGEM: 500, 'TIRAGEM AGENDADA': 0, [plan]: '2026-10-15' })], 'rose'],
    [[atraso('mapa-ok', 100), futuro('outro', 50)], 'blue'],
    [[atraso('tudo', 100)], 'emerald'],
  ]) {
    const p = portal(linhas, ['col_mapa']);
    for (const tabela of ['MarcaPct', 'GraficaPct']) {
      const celulas = linhaIndicador(p, tabela, '01 - Mapa Solicitado');
      assert.equal(celulas.length, 2);
      for (const html of celulas) assert.match(html, new RegExp('text-' + cor + '-(?:400|700)'));
    }
  }
});


test('Farol: Séries finalizadas a 0% usa cinza em todos os recortes', () => {
  const p = portal([row('serie-ainda-nao-coletada', { 'TIRAGEM AGENDADA': 0 })]);
  for (const tabela of ['MarcaPct', 'GraficaPct']) {
    const html = linhaSeries(p, tabela);
    assert.match(html, /bg-slate-50[^>]*text-slate-400[^>]*>/);
    assert.doesNotMatch(html, /bg-(rose|amber)-50/);
    assert.match(html, />0%<\/span>/);
  }
});

test('Farol: Coleta e Entrega TP no planejado não ficam azuis se há lote vencido', () => {
  const passado='2026-10-13', futuro='2026-10-15';
  const p=portal([
    row('vencido', {'TIRAGEM COLETADA':80, 'TIRAGEM AGENDADA':0, Coleta_TP:hoje, Entrega_TP:hoje, [plan]:passado}),
    row('adiantado', {'TIRAGEM COLETADA':20, 'TIRAGEM AGENDADA':0, Coleta_TP:hoje, Entrega_TP:hoje, [plan]:futuro})
  ],['col_tp','ent_tp'],{sla:[['FORNECEDOR','CD JDI'],['LOGPRINT',0]]});
  for(const tab of ['MarcaPct','GraficaPct']) for(const fase of ['01 - Coleta TP','02 - Entrega TP']){
    const cs=linhaIndicador(p,tab,fase);assert.equal(cs.length,2);
    for(const c of cs)assert.match(c,/text-amber-700/,fase);
  }
});

test('Farol: Impressão com serial baixo, data de 1900 e calendário impossível não fabricam atraso', () => {
  const col = 'Impressão Final (re) plan';
  const rows = [14, '1900-01-13', '31/02/2026', '', 0, '2026-10-14', '2026-10-18', '2026-10-13'].map((v,i) =>
    row('r'+i,{ENVIO:'V2',CICLO:'2027',[col]:v,TIRAGEM:100}));
  const p = portal(rows, ['imp']);
  const rec = {fase:'imp',tipo:'grafica',grupo:'LOGPRINT',atrasados:true};
  assert.match(p.w.pgTooltipAtrasosFunil(rec), /^Em atraso: 100\n/);
  const out = p.w.pgPendenciasCaixaFunil(rec);
  assert.equal(out.length,1);
  assert.equal(out[0].dias,-1);
  assert.equal(out[0].cd,'CD JDI');
  const todos = p.w.pgPendenciasCaixaFunil({...rec,atrasados:false});
  assert.equal(todos.filter(l=>l.dias===null).length,5);
  assert.equal(todos.find(l=>l.sku==='r6').dias,4);
});
test('Farol: Principal V2 com impressão futura não entra no farol nem no export de atrasados', () => {
  const vencimentos = ['18/12/2026','19/12/2026','20/12/2026','21/12/2026','22/12/2026'];
  const volumes = [100,200,300,400,500];
  const p = portal(vencimentos.map((d,i) => row('p'+i,{ENVIO:'V2',CICLO:'2027',MARCA_FINAL:'MARCA EXEMPLO',
    'SÉRIE':(i+1)+' ANO',TIRAGEM:volumes[i], 'Impressão Final (re) plan':d})), ['imp']);
  const rec = {fase:'imp',tipo:'grafica',grupo:'LOGPRINT',marca:'MARCA EXEMPLO',atrasados:true};
  assert.match(p.w.pgTooltipAtrasosFunil(rec), /^Em atraso: 0\n/);
  assert.equal(p.w.pgPendenciasCaixaFunil(rec).length,0);
  const fase={id:'imp',colPlan:'Impressão Final (re) plan'};
  vencimentos.forEach((d,i)=>assert.equal(p.w.pgDiasParaPrazoFaseFunil({'Impressão Final (re) plan':d},fase,'replan','2026-12-11'),7+i));
  assert.equal(p.w.pgPendenciasCaixaFunil({...rec,atrasados:false}).reduce((sum,l)=>sum+l.tiragem,0),1500);
});
test('Farol: tooltip e extração aplicam a mesma marca, série corrigida, material e origem', () => {
  const dif=[{}, {MARCA_FINAL:'OUTRA'}, {serie_corrigida:'3 ANO'}, {TIPO:'Outro'}];
  const p=portal(dif.map((d,i)=>row('z'+i, {MARCA_FINAL:'MARCA EXEMPLO',serie_corrigida:'2 ANO',TIPO:'Livro',
      'Impressão Final (re) plan':'2026-10-12', ...d})), ['imp']);
  const rec={fase:'imp',tipo:'grafica',grupo:'LOGPRINT',marca:'MARCA EXEMPLO',serie:'2 ANO',tipoMaterial:'LIVRO',fonte:'pcp',atrasados:true};
  const out=p.w.pgPendenciasCaixaFunil(rec);
  assert.equal(out.length,1);
  assert.match(p.w.pgTooltipAtrasosFunil(rec), /^Em atraso: 100\n/);
});

test('Principal V2: planejado de kit e entrega aparece igual no Report e no Funil', () => {
  const v2 = {ENVIO:'V2', _PG_V2_FONTE_DIRETA:true, 'TIRAGEM AGENDADA':0};
  const kitPlan = 'Formação de kit/Encaixotamento Final (re) plan';
  const a = row('coleta-sem-entrega', {...v2, [plan]:hoje, [kitPlan]:'2026-10-13'});
  const b = row('kit-e-entrega', {...v2, [plan]:'2026-10-11', [kitPlan]:'2026-10-11'});
  const c = row('sem-rota', {...v2, GRAFICA_FINAL:'SEM ROTA','GRÁFICA':'SEM ROTA',[plan]:hoje});
  const p = portal([a,b,c], ['acab','kit','col_tp','ent_tp'], {
    destino:'CD', sla:[['Fornecedor','CD JDI'],['LOGPRINT',3]]
  });
  const {w,controles} = p;
  const tab={querySelector(){return null;},querySelectorAll(){return [];}};
  const corpo={innerHTML:'',closest:()=>tab};
  const seletor={querySelectorAll(){return [];},querySelector(){return {textContent:''};}};
  controles.set('reTabelaMarcas',corpo);
  controles.set('pgReSeletoresV42',{querySelector(sel){
    if (sel==='[data-pg-re-grupos-v58]' || sel==='[data-pg-re-corte-v57]') return seletor;
    if (sel.includes('data-re-coluna')) return {checked:sel.includes('marca')};
    return null;
  }});
  w.document.querySelector=()=>tab;
  w.pgREFixarAgrupamento=()=>{};
  w.reAtivarCliquesTabela=()=>{};
  w.renderReportExecutivaCurvaSemanal=()=>{};
  w.processarReportExecutiva();
  const total=corpo.innerHTML.split('data-re-chave="TOTAL%20GERAL">')[1];
  assert.ok(total);
  for(const [id,fase] of [['kit','02 - Form. Kit'],['enttp','04 - Entrega TP']]){
    const funil=linhaIndicador(p,'MarcaPct',fase).at(-1);
    const report=[...total.matchAll(new RegExp(`<td class="re-group-${id}">(\\d+)%<\\/td>`, 'g'))][1]?.[1];
    assert.match(funil,/PLAN: 33%/);
    assert.equal(report,'33');
  }
});


test('Impressão: início vencido e fim futuro aparecem no farol, tooltip e exportação, sem alterar conclusão', () => {
  const inicio = 'Impressão Inicio (re) plan', fim = 'Impressão Final (re) plan';
  const inicioReal = 'Impressão Inicio Real', fimReal = 'Impressão Final Real.';
  const p = portal([
    row('sao-francisco', {GRAFICA_FINAL:'SAO FRANCISCO','GRÁFICA':'SAO FRANCISCO', TIRAGEM:2500, [inicio]:'2026-10-08', [fim]:'2026-10-16'}),
    row('ambos-vencidos', {TIRAGEM:100, [inicio]:'2026-10-08', [fim]:'2026-10-13'}),
    row('fim-vencido', {TIRAGEM:200,[inicio]:'2026-10-08',[inicioReal]:'2026-10-09',[fim]:'2026-10-13'}),
    row('adiantado', {TIRAGEM:20000,[inicio]:'2026-10-14',[fim]:'2026-10-16',[fimReal]:hoje}),
    row('vence-hoje', {TIRAGEM:50,[inicio]:hoje,[fim]:'2026-10-16'}),
    row('iniciado', {TIRAGEM:300,[inicio]:'2026-10-08',[inicioReal]:'2026-10-09',[fim]:'2026-10-16'}),
    row('posterior-real', {TIRAGEM:500,[inicio]:'2026-10-08',[fim]:'2026-10-13','Acbto Final Real':hoje})
  ], ['imp']);
  const ctx = {fase:'imp',tipo:'marca',grupo:'SAS',atrasados:true};
  assert.match(p.w.pgTooltipAtrasosFunil(ctx), /^Em atraso: 2800\n/);
  assert.match(p.w.pgTooltipAtrasosFunil(ctx), /SAO FRANCISCO \/ 1 ANO \/ Impressão \(Início\): 2500/);
  const itens = p.w.pgPendenciasCaixaFunil(ctx);
  assert.equal(itens.length,3);
  assert.equal(itens.find(l=>l.sku==='sao-francisco').pendencia,'Impressão (Início)');
  assert.equal(itens.find(l=>l.sku==='sao-francisco').dias,-6);
  assert.equal(itens.find(l=>l.sku==='ambos-vencidos').tiragem,100);
  assert.equal(itens.find(l=>l.sku==='fim-vencido').pendencia,'Impressão (Fim)');
  assert.match(p.controles.get('tbFunilMarcaPct').innerHTML,/text-amber-700/);
  assert.match(p.controles.get('containerFunilVisual').innerHTML,/Impressão \(86\.7%\)/);
  const id=p.w.pgCaixasFunil.push(ctx)-1;
  p.w.extrairCaixaFunil(id);
  assert.equal(p.exportados.reduce((sum,l)=>sum+l.tiragem,0),2800);
});

test('Destino Acabadora: Marca e Gráfica mostram o mesmo mapa, coleta e atraso',()=>{
  const l=row('transferencia',{CD_MAPA:'HR',CD_FINAL:'HR','CD DESTINO':'HR',TIRAGEM:100,
    'TIRAGEM COLETADA':80,'TIRAGEM AGENDADA':0,Coleta_TP:hoje,[plan]:'2026-10-13'});
  const p=portal([l],['col_mapa','col_tp'],{destino:'ACAB'});
  for(const nome of ['01 - Mapa Solicitado','02 - Coleta TP']){
    const marca=linhaIndicador(p,'MarcaPct',nome),grafica=linhaIndicador(p,'GraficaPct',nome);
    assert.equal(marca.length,2);assert.equal(grafica.length,2);
    for(const html of [...marca,...grafica])assert.match(html,/>80%<\/span>/);
  }
  const ctx={fase:'col_tp',atrasados:true};
  assert.match(p.w.pgTooltipAtrasosFunil({...ctx,tipo:'marca',grupo:'SAS'}),/^Em atraso: 20\n/);
  assert.match(p.w.pgTooltipAtrasosFunil({...ctx,tipo:'grafica',grupo:'LOGPRINT'}),/^Em atraso: 20\n/);
});
