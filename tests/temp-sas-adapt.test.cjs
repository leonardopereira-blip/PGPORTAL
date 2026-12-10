const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.join(__dirname, '..');
const contexto = vm.createContext({
  Date,
  Utilities: {
    formatDate(value, zone, format) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone === 'GMT' ? 'UTC' : zone,
        year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(new Date(value));
      const date = Object.fromEntries(parts.map(p => [p.type, p.value]));
      return format === 'dd/MM/yyyy' ? `${date.day}/${date.month}/${date.year}` : `${date.year}-${date.month}-${date.day}`;
    }
  }
});
vm.runInContext(fs.readFileSync(path.join(root, 'TempSasAdapt.js'), 'utf8'), contexto);

const hoje = '2026-10-15';
const pHeader = ['ID', 'GRÁFICA', 'UNIDADE', 'ENVIO', 'CARACTERÍSTICA DA SOLICITAÇÃO', 'SKU',
  'CD DESTINO', 'TIRAGEM', 'TIRAGEM TOTAL', 'TIRAGEM COLETADA', 'Data_Coleta_Mapa', 'Entrega_TP'];
const aHeader = ['ID', 'GRÁFICA', 'UNIDADE', 'ENVIO', 'CARACTERÍSTICA DA SOLICITAÇÃO', 'SKU',
  'CD DESTINO', 'TIRAGEM A ENTREGAR (total por CD)', 'Tiragem recebida (Total SKU)',
  'Formação de kit/Encaixotamento Final Real', 'Acbto Final Real'];
const tabela = (header, rows) => [header.slice(), ...rows.map(row => header.map(key => row[key] ?? ''))];
const pLinha = (overrides = {}) => ({
  ID: 'PCP-1', 'GRÁFICA': 'LOGPRINT', UNIDADE: 'SAS ADAPT', ENVIO: 'V1',
  'CARACTERÍSTICA DA SOLICITAÇÃO': 'PRODUÇÃO COM ACABADORA', SKU: 'SKU-1', 'CD DESTINO': 'ATHOS',
  TIRAGEM: 100, 'TIRAGEM TOTAL': 100, 'TIRAGEM COLETADA': 0, ...overrides
});
const aLinha = (overrides = {}) => ({
  ID: 'ATHOS-1', 'GRÁFICA': 'ATHOS', UNIDADE: 'SAS', ENVIO: 'V1',
  'CARACTERÍSTICA DA SOLICITAÇÃO': 'PRODUÇÃO', SKU: 'SKU-1', 'CD DESTINO': 'JUNDIAÍ - SP',
  'TIRAGEM A ENTREGAR (total por CD)': 100, 'Tiragem recebida (Total SKU)': 100, ...overrides
});
const resumo = (pcp, athos) => contexto.pgTempSasAdaptResumo_(tabela(pHeader, pcp), tabela(aHeader, athos), hoje);

function exemplo() {
  return {
    pcp: [
      pLinha({ ID: 'PCP-1', TIRAGEM: 40, 'TIRAGEM COLETADA': 150, Data_Coleta_Mapa: '12/10/2026', Entrega_TP: '14/10/2026' }),
      pLinha({ ID: 'PCP-2', TIRAGEM: 60, 'TIRAGEM TOTAL': 0 }),
      pLinha({ ID: 'PCP-3', 'GRÁFICA': 'MAXIGRAFICA' }),
      pLinha({ ID: 'PCP-4', 'GRÁFICA': 'IMOS', SKU: 'SKU-2', TIRAGEM: 50, 'TIRAGEM TOTAL': 50, 'TIRAGEM COLETADA': 20 })
    ],
    athos: [
      aLinha({ ID: 'ATHOS-1', 'TIRAGEM A ENTREGAR (total por CD)': 60, 'Tiragem recebida (Total SKU)': 170,
        'Formação de kit/Encaixotamento Final Real': '15/10/2026' }),
      aLinha({ ID: 'ATHOS-2', 'CD DESTINO': 'ITAITINGA - CE', 'TIRAGEM A ENTREGAR (total por CD)': 40,
        'Tiragem recebida (Total SKU)': 170 }),
      aLinha({ ID: 'ATHOS-3', UNIDADE: 'SAS ADAPT', SKU: 'SKU-2', 'TIRAGEM A ENTREGAR (total por CD)': 50,
        'Tiragem recebida (Total SKU)': 30, 'Formação de kit/Encaixotamento Final Real': '16/10/2026' })
    ]
  };
}

test('três indicadores usam saída das gráficas, PCP da Athos e finalização dos kits na Athos', () => {
  const { pcp, athos } = exemplo();
  const r = resumo(pcp, athos);
  assert.equal(r.pcpTotal, 250);
  assert.equal(r.saiuGraficas, 120);
  assert.equal(r.saiuGraficasBruto, 170);
  assert.equal(r.totalAthos, 150);
  assert.equal(r.recebidoAthos, 200);
  assert.equal(r.recebidoAthosReconhecido, 130);
  assert.equal(r.produzidoAthos, 60);
  assert.equal(r.coletadoAthos, 0, 'BP finalizado não prova coleta no Mapa de Saída');
  assert.deepEqual(Array.from(r.expedicoesAthos, x => [x.destino,x.total,x.coletado]),
    [['CD JDI',110,0],['CD FOR',40,0]]);
  assert.equal(r.producaoApontada, true);
  const logprint = r.graficas.find(x => x.nome === 'LOGPRINT');
  assert.equal(logprint.total, 100);
  assert.equal(logprint.saiu, 100);
  assert.equal(logprint.saiuBruto, 150);
  assert.equal(logprint.excedente, 50);
  assert.equal(r.linhasGraficas.length, 4);
  assert.equal(r.linhasAthos.length, 3);
  assert.equal(r.linhasGraficas[0].linha, 2);
  assert.equal(r.linhasGraficas[0].id, 'PCP-1');
  assert.equal(r.linhasGraficas[0].tiragemRaw, 40);
  assert.equal(r.linhasGraficas[0].dataColeta, '12/10/2026');
  assert.equal(r.linhasAthos[0].id, 'ATHOS-1');
  assert.equal(r.linhasAthos[0].produzido, 60);
});

test('excedente não cobre pendências de outra gráfica ou outro destino do mesmo SKU', () => {
  const pcp = [
    pLinha({ ID: '1', 'TIRAGEM TOTAL': 40, 'TIRAGEM COLETADA': 250 }),
    pLinha({ ID: '2', 'TIRAGEM TOTAL': 60 }),
    pLinha({ ID: '3', 'CD DESTINO': 'ACABADORA - ATHOS' }),
    pLinha({ ID: '4', 'GRÁFICA': 'MAXIGRAFICA' }),
    pLinha({ ID: '5', SKU: 'SKU-2' })
  ];
  const r = resumo(pcp, []);
  assert.equal(r.pcpTotal, 400, 'BA soma as parcelas de total, sem trocar por TIRAGEM ou máximo');
  assert.equal(r.saiuGraficas, 100, 'AZ excedente é limitado à operação de origem');
  assert.equal(r.saiuGraficasBruto, 250);
  assert.equal(r.graficas.find(x => x.nome === 'LOGPRINT').saiu, 100);
  assert.equal(r.graficas.find(x => x.nome === 'MAXIGRAFICA').saiu, 0);
  assert.equal(r.linhasGraficas.reduce((n, x) => n + x.saiuReconhecido, 0), r.saiuGraficas,
    'a auditoria alocada por linha reconcilia com o indicador');
});

test('Athos aceita SAS apenas para SKUs de origem SAS Adapt V1 e exclui outros escopos', () => {
  const pcp = [pLinha(),
    pLinha({ SKU: 'CANCELADO', 'CARACTERÍSTICA DA SOLICITAÇÃO': 'Cancelado' }),
    pLinha({ SKU: 'REENTRADA', 'CARACTERÍSTICA DA SOLICITAÇÃO': 'Reentrada' }),
    pLinha({ SKU: 'OUTRO-ENVIO', ENVIO: 'V2' }),
    pLinha({ SKU: 'OUTRO-DESTINO', 'CD DESTINO': 'CD JDI' }),
    pLinha({ SKU: 'OUTRA-UNIDADE', UNIDADE: 'SAS' })];
  const athos = [aLinha({ ID: 'VALIDO-SAS' }), aLinha({ ID: 'VALIDO-ADAPT', UNIDADE: 'SAS ADAPT' }),
    aLinha({ ID: 'OUTRO-SKU', SKU: 'SEM-ORIGEM' }),
    aLinha({ ID: 'CANCELADO', 'CARACTERÍSTICA DA SOLICITAÇÃO': 'Cancelado' }),
    aLinha({ ID: 'REENTRADA', 'CARACTERÍSTICA DA SOLICITAÇÃO': 'Reentrada' }),
    aLinha({ ID: 'OUTRA-GRAFICA', 'GRÁFICA': 'LOGPRINT' }),
    aLinha({ ID: 'OUTRO-ENVIO', ENVIO: 'V2' }),
    aLinha({ ID: 'OUTRA-UNIDADE', UNIDADE: 'SAE' })];
  const r = resumo(pcp, athos);
  assert.equal(r.pcpTotal, 100);
  assert.equal(r.totalAthos, 200);
  assert.deepEqual(Array.from(r.linhasGraficas, x => x.sku), ['SKU-1']);
  assert.deepEqual(Array.from(r.linhasAthos, x => x.id).sort(), ['VALIDO-ADAPT', 'VALIDO-SAS']);
});

test('tiragem total da operação vem só da Athos V1 no PCP Acabadoras, mesmo com UNIDADE SAS', () => {
  const campos = ['GRÁFICA','UNIDADE','ENVIO','CARACTERÍSTICA DA SOLICITAÇÃO',
    'SKU','TIRAGEM A ENTREGAR (total por CD)'];
  const linhas = tabela(campos, [
    {'GRÁFICA':'ATHOS',UNIDADE:'SAS',ENVIO:'V1',SKU:'SKU-SAS',
      'TIRAGEM A ENTREGAR (total por CD)':100},
    {'GRÁFICA':'ATHOS',UNIDADE:'SAS ADAPT',ENVIO:'V1',SKU:'SKU-ADAPT',
      'TIRAGEM A ENTREGAR (total por CD)':200},
    {'GRÁFICA':'ATHOS',UNIDADE:'SAS',ENVIO:'V1',SKU:'SKU-SAS',
      'CARACTERÍSTICA DA SOLICITAÇÃO':'Cancelado','TIRAGEM A ENTREGAR (total por CD)':500},
    {'GRÁFICA':'LOGPRINT',UNIDADE:'SAS ADAPT',ENVIO:'V1',SKU:'OUTRO',
      'TIRAGEM A ENTREGAR (total por CD)':900},
    {'GRÁFICA':'ATHOS',UNIDADE:'SAS',ENVIO:'V2',SKU:'V2',
      'TIRAGEM A ENTREGAR (total por CD)':800}
  ]);
  const r = contexto.pgTempSasAdaptTiragemAcabadoras_(linhas);
  assert.equal(r.total, 300);
  assert.deepEqual(Array.from(r.skus), ['SKU-SAS','SKU-ADAPT']);
});

test('Coleta TP e Entrega TP são independentes; Previsão não é substituída pelo Mapa', () => {
  const k = (sku,kit) => JSON.stringify([sku,kit]);
  const saidas = [
    {sku:'SKU-1',kit:'KIT-A',destino:'CD JDI',codigoMapa:'MAP-1',tiragem:80,coletado:70,
      dataColeta:'',dataEntrega:'2026-11-09'},
    {sku:'SKU-1',kit:'KIT-B',destino:'CD JDI',codigoMapa:'MAP-2',tiragem:50,coletado:45,
      dataColeta:'2026-11-09',dataEntrega:''},
    {sku:'SKU-OUTRO',kit:'KIT-A',destino:'CD JDI',codigoMapa:'MAP-3',tiragem:999,coletado:999,
      dataColeta:'2026-11-09',dataEntrega:'2026-11-09'}
  ];
  const r = contexto.pgTempSasAdaptSaidaPorSkuCD_(saidas, {
    previsoesPorCD:{'CD JDI':{[k('SKU-1','KIT-A')]:100,[k('SKU-1','KIT-B')]:60,
      [k('SKU-1','KIT-NÃO-É-ADAPT')]:999}},
    porCD:{'CD JDI':{[k('SKU-1','KIT-A')]:20,[k('SKU-1','KIT-B')]:15}},
    indisponiveis:[]
  }, ['SKU-1']);
  assert.deepEqual(Array.from(r.athosPorSku, x => [x.kit,x.total,x.mapaSolicitado,x.coletado,x.entregue,x.internalizado]), [
    ['KIT-A',100,80,0,70,20],['KIT-B',60,50,45,0,15]
  ]);
  assert.equal(r.mapaSolicitado, 130);
  assert.equal(r.coletadoAthos, 45);
  assert.equal(r.entregueAthos, 70);
  assert.equal(r.expedicoesAthos[0].total, 160);
  assert.equal(r.internalizadoAthos, 35);
});

test('recebido é um único total por SKU, limitado ao seu próprio PCP para o saldo programado', () => {
  const r = resumo([pLinha(), pLinha({ SKU: 'SKU-2' })], [
    aLinha({ 'TIRAGEM A ENTREGAR (total por CD)': 60, 'Tiragem recebida (Total SKU)': 170 }),
    aLinha({ ID: '2', 'CD DESTINO': 'ITAITINGA - CE', 'TIRAGEM A ENTREGAR (total por CD)': 40,
      'Tiragem recebida (Total SKU)': 150 }),
    aLinha({ ID: '3', SKU: 'SKU-2', 'Tiragem recebida (Total SKU)': 30 })
  ]);
  assert.equal(r.totalAthos, 200);
  assert.equal(r.recebidoAthos, 200, 'BB usa máximo por SKU e não soma repetições nos CDs');
  assert.equal(r.recebidoAthosReconhecido, 130, 'excedente de SKU-1 não supre SKU-2');
  const s1 = r.athosPorSku.find(x => x.sku === 'SKU-1');
  const s2 = r.athosPorSku.find(x => x.sku === 'SKU-2');
  assert.equal(s1.total, 100);
  assert.equal(s1.recebido, 170);
  assert.equal(s1.recebidoReconhecido, 100);
  assert.equal(s2.recebidoReconhecido, 30);
  assert.equal(r.totalAthos - r.recebidoAthosReconhecido, 70);
  assert.deepEqual(Array.from(r.linhasAthos, x => x.recebidoRaw), [170, 150, 30],
    'a auditoria mantém cada BB original, inclusive a divergência entre CDs');
  assert.equal(r.linhasAthos.reduce((n, x) => n + x.recebido, 0), r.recebidoAthos);
  assert.equal(r.linhasAthos.reduce((n, x) => n + x.recebidoReconhecido, 0), r.recebidoAthosReconhecido);
});

test('produzido exige BP final válido até hoje; recebimento, coleta e acabamento isolado não finalizam kit', () => {
  const serial = Date.UTC(2026, 9, 14) / 86400000 + 25569;
  const datas = ['15/10/2026', '2026-10-14', serial, new Date('2026-10-15T03:00:00Z'),
    '16/10/2026', '31/02/2026', 'texto inválido', ''];
  const athos = datas.map((data, i) => aLinha({
    ID: `FINAL-${i}`, 'TIRAGEM A ENTREGAR (total por CD)': 10,
    'Formação de kit/Encaixotamento Final Real': data, 'Acbto Final Real': '10/10/2026',
    'Tiragem recebida (Total SKU)': 80, Data_Coleta_Mapa: '10/10/2026', Entrega_TP: '12/10/2026'
  }));
  const r = resumo([pLinha()], athos);
  assert.equal(r.totalAthos, 80);
  assert.equal(r.produzidoAthos, 40);
  assert.equal(r.producaoApontada, true);
  assert.deepEqual(Array.from(r.linhasAthos, x => x.produzido), [10, 10, 10, 10, 0, 0, 0, 0]);
  const semFinal = resumo([pLinha()], athos.slice(4));
  assert.equal(semFinal.produzidoAthos, 0);
  assert.equal(semFinal.producaoApontada, false);
  assert.ok(Array.from(semFinal.athosPorSku).every(x => x.producaoApontada === false));
});

test('saída original ATHOS para CDs comprova finalização sem BP, sem duplicar mapa ou compensar outro CD', () => {
  const pcp = [pLinha()];
  const athos = [
    aLinha({ ID: 'JDI', 'CD DESTINO': 'JUNDIAÍ - SP', 'TIRAGEM A ENTREGAR (total por CD)': 60 }),
    aLinha({ ID: 'FOR', 'CD DESTINO': 'ITAITINGA - CE', 'TIRAGEM A ENTREGAR (total por CD)': 40 })
  ];
  const saidas = [
    { sku: 'SKU-1', destino: 'CD JDI', codigoMapa: 'MP-1', coletado: 35 },
    { sku: 'SKU-1', destino: 'JUNDIAÍ - SP', codigoMapa: 'MP-1', coletado: 35 },
    { sku: 'SKU-1', destino: 'CD JDI', codigoMapa: 'MP-3', coletado: 8 },
    { sku: 'SKU-1', destino: 'FORTALEZA', codigoMapa: 'MP-2', coletado: 20 },
    { sku: 'SKU-2', destino: 'JUNDIAÍ - SP', codigoMapa: 'MP-4', coletado: 100 }
  ];
  const r = contexto.pgTempSasAdaptResumo_(tabela(pHeader, pcp), tabela(aHeader, athos), hoje, saidas);
  assert.equal(r.produzidoAthos, 63);
  assert.equal(r.coletadoAthos, 63);
  assert.deepEqual(Array.from(r.expedicoesAthos, x => [x.destino,x.total,x.coletado]),
    [['CD JDI',60,43],['CD FOR',40,20]]);
  assert.deepEqual(Array.from(r.athosPorSku, x => [x.sku,x.coletado]), [['SKU-1',63]]);
  assert.equal(r.producaoApontada, true);
  assert.deepEqual(Array.from(r.linhasAthos, x => x.saidaMapa), [43, 20]);
  assert.deepEqual(Array.from(r.linhasAthos, x => x.produzido), [43, 20]);
  assert.equal(r.linhasAthos[0].statusFinalizacao, 'Saída Athos para CD confirmada');
  // BP já finalizado e Mapa de Saída não são somados na mesma linha.
  athos[0]['Formação de kit/Encaixotamento Final Real'] = '15/10/2026';
  const comBP = contexto.pgTempSasAdaptResumo_(tabela(pHeader, pcp), tabela(aHeader, athos), hoje, saidas);
  assert.equal(comBP.produzidoAthos, 80);
  assert.equal(comBP.coletadoAthos, 63, 'BP não soma nem antecipa coleta');
  assert.deepEqual(Array.from(comBP.linhasAthos, x => x.coletado), [43,20]);
});

test('colunas de total e finalização são obrigatórias e não viram números silenciosamente errados', () => {
  const { pcp, athos } = exemplo();
  const p = tabela(pHeader, pcp), a = tabela(aHeader, athos);
  p[0][pHeader.indexOf('TIRAGEM TOTAL')] = 'OUTRA COLUNA';
  assert.throws(() => contexto.pgTempSasAdaptResumo_(p, a, hoje), /TIRAGEM TOTAL/);
  const aSemFinal = tabela(aHeader, athos);
  aSemFinal[0][aHeader.indexOf('Formação de kit/Encaixotamento Final Real')] = 'OUTRA COLUNA';
  assert.throws(() => contexto.pgTempSasAdaptResumo_(tabela(pHeader, pcp), aSemFinal, hoje), /Final Real/i);
  assert.throws(() => contexto.pgTempSasAdaptResumo_(tabela(pHeader, pcp), a, 'data inválida'), /data|hoje/i);
});

test('endpoint usa PCP para gráficas e Mapa original mais fontes do CD para entregas', () => {
  const p = tabela(['COLUNA EXTRA', ...pHeader].reverse(), [
    pLinha({ ID: 'PCP-LINHA-3', TIRAGEM: 999, 'TIRAGEM COLETADA': 25 }),
    pLinha({ ID: 'PCP-LINHA-4', SKU: 'SKU-2', 'TIRAGEM TOTAL': 50, 'TIRAGEM COLETADA': 10 })
  ]);
  p.splice(1, 0, []);
  const mapaLinha = Array(50).fill('');
  mapaLinha[1] = 'CD ERRADO PCP'; // B: nao usar
  mapaLinha[2] = 'ATHOS'; // C: GRÁFICA PCP é a única coluna PCP usada
  mapaLinha[4] = 'MP-ATHOS-SKU-2'; // E: codigo mapa
  mapaLinha[6] = 'JUNDIAÍ - SP'; // G: CD ORIGINAL
  mapaLinha[7] = 'V1'; // H: envio original
  mapaLinha[10] = 'K-1'; // K: KIT original
  mapaLinha[11] = 'SKU-2'; // L: SKU original
  mapaLinha[13] = 'LOGPRINT'; // N: gráfica original, não deve ser usada
  mapaLinha[14] = 45; // O: TIRAGEM original
  mapaLinha[39] = 20; // AN: Volume Coletado
  mapaLinha[45] = '14/10/2026'; // AT: Coleta TP
  mapaLinha[46] = '15/10/2026'; // AU: Entrega TP
  mapaLinha[49] = 'V1'; // AX: envio normalizado
  const semColeta = mapaLinha.slice();
  semColeta[4] = 'MP-ATHOS-FOR';
  semColeta[6] = 'ITAITINGA - CE';
  semColeta[10] = 'K-2';
  semColeta[14] = 30;
  semColeta[39] = 0;
  const outraGrafica = mapaLinha.slice();
  outraGrafica[2] = 'LOGPRINT'; outraGrafica[13] = 'ATHOS';
  const outroEnvio = mapaLinha.slice();
  outroEnvio[7] = 'V2';
  const semCDOriginal = mapaLinha.slice();
  semCDOriginal[1] = 'CD JDI'; semCDOriginal[6] = '';
  const mapa = [Array.from({length: 50}, (_, i) => 'COLUNA ' + i), mapaLinha, semColeta,
    outraGrafica, outroEnvio, semCDOriginal];
  const acab = tabela(['GRÁFICA','UNIDADE','ENVIO','CARACTERÍSTICA DA SOLICITAÇÃO',
    'SKU','TIRAGEM A ENTREGAR (total por CD)'], [
    { 'GRÁFICA':'ATHOS', UNIDADE:'SAS', ENVIO:'V1', SKU:'SKU-2',
      'CARACTERÍSTICA DA SOLICITAÇÃO':'PRODUÇÃO', 'TIRAGEM A ENTREGAR (total por CD)':50 },
    { 'GRÁFICA':'ATHOS', UNIDADE:'SAS ADAPT', ENVIO:'V1', SKU:'SKU-1',
      'CARACTERÍSTICA DA SOLICITAÇÃO':'PRODUÇÃO', 'TIRAGEM A ENTREGAR (total por CD)':100 }
  ]);
  const sheets = { PCP: p, PCP_ACABADORAS: acab, 'MAPA DE SAÍDA': mapa };
  const fontes = {
    'planilha-teste': sheets,
    '1qyRgj1_hdiJDo1zEu21vMSioeZe_i-emmnCPV4FMErk': {
      'SAS V1 27': [['Cód Kit', 'Cód Item', 'Previsão', 'Recebido'],
        ['K-1', 'SKU-2', 30, 3], [], ['K-1', 'SKU-2', 15, 7],
        ['K-OUTRO', 'SKU-2', 888, 888], ['K-1', 'SKU-NÃO-ENVIADO', 999, 999]]
    },
    '1nCVxwkQw_loqHCGahYoTa-8ZyFy42gXg7hC2MliUoHM': {
      'SAS V1 27': [['Cód Kit', 'Cód Item', 'Previsão', 'Recebido'],
        ['K-2', 'SKU-2', 30, 90], ['K-1', 'SKU-2', 15, 4]],
      'TIRAGEM ADAPT SAS': [['1. ID_Código SKU', 'TIRAGEM RECEBIDA', '1. ID_Código Kit', '15. DES_CD envio'],
        [' sku-2 ', 12, ' k-2 ', 'CITA'], [], ['SKU-2', 12, 'K-2', 'CITA'],
        ['SKU-2', 999, 'OUTRO-KIT', 'CITA'], ['SKU-2', 999, 'K-2', 'CD JDI']]
    }
  };
  const sourceRequests = [], headers = [], batches = [];
  const FixedDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-10-15T15:00:00Z'])); }
  };
  const api = vm.createContext({
    Date: FixedDate, Utilities: contexto.Utilities,
    pgFonteExternaCache_(names) { sourceRequests.push(Array.from(names)); return 'planilha-teste'; },
    pgMetadadosPlanilhaCache_(id) {
      return { id, nomes: Object.keys(fontes[id]), abas: Object.entries(fontes[id]).map(([title, rows]) => ({
        title, gridProperties: { rowCount: 12, columnCount: rows[0].length }
      })) };
    },
    Sheets: { Spreadsheets: { get(id, options) {
      assert.deepEqual(Array.from(options.ranges), ['A','C','P','R'].map(c => "'SAS V1 27'!" + c + ':' + c));
      const rows = fontes[id]['SAS V1 27'];
      return {sheets: [{data: [0,2,15,17].map((startColumn,i) => ({
        startColumn, rowData: rows.map(row => ({values: row[i] == null ? [] : [{
          effectiveValue: typeof row[i] === 'number' ? {numberValue: row[i]} : {stringValue: row[i]}
        }]}))
      }))}]};
    }, Values: {
      get(id, range, options) {
        const match = /^'([^']+)'!A1:([A-Z]+)1$/.exec(range);
        assert.ok(match, range);
        assert.equal(options.dateTimeRenderOption, 'SERIAL_NUMBER');
        headers.push(match[1]);
        return { values: [fontes[id][match[1]][0]] };
      },
      batchGet(id, options) {
        assert.equal(options.valueRenderOption, 'UNFORMATTED_VALUE');
        batches.push(Array.from(options.ranges));
        return { valueRanges: options.ranges.map(range => {
          const match = /^'([^']+)'!([A-Z]+)([12]):\2(\d+)$/.exec(range);
          assert.ok(match, range);
          const column = Array.from(match[2]).reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1;
          const values = fontes[id][match[1]].slice(Number(match[3]) - 1)
            .map(row => row[column] == null || row[column] === '' ? [] : [row[column]]);
          while (values.length && !values.at(-1).length) values.pop();
          return { values };
        }) };
      }
    } } }
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'TempSasAdapt.js'), 'utf8'), api);
  // O complemento APP/TP tem teste próprio; esta fixture é exclusiva do mapa legado.
  api.pgTempSasAdaptComplementarAppTP_ = rows => rows;
  api.pgTempSasAdaptLerJanelas_ = () => [{ id: '1', titulo: 'Janela 1', valores: [
    ['Pedido', 'Cod Kit', 'Componente', 'CD', '', '', '', '', '', '', 'Qtde'],
    ['P-JDI', 'K-1', 'SKU-2', 'Jundiaí - SP', '', '', '', '', '', '', 45],
    ['P-FOR', 'K-2', 'SKU-2', 'Fortaleza - CE', '', '', '', '', '', '', 30]
  ] }];
  const r = api.pgTempSasAdaptCalcular_();
  assert.deepEqual(sourceRequests, [['PCP'], ['PCP_ACABADORAS'],
    ['MAPA DE SAÍDA','MAPA DE SAIDA','MAPA DE SAIDA ']]);
  assert.deepEqual(headers, ['PCP', 'PCP_ACABADORAS', 'SAS V1 27', 'TIRAGEM ADAPT SAS']);
  assert.equal(batches.length, 5);
  assert.equal(batches[0].length, pHeader.length);
  assert.deepEqual(batches[2], ['C','E','G','H','K','L','O','AN','AT','AU','U','W'].map(c => "'MAPA DE SAÍDA'!" + c + "2:" + c + "12"));
  assert.equal(r.pcpTotal, 150);
  assert.equal(r.saiuGraficas, 35);
  assert.equal(r.mapaSolicitado, 75, 'mapa solicitado soma O inclusive quando AN está zerada');
  assert.equal('recebidoAthos' in r, false);
  assert.equal('produzidoAthos' in r, false);
  assert.equal(r.coletadoAthos, 20, 'AN precisa da data Coleta TP');
  assert.equal(r.entregueAthos, 20, 'AN precisa da data Entrega TP');
  assert.deepEqual(Array.from(r.expedicoesAthos, x => [x.destino,x.total,x.mapaSolicitado,x.coletado,x.entregue,x.internalizado]),
    [['CD FOR',30,30,0,0,12], ['CD JDI',45,45,20,20,10]]);
  assert.equal(r.internalizadoAthos, 22);
  assert.deepEqual(Array.from(r.internalizacaoIndisponivel), []);
  assert.equal(r.internalizacaoSemCorrespondencia, 0);
  assert.deepEqual(Array.from(r.athosPorSku, x => [x.kit,x.sku,x.destino,x.total,x.mapaSolicitado,x.coletado,x.entregue,x.internalizado]),
    [['K-2','SKU-2','CD FOR',30,30,0,0,12], ['K-1','SKU-2','CD JDI',45,45,20,20,10]]);
  assert.deepEqual(Array.from(r.linhasGraficas, row => row.linha), [3, 4]);
  assert.equal('linhasAthos' in r, false);
  assert.equal(r.dataReferencia, hoje);
  assert.match(r.atualizadoEm, /^2026-10-15T/);
});

test('mapa Athos separa kits no mesmo SKU e CD e conserva os volumes e os totais', () => {
  const entrada = [
    {sku:'SKU-1', destino:'CD JDI', kit:'K-1', codigoMapa:'MP-1', tiragem:10, coletado:8, dataColeta:'2026-10-14'},
    {sku:'SKU-1', destino:'Jundiaí - SP', kit:'K-1', codigoMapa:'MP-1', tiragem:9, coletado:12, dataColeta:'2026-10-14', dataEntrega:'2026-10-15'},
    {sku:'SKU-1', destino:'CD JDI', kit:'K-2', codigoMapa:'MP-1', tiragem:4, coletado:5, dataColeta:'2026-10-14'},
    {sku:'SKU-1', destino:'CD JDI', kit:'K-1', codigoMapa:'MP-4', tiragem:3, coletado:2, dataColeta:'2026-10-14'},
    {sku:'SKU-1', destino:'CD FOR', kit:'K-1', codigoMapa:'MP-1', tiragem:4, coletado:0},
    {sku:'SKU-2', destino:'CD JDI', kit:'K-2', codigoMapa:'MP-2', tiragem:2, coletado:0},
    {sku:'SKU-1', destino:'CD RP', kit:'K-1', codigoMapa:'MP-3', tiragem:30, coletado:20}
  ];
  const vinculo = (sku, kit) => JSON.stringify([sku, kit]);
  const jdi = {
    [vinculo('SKU-1', 'K-1')]: 7,
    [vinculo('SKU-1', 'K-OUTRO')]: 99,
    [vinculo('SKU-2', 'K-2')]: 0
  };
  const previsoes = {[vinculo('SKU-1','K-1')]:13,[vinculo('SKU-1','K-2')]:4,[vinculo('SKU-2','K-2')]:2};
  const r = contexto.pgTempSasAdaptSaidaPorSkuCD_(entrada,
    {porCD:{'CD JDI':jdi},previsoesPorCD:{'CD JDI':previsoes}, indisponiveis:['CD FOR']});
  assert.deepEqual(Array.from(r.athosPorSku, x => [x.kit,x.sku,x.destino,x.total,x.mapaSolicitado,x.coletado,x.entregue,x.internalizado]), [
    ['K-1','SKU-1','CD FOR',null,4,0,0,null], ['K-1','SKU-1','CD JDI',13,13,14,12,7],
    ['K-2','SKU-1','CD JDI',4,4,5,0,null],
    ['K-2','SKU-2','CD JDI',2,2,0,0,0]
  ]);
  assert.deepEqual(Array.from(r.expedicoesAthos, x => [x.destino,x.total,x.mapaSolicitado,x.coletado,x.entregue,x.internalizado]),
    [['CD JDI',19,19,19,12,7], ['CD FOR',0,4,0,0,null]]);
  assert.equal(r.mapaSolicitado, 23);
  assert.equal(r.coletadoAthos, 19);
  assert.equal(r.entregueAthos, 12);
  assert.equal(r.internalizadoAthos, null);
  assert.deepEqual(Array.from(r.internalizacaoIndisponivel), ['CD FOR']);
  assert.equal(r.internalizacaoSemCorrespondencia, 1, 'falha da fonte de FOR não entra nas correspondências ausentes');

  const legivel = contexto.pgTempSasAdaptSaidaPorSkuCD_(entrada, {
    porCD:{'CD JDI':jdi, 'CD FOR':{[vinculo('SKU-1', 'K-OUTRO')]:99}},
    previsoesPorCD:{'CD JDI':previsoes, 'CD FOR':{}}, indisponiveis:[]
  });
  assert.equal(legivel.internalizacaoSemCorrespondencia, 2);
  assert.equal(legivel.expedicoesAthos.find(cd => cd.destino === 'CD FOR').internalizado, null);
  assert.equal(legivel.internalizadoAthos, 7, 'CD legível sem correspondências não esconde os valores confirmados');
});

function fontesInternalizacao({ falharFortaleza = false } = {}) {
  const jdi = '1qyRgj1_hdiJDo1zEu21vMSioeZe_i-emmnCPV4FMErk';
  const forId = '1nCVxwkQw_loqHCGahYoTa-8ZyFy42gXg7hC2MliUoHM';
  const legados = {
    [jdi]: [['Cód Kit', 'Cód Item', 'Previsão', 'Recebido'],
      ['KIT-A', 'SKU-1', 40, 3], ['KIT-A', 'SKU-1', 60, 7], ['KIT-B', 'SKU-1', 20, 5]],
    [forId]: [['Cód Kit', 'Cód Item', 'Previsão', 'Recebido'],
      ['KIT-A', 'SKU-1', 40, 90], ['KIT-A', 'SKU-1', 60, 80],
      ['KIT-B', 'SKU-1', 20, 70], ['KIT-A', 'SKU-2', 30, 60],
      ['KIT-ZERO', 'SKU-1', 10, 50], ['KIT-SEM-NOVO', 'SKU-1', 10, 40]]
  };
  const adapt = [['1. ID_Código Kit', '1. ID_Código SKU', 'TIRAGEM RECEBIDA', '15. DES_CD envio'],
    [' kít-a ', ' sku-1 ', '12', ' cita '], [], ['KIT-A', 'SKU-1', 12, 'CITA'],
    ['KIT-A', 'SKU-1', 15, 'Fortaleza - CE'], ['KIT-B', 'SKU-1', 7, 'CD FOR'],
    ['KIT-A', 'SKU-2', 8, 'CITA'], ['KIT-ZERO', 'SKU-1', 0, 'CITA'],
    ['', 'SKU-1', 999, 'CITA'], ['KIT-A', '', 999, 'CITA'],
    ['KIT-A', 'SKU-1', 999, 'CD JDI'], ['KIT-A', 'SKU-1', 999, 'CD RP'],
    ['KIT-A', 'SKU-1', 999, '']];
  const antes = JSON.stringify({ legados, adapt });
  const chamadas = [], avisos = [];
  const api = vm.createContext({ Date, console: { warn: (...args) => avisos.push(args.join(' ')) } });
  vm.runInContext(fs.readFileSync(path.join(root, 'TempSasAdapt.js'), 'utf8'), api);
  api.pgTempSasAdaptLerColunas_ = (aba, campos, id) => {
    chamadas.push({ aba, campos: Array.from(campos), id });
    if (aba === 'SAS V1 27') {
      assert.deepEqual(Array.from(campos), ['Cód Kit', 'Cód Item', 'Previsão', 'Recebido']);
      assert.ok(legados[id], 'fonte legada tem o mesmo ID de cada CD');
      return legados[id];
    }
    assert.equal(aba, 'TIRAGEM ADAPT SAS', 'Fortaleza usa o nome exato da aba');
    assert.equal(id, forId, 'a nova fonte não é consultada em Jundiaí');
    assert.deepEqual(Array.from(campos), ['1. ID_Código Kit', '1. ID_Código SKU', 'TIRAGEM RECEBIDA', '15. DES_CD envio']);
    if (falharFortaleza) throw new Error('Fonte Adapt indisponível');
    return adapt;
  };
  const dados = api.pgTempSasAdaptLerInternalizado_();
  assert.equal(JSON.stringify({ legados, adapt }), antes, 'o leitor não modifica as fontes');
  return { api, dados, chamadas, avisos };
}

test('somente internalização FOR muda para Adapt; JDI e previsões permanecem iguais', () => {
  const { api, dados, chamadas } = fontesInternalizacao();
  const chave = (sku, kit) => JSON.stringify([sku, kit]);
  const ka = chave('SKU-1', 'KIT-A'), kb = chave('SKU-1', 'KIT-B');
  assert.deepEqual(JSON.parse(JSON.stringify(dados.previsoesPorCD)), {
    'CD JDI': { [ka]: 100, [kb]: 20 },
    'CD FOR': { [ka]: 100, [kb]: 20, [chave('SKU-2', 'KIT-A')]: 30,
      [chave('SKU-1', 'KIT-ZERO')]: 10, [chave('SKU-1', 'KIT-SEM-NOVO')]: 10 }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(dados.porCD['CD JDI'])), { [ka]: 10, [kb]: 5 },
    'JDI continua somando suas parcelas legadas');
  assert.deepEqual(JSON.parse(JSON.stringify(dados.porCD['CD FOR'])), {
    [ka]: 15, [kb]: 7, [chave('SKU-2', 'KIT-A')]: 8, [chave('SKU-1', 'KIT-ZERO')]: 0
  }, 'normaliza SKU e KIT e não soma repetições do mesmo total recebido');
  assert.deepEqual(Array.from(dados.indisponiveis), []);
  assert.equal(chamadas.filter(c => c.aba === 'TIRAGEM ADAPT SAS').length, 1);

  const mapas = [
    { sku: 'SKU-1', kit: 'KIT-A', destino: 'CD FOR', codigoMapa: 'MP-1', tiragem: 40,
      coletado: 30, dataColeta: '2026-10-01', dataEntrega: '2026-10-02' },
    { sku: 'SKU-1', kit: 'KIT-A', destino: 'CD FOR', codigoMapa: 'MP-1', tiragem: 40,
      coletado: 30, dataColeta: '2026-10-01', dataEntrega: '2026-10-02' },
    { sku: 'SKU-1', kit: 'KIT-A', destino: 'CD FOR', codigoMapa: 'MP-2', tiragem: 60,
      coletado: 20, dataColeta: '2026-10-03' },
    { sku: 'SKU-1', kit: 'KIT-A', destino: 'CD JDI', codigoMapa: 'MP-3', tiragem: 100,
      coletado: 50, dataColeta: '2026-10-01', dataEntrega: '2026-10-02' },
    { sku: 'SKU-1', kit: 'KIT-ZERO', destino: 'CD FOR', codigoMapa: 'MP-4', tiragem: 10 },
    { sku: 'SKU-1', kit: 'KIT-SEM-NOVO', destino: 'CD FOR', codigoMapa: 'MP-5', tiragem: 10 }
  ];
  const legado = { porCD: { 'CD JDI': dados.porCD['CD JDI'], 'CD FOR': {
    [ka]: 170, [kb]: 70, [chave('SKU-2', 'KIT-A')]: 60,
    [chave('SKU-1', 'KIT-ZERO')]: 50, [chave('SKU-1', 'KIT-SEM-NOVO')]: 40
  } }, previsoesPorCD: dados.previsoesPorCD, indisponiveis: [] };
  const antes = api.pgTempSasAdaptSaidaPorSkuCD_(mapas, legado);
  const depois = api.pgTempSasAdaptSaidaPorSkuCD_(mapas, dados);
  assert.deepEqual(JSON.parse(JSON.stringify(depois.athosPorSku.filter(x => x.destino === 'CD JDI'))),
    JSON.parse(JSON.stringify(antes.athosPorSku.filter(x => x.destino === 'CD JDI'))));
  const semInternalizado = rows => Array.from(rows, ({ internalizado, ...row }) => row);
  assert.deepEqual(semInternalizado(depois.athosPorSku), semInternalizado(antes.athosPorSku),
    'tiragens, vínculos e etapas de mapa, coleta e entrega não mudam');
  assert.deepEqual(semInternalizado(depois.expedicoesAthos), semInternalizado(antes.expedicoesAthos));
  assert.equal(depois.mapaSolicitado, antes.mapaSolicitado);
  assert.equal(depois.coletadoAthos, antes.coletadoAthos);
  assert.equal(depois.entregueAthos, antes.entregueAthos);
  const forA = depois.athosPorSku.find(x => x.destino === 'CD FOR' && x.kit === 'KIT-A');
  assert.equal(forA.internalizado, 15, 'dois mapas e uma repetição não multiplicam recebido');
  assert.equal(depois.athosPorSku.find(x => x.kit === 'KIT-ZERO').internalizado, 0);
  assert.equal(depois.athosPorSku.find(x => x.kit === 'KIT-SEM-NOVO').internalizado, null,
    'ausência na nova fonte não recupera silenciosamente o recebido antigo');
});

test('falha na nova fonte de Fortaleza mantém Jundiaí e não usa recebido legado FOR', () => {
  const { api, dados, avisos } = fontesInternalizacao({ falharFortaleza: true });
  const ka = JSON.stringify(['SKU-1', 'KIT-A']);
  assert.deepEqual(Array.from(dados.indisponiveis), ['CD FOR']);
  assert.equal(dados.porCD['CD JDI'][ka], 10);
  assert.equal(dados.porCD['CD FOR'], undefined);
  assert.equal(dados.previsoesPorCD['CD JDI'][ka], 100);
  assert.equal(dados.previsoesPorCD['CD FOR'][ka], 100, 'previsão independente permanece disponível');
  assert.ok(avisos.some(x => x.includes('CD FOR')));
  const r = api.pgTempSasAdaptSaidaPorSkuCD_(['CD JDI', 'CD FOR'].map(destino => ({
    destino, sku: 'SKU-1', kit: 'KIT-A', codigoMapa: 'MP-1', tiragem: 100,
    coletado: 50, dataColeta: '2026-10-01', dataEntrega: '2026-10-02'
  })), dados);
  assert.deepEqual(Array.from(r.athosPorSku, x => [x.destino, x.total, x.internalizado]),
    [['CD FOR', 100, null], ['CD JDI', 100, 10]]);
  assert.equal(r.internalizadoAthos, null);
  assert.equal(r.mapaSolicitado, 200);
  assert.equal(r.coletadoAthos, 100);
  assert.equal(r.entregueAthos, 100);
});

function frontHarness(data, responses=[]) {
  const html = fs.readFileSync(path.join(root, 'abaTempSasAdapt.html'), 'utf8');
  const elements = new Map();
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
    elements.set(match[1], { id: match[1], textContent: '', innerHTML: '', value: '', className: '' });
  }
  const downloads = [];
  const blobs = [];
  let success, failure, calls=0; const timers=[];
  const run = {
    withSuccessHandler(fn) { success = fn; return run; },
    withFailureHandler(fn) { failure=fn; return run; },
    getTempSasAdapt() { calls++; const next=responses.length?responses.shift():data; if(next instanceof Error)failure(next);else success(next); }
  };
  const context = vm.createContext({
    document: {
      getElementById(id) { return elements.get(id) || null; },
      body: { appendChild() {}, removeChild() {} },
      createElement() { return { click() { downloads.push({ href: this.href, download: this.download }); } }; }
    },
    google: { script: { run } }, window: {},
    Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; blobs.push(this); } },
    URL: { createObjectURL() { return 'blob:test-download'; }, revokeObjectURL() {} },
    setTimeout(fn) { timers.push(fn); }, alert(message) { assert.fail(message); }, console
  });
  for (const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) vm.runInContext(script[1], context);
  return { html, elements, context, downloads, blobs, timers, calls:()=>calls };
}

function dadosVisaoAthos() {
  const { pcp, athos } = exemplo();
  const data = resumo(pcp, athos);
  data.athosPorSku = [
    {kit:'KIT-A',sku:'SKU-1',destino:'CD JDI',total:60,mapaSolicitado:50,coletado:40,entregue:30,internalizado:55},
    {kit:'KIT-B',sku:'SKU-1',destino:'CD JDI',total:40,mapaSolicitado:35,coletado:35,entregue:20,internalizado:50},
    {kit:'KIT-C',sku:'SKU-2',destino:'CD FOR',total:50,mapaSolicitado:20,coletado:0,entregue:0,internalizado:10}
  ];
  data.expedicoesAthos = [
    {destino:'CD JDI',total:100,mapaSolicitado:85,coletado:75,entregue:50,internalizado:105},
    {destino:'CD FOR',total:50,mapaSolicitado:20,coletado:0,entregue:0,internalizado:10}
  ];
  data.mapaSolicitado = 105;
  data.coletadoAthos = 75;
  data.entregueAthos = 50;
  data.internalizadoAthos = 115;
  data.internalizacaoSemCorrespondencia = 2;
  return data;
}

test('visão usa a tiragem total como base dos cards e mantém uma linha por kit, SKU e CD', () => {
  const h = frontHarness(dadosVisaoAthos());
  h.context.window.pgCarregarTempSasAdapt(true);
  assert.match(h.html, /Mapa solicitado/);
  assert.match(h.html, />Coletado<\/h3>/);
  assert.match(h.html, />Entrega<\/h3>/);
  assert.match(h.html, />Internalizado<\/h3>/);
  assert.match(h.html, /Entregas no CD · SKUs/);
  assert.match(h.html, /id="pgTempLabelTotal"[^>]*>Tiragem total<\/h3>/);
  assert.deepEqual(Array.from(h.html.matchAll(/<section class="pg-sas-kpi[^"]*" aria-labelledby="([^"]+)"/g), m => m[1]),
    ['pgTempLabelTotal','pgTempLabelAthos','pgTempLabelColetado','pgTempLabelEntregue','pgTempLabelInternalizado']);
  assert.equal(h.elements.get('pgTempTotalVolume').textContent, '250');
  assert.match(h.elements.get('pgTempTotalPct').textContent, /^100%/);
  assert.equal(h.elements.get('pgTempAthosProgramado').textContent, '105');
  assert.equal(h.elements.get('pgTempAthosTotalPct').textContent, '42%');
  assert.equal(h.elements.get('pgTempColetadoVolume').textContent, '75');
  assert.match(h.elements.get('pgTempColetadoPct').textContent, /^30%/);
  assert.equal(h.elements.get('pgTempEntregueVolume').textContent, '50');
  assert.equal(h.elements.get('pgTempEntreguePct').textContent, '20%');
  assert.equal(h.elements.get('pgTempInternalizadoVolume').textContent, '115');
  assert.match(h.elements.get('pgTempInternalizadoPct').textContent, /^46%/);
  assert.equal(h.elements.get('pgTempInternalizadoPct').textContent, '46%');
  assert.match(h.elements.get('pgTempTabelaGraficas').innerHTML, /LOGPRINT/);
  assert.match(h.elements.get('pgTempTabelaExpedicoesAthos').innerHTML, /CD JDI/);
  const linhas = Array.from(h.elements.get('pgTempTabelaAthos').innerHTML.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g), m => m[1]);
  assert.equal(linhas.length, 3);
  assert.match(linhas[0], /KIT-A.*SKU-1.*CD JDI.*100%.*83,33%.*66,67%.*50%.*91,67%/);
  assert.match(linhas[1], /KIT-B.*SKU-1.*CD JDI.*100%.*87,5%.*87,5%.*50%.*125%/);
  assert.equal(h.elements.get('pgTempQtdSku').textContent, '3 linhas · 2 SKUs');
  h.elements.get('pgTempFiltroSku').value = 'SKU-2';
  h.context.window.pgFiltrarTempSasAdapt();
  assert.match(h.elements.get('pgTempTabelaAthos').innerHTML, /KIT-C.*SKU-2.*CD FOR.*100%.*40%.*0%.*0%.*20%/);
  assert.doesNotMatch(h.elements.get('pgTempTabelaAthos').innerHTML, /SKU-1/);
  assert.equal(h.elements.get('pgTempQtdSku').textContent, '1 linha · 1 SKU');
  const parcial = dadosVisaoAthos();
  parcial.athosPorSku[2].internalizado = null;
  parcial.internalizadoAthos = null;
  parcial.internalizacaoIndisponivel = ['CD FOR'];
  const missing = frontHarness(parcial);
  missing.context.window.pgCarregarTempSasAdapt(true);
  assert.equal(missing.elements.get('pgTempInternalizadoVolume').textContent, '—');
  assert.equal(missing.elements.get('pgTempInternalizadoPct').textContent, '—');
  assert.match(missing.elements.get('pgTempTabelaAthos').innerHTML, /SKU-2.*<td>—<\/td>/);
});

test('CSV auditável preserva quantidades negativas e neutraliza fórmulas em campos de texto', () => {
  const data = dadosVisaoAthos();
  data.linhasGraficas[0].id = '=1+1';
  data.linhasGraficas[0].sku = '@COMANDO';
  data.linhasGraficas[0].tiragemRaw = -10;
  data.linhasGraficas[0].saiuBruto = -10;
  const h = frontHarness(data);
  h.context.window.pgCarregarTempSasAdapt(true);
  h.context.window.pgExportarTempSasAdapt('graficas');
  assert.equal(h.downloads.length, 1);
  const csv = h.blobs[0].parts.join('');
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /"'@COMANDO"/);
  assert.match(csv, /"-10"/);
  assert.doesNotMatch(csv, /"'-10"/);
  const parsed = csv.replace(/^\uFEFF/, '').split('\r\n').map(line =>
    Array.from(line.matchAll(/"((?:[^"]|"")*)"/g), match => match[1].replace(/""/g, '"')));
  const campo = title => parsed[1][parsed[0].indexOf(title)];
  assert.equal(campo('TIRAGEM TOTAL'), '100');
  assert.equal(campo('COLETADO RECONHECIDO (uma vez por operação)'), '100');
  assert.equal(campo('UNIDADE ORIGINAL'), 'SAS ADAPT');
  assert.equal(campo('LINHAS AGRUPADAS NA FONTE'), '2, 3');
  h.elements.get('pgTempFiltroSku').value = 'SKU-1';
  h.context.window.pgExportarTempSasAdapt('athos');
  const athosCsv = h.blobs[1].parts.join('');
  assert.match(athosCsv, /"KIT";"SKU";"CD DESTINO";"TIRAGEM TOTAL";"% TOTAL";"MAPA SOLICITADO";"% MAPA SOLICITADO";"COLETADO";"% COLETADO";"ENTREGA";"% ENTREGA";"INTERNALIZADO";"% INTERNALIZADO"/);
  assert.match(athosCsv, /"KIT-A";"SKU-1";"CD JDI";"60";"100%";"50";"83,33%";"40";"66,67%";"30";"50%";"55";"91,67%"/);
  assert.match(athosCsv, /"KIT-B";"SKU-1";"CD JDI";"40";"100%";"35";"87,5%";"35";"87,5%";"20";"50%";"50";"125%"/);
  assert.equal(athosCsv.split('\r\n').length, 3, 'exporta uma linha por kit para o SKU filtrado');
  assert.doesNotMatch(athosCsv, /SKU-2/);
  h.context.window.pgExportarTempSasAdapt('expedicoesAthos');
  assert.equal(h.downloads.length, 3);
  const expCsv = h.blobs[2].parts.join('');
  assert.match(expCsv, /"CD FOR";"50";"100%";"20";"40%";"0";"0%";"0";"0%";"10";"20%"/);
});


test('TEMP SAS ADAPT lê Athos pela coluna C; destino, envio, SKU, kit e AN são originais', () => {
  const baseP=[pLinha({SKU:'SKU-1'})];
  const baseA=[aLinha({'CD DESTINO':'-', 'TIRAGEM A ENTREGAR (total por CD)':100})];
  const mapa=[
    {sku:'SKU-1',destino:'JUNDIAÍ - SP',codigoMapa:'MP-873303-SAD-V1-ATHOS',kit:'KIT-1',coletado:15},
    {sku:'SKU-1',destino:'CD JDI',codigoMapa:'MP-873303-SAD-V1-ATHOS',kit:'KIT-2',coletado:25},
    {sku:'SKU-1',destino:'CD JDI',codigoMapa:'MP-873303-SAD-V1-ATHOS',kit:'KIT-1',coletado:15}
  ];
  const result=contexto.pgTempSasAdaptResumo_(tabela(pHeader,baseP),tabela(aHeader,baseA),hoje,mapa);
  assert.equal(result.coletadoAthos,40,'somar kits diferentes do mesmo mapa, mas não repetir a mesma linha/kit');
  assert.equal(result.produzidoAthos,40);
  assert.equal(result.linhasAthos[0].coletado,40);
  assert.deepEqual(Array.from(result.expedicoesAthos, e=>[e.destino,e.total,e.coletado]),[['CD JDI',100,40]]);
  assert.match(result.linhasAthos[0].codigosMapa,/MP-873303-SAD-V1-ATHOS/);
});

test('quando PCP_ACABADORAS não informa CD, expedição tem CD real do mapa e saldo sem CD explícito', () => {
  const baseP=[pLinha({SKU:'SKU-1'})];
  const baseA=[aLinha({'CD DESTINO':'-', 'TIRAGEM A ENTREGAR (total por CD)':100})];
  const mapa=[
    {sku:'SKU-1',destino:'JUNDIAÍ - SP',codigoMapa:'MP-JDI',kit:'KIT-1',coletado:25},
    {sku:'SKU-1',destino:'FORTALEZA',codigoMapa:'MP-FOR',kit:'KIT-2',coletado:15}
  ];
  const result=contexto.pgTempSasAdaptResumo_(tabela(pHeader,baseP),tabela(aHeader,baseA),hoje,mapa);
  assert.equal(result.coletadoAthos,40);
  assert.equal(result.totalAthos,100);
  assert.equal(result.expedicoesAthos.reduce((sum,x)=>sum+x.total,0),100,'não duplica o programa entre os CDs');
  assert.deepEqual(Array.from(result.expedicoesAthos, e=>[e.destino,e.total,e.coletado]),
    [['CD NÃO INFORMADO',60,0],['CD JDI',25,25],['CD FOR',15,15]]);
});

test('entregas por janela aparece na mesma visão e exporta o resumo com a fonte', () => {
  const data = dadosVisaoAthos();
  data.entregasPorJanela = [{id:'1',titulo:'Janela 1',fonteIds:['0','676724057'],total:100,
    entregue:40,saldo:60,aConferir:20,pedidos:2}];
  const h = frontHarness(data);
  h.context.window.pgCarregarTempSasAdapt(true);
  const table = h.elements.get('pgTempTabelaJanelas').innerHTML;
  assert.match(table, /Janela 1<\/td>/);
  assert.doesNotMatch(table, /29\/09/);
  assert.match(table, /40%/);
  assert.match(table, /pg-sas-review/);
  assert.doesNotMatch(h.html, /role="tab(?:list)?"|pgSelecionarJanelaTempSasAdapt/);
  assert.match(h.elements.get('pgTempTabelaGraficas').innerHTML, /LOGPRINT/);
  h.context.window.pgExportarTempSasAdapt('janelas');
  assert.match(h.downloads[0].download, /ENTREGAS_POR_JANELA/);
  const csv = h.blobs[0].parts.join('');
  assert.match(csv, /"TIRAGEM"/);
  assert.match(csv, /"COLETA CONFIRMADA"/);
  assert.match(csv, /"% COLETADO"/);
  assert.match(csv, /gid=0/);
  assert.match(csv, /"A CONFERIR \(INCLUÍDO NO SALDO\)"/);
  assert.match(csv, /gid=676724057/);
});

test('falha na referência de janelas mantém os indicadores, busca e exportações atuais', () => {
  const data = dadosVisaoAthos();
  data.pcpTotal = 1115039;
  data.erroEntregasPorJanela = 'referência indisponível';
  data.entregasPorJanela = [];
  const h = frontHarness(data);
  h.context.window.pgCarregarTempSasAdapt(true);
  assert.match(h.elements.get('pgTempTabelaJanelas').innerHTML, /Não foi possível carregar/);
  assert.equal(h.elements.get('pgTempExportarJanelas').disabled, true);
  assert.equal(h.elements.get('pgTempTotalVolume').textContent, '1.115.039');
  assert.match(h.elements.get('pgTempTotalPct').textContent, /^100%/);
  h.elements.get('pgTempFiltroSku').value = 'SKU-2';
  h.context.window.pgFiltrarTempSasAdapt();
  assert.match(h.elements.get('pgTempTabelaAthos').innerHTML, /SKU-2/);
  h.context.window.pgExportarTempSasAdapt('athos');
  assert.equal(h.downloads.length, 1);
});

test('HTTP 0 tenta novamente sem chamadas paralelas e preserva dados na falha persistente',()=>{
 const data=dadosVisaoAthos(),err=new Error('NetworkError: Falha na conexão devido a HTTP 0'),h=frontHarness(data,[err,err,data,err,err,err]);
 h.context.window.pgCarregarTempSasAdapt(true); assert.equal(h.calls(),1);assert.equal(h.elements.get('pgTempAtualizar').disabled,true);
 h.context.window.pgCarregarTempSasAdapt(true);assert.equal(h.calls(),1);
 h.timers.shift()();h.timers.shift()();assert.equal(h.calls(),3);assert.equal(h.elements.get('pgTempTotalVolume').textContent,'250');
 h.context.window.pgCarregarTempSasAdapt(true);h.timers.shift()();h.timers.shift()();assert.equal(h.calls(),6);
 assert.equal(h.elements.get('pgTempTotalVolume').textContent,'250');assert.equal(h.elements.get('pgTempAtualizar').disabled,false);assert.match(h.elements.get('statusTempSasAdapt').textContent,/última atualização válida/);
 h.context.window.pgFiltrarGlobalTempSasAdapt();assert.match(h.elements.get('statusTempSasAdapt').textContent,/última atualização válida/);
});
test('erro definitivo de fonte não repete chamada',()=>{const h=frontHarness(dadosVisaoAthos(),[new Error('Coluna ausente')]);h.context.window.pgCarregarTempSasAdapt(true);assert.equal(h.calls(),1);assert.equal(h.timers.length,0);assert.match(h.elements.get('statusTempSasAdapt').textContent,/Coluna ausente/);});

test('abertura e atualização apenas leem o JSON, mesmo com fila ativa ou cache antigo', () => {
  let json = '[]';
  let reads=0;
  const api = vm.createContext({lerJSONDoDrive: () => { reads++; return json; }});
  vm.runInContext(fs.readFileSync(path.join(root, 'TempSasAdapt.js'), 'utf8'), api);
  api.pgAgendarTempSasAdapt_ = () => {throw Error('Não deve agendar pela visão');};
  assert.match(api.getTempSasAdapt().erroGeracao,/atualizarCacheTempSasAdapt/);
  json = '{"pcpTotal":150,"atualizadoEm":"2026-10-01T00:00:00Z"}';
  assert.equal(api.getTempSasAdapt().pcpTotal,150);
  json = '{"pcpTotal":200}';
  assert.equal(api.getTempSasAdapt().pcpTotal,200);
  assert.equal(reads,3);
});
test('APP inclui mapa sem TP e confirma coleta somente quando há data TP',()=>{
  const tp=[{map:'MP-COL',pick:'04/12/2026',delivery:'04/12/2026',confirmacaoColeta:'SIM'},
   {map:'MP-SEM',pick:'05/12/2026',confirmacaoColeta:'NÃO'},{map:'MP-SAS',delivery:'08/12/2026'}];
  const app=[
    ['MP-SEM','K','S','SAD',10,'Jundiaí','scan1','V1','ATHOS','completed',false,''],
    ['MP-COL','K','S','SAD',20,'Jundiaí','scan2','V1','ATHOS','completed',false,''],
    ['MP-COL','K','S','SAD',20,'Jundiaí','scan2','V1','ATHOS','completed',false,''],
    ['MP-V2','K','S','SAD',90,'Jundiaí','scan3','V2','ATHOS','completed',false,''],
    ['MP-SAS','K','S2','SAS',13,'CJUN','scanX','V1','ACABADORA - ATHOS OSASCO','completed',false,''],
    ['MP-OUTRO','K2','S2','SAS',76,'CJUN','scanY','V1','ATHOS','completed',false,''],
    ['MP-DRAFT','K','S','SAD',1,'CJUN','scanZ','V1','ATHOS','draft',false,'',true],
    ['MP-CANC','K','S','SAD',90,'Jundiaí','scan4','V1','ATHOS','completed',true,'']
  ];
  const api=vm.createContext({Utilities:{formatDate:()=> '2026-12-10'},console:{log(){}},
    pgChLerTransportes_:(comAK)=>{assert.equal(comAK,true);return {rows:tp};},
    Sheets:{Spreadsheets:{Values:{batchGet(id,opts){
      const rows=opts.ranges[0].includes('consolidado_app')?app:[];
      return {valueRanges:Array.from(opts.ranges,(_,i)=>({values:rows.map(r=>[r[i]])}))};
    }}}}});
  vm.runInContext(fs.readFileSync(path.join(root,'Code.js'),'utf8'),api);
  vm.runInContext(fs.readFileSync(path.join(root,'TempSasAdapt.js'),'utf8'),api);
  api.pgTempSasAdaptLerTP_=()=>tp;
  const out=api.pgTempSasAdaptComplementarAppTP_([]);
  assert.deepEqual(Array.from(out,r=>[r.codigoMapa,r.tiragem,r.coletado,r.dataColeta,r.dataEntrega]),[
    ['MP-SEM',10,0,'',''],['MP-COL',20,20,'2026-12-04','2026-12-04']
  ]);
  const legacy=[{codigoMapa:'MP-COL',kit:'K',sku:'S',destino:'CD JDI',tiragem:20,coletado:0,dataColeta:'',dataEntrega:''}];
  const mixed=api.pgTempSasAdaptComplementarAppTP_(legacy);
  assert.equal(mixed.length,2);
  assert.equal(mixed[0].coletado,20);
  assert.equal(mixed[0].tiragem,20);
  const scoped=api.pgTempSasAdaptComplementarAppTP_([],new Set([JSON.stringify(['K','S2','CD JDI'])]));
  const sas=scoped.find(x=>x.codigoMapa==='MP-SAS');assert.ok(sas);assert.equal(sas.coletado,0);assert.equal(sas.entregue,13);
  assert.ok(!scoped.some(x=>['MP-OUTRO','MP-DRAFT','MP-CANC'].includes(x.codigoMapa)));
});
test('a visão não aguarda uma geração quando o JSON ainda não existe', () => {
  const h = frontHarness(dadosVisaoAthos(), [{erroGeracao:'JSON indisponível'}]);
  h.context.window.pgCarregarTempSasAdapt(true);
  assert.equal(h.timers.length, 0);
  assert.equal(h.elements.get('pgTempAtualizar').disabled, false);
  assert.match(h.elements.get('statusTempSasAdapt').textContent, /JSON indisponível/);
});

test('pendente + sem mapa + sem internalização exclui volume parcial e mapa com código',()=>{
 const d=dadosVisaoAthos();
 const mk=(sku,x)=>({janela:'Janela 1',kit:'KIT',sku,destino:'CD JDI',total:100,mapaSolicitado:0,coletado:0,entregue:0,internalizado:null,...x});
 d.tiragemJanelas=500;d.athosPorSku=[mk('NENHUM',{}),mk('MAPA-PARCIAL',{mapaSolicitado:12,mapas:'MP-01'}),
  mk('INT-PARCIAL',{internalizado:9}),mk('COD-MAPA',{mapas:'MP-02'}),mk('ENTREGA-FEITA',{entregue:100})];
 const h=frontHarness(d);
 h.context.window.pgCarregarTempSasAdapt();
 for(const [id,v] of [['pgTempGlobalStatus','pendente'],['pgTempGlobalMapa','nao'],['pgTempGlobalInternalizacao','nao']])
   h.elements.get(id).value=v;
 h.context.window.pgFiltrarGlobalTempSasAdapt();
 const xml=h.elements.get('pgTempTabelaAthos').innerHTML;
 assert.match(xml,/NENHUM/);
 assert.doesNotMatch(xml,/MAPA-PARCIAL|INT-PARCIAL|COD-MAPA|ENTREGA-FEITA/);
 h.elements.get('pgTempGlobalMapa').value='sim';
 h.context.window.pgFiltrarGlobalTempSasAdapt();
 assert.match(h.elements.get('pgTempTabelaAthos').innerHTML,/MAPA-PARCIAL/);
});

test('recotação usa data real somente se cotação cancelada é do mesmo CD',()=>{
  const api=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root,'Code.js'),'utf8'),api);
  vm.runInContext(fs.readFileSync(path.join(root,'TempSasAdapt.js'),'utf8'),api);
  const m='MP-961239-SAD-V1-ATHOS';
  const r=api.pgTempSasAdaptIndexarTP_([
    {map:m,destino:'Jundiaí',pick:'2026-10-20',status:'Cancelado',confirmacaoColeta:'Cancelado'},
    {map:m+' 1',destino:'Jundiaí',pick:'2026-11-04',delivery:'2026-11-04',status:'Entregue Antecipado',confirmacaoColeta:'SIM'},
    {map:m+' 2',destino:'Fortaleza',pick:'2026-11-05',delivery:'2026-11-05',status:'Entregue',confirmacaoColeta:'SIM'},
    {map:'MP-OUTRO-SAD-V1-ATHOS 1',destino:'Jundiaí',pick:'2026-12-06',confirmacaoColeta:'NAO'}
  ],'2026-12-10');
  assert.equal(r.ler(m,'CD JDI').coleta,'2026-11-04');
  assert.equal(r.ler(m,'CD JDI').entrega,'2026-11-04');
  assert.equal(r.ler(m,'CD FOR').entrega,'');
  assert.equal(r.ler('MP-OUTRO-SAD-V1-ATHOS','CD JDI').coleta,'');
});

test('Mapa e Internalização mantêm apenas Todos, Sim e Não',()=>{
 const {html}=frontHarness(dadosVisaoAthos());
 for(const id of ['pgTempGlobalMapa','pgTempGlobalInternalizacao']){
   const sel=html.split('id="'+id+'"')[1].split('</select>')[0];
   assert.deepEqual([...sel.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map(x=>x[1]),['Todos','Sim','Não']);
 }
});
test('SAS Adapt tem apenas Atualizar visão, sem botão nem acionador de geração',()=>{
 const h=frontHarness(dadosVisaoAthos());
 assert.match(h.html,/id="pgTempAtualizar"/);
 assert.doesNotMatch(h.html,/pgTempGerarJson|pgGerarJsonTempSasAdapt|solicitarGeracaoTempSasAdapt|Gerar JSON/i);
 const server=fs.readFileSync(path.join(root,'TempSasAdapt.js'),'utf8');
 assert.doesNotMatch(server,/function solicitarGeracaoTempSasAdapt/);
 assert.match(server,/function atualizarCacheTempSasAdapt/);
});