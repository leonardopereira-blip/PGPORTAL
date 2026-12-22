const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '..', 'Main.html'), 'utf8');
const inicio = source.indexOf("        const PG_DASH_LS_PREFIXO =");
const fim = source.indexOf('        // PG_LOADING_TODOS_MESES_V1', inicio);
assert.ok(inicio >= 0 && fim > inicio);

function portal(responder, salvo = {}) {
  const armazenamento = { ...salvo };
  const localStorage = new Proxy({}, {
    ownKeys: () => Reflect.ownKeys(armazenamento),
    getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }),
    get(_, nome) {
      if (nome === 'getItem') return chave => armazenamento[chave] ?? null;
      if (nome === 'setItem') return (chave, valor) => { armazenamento[chave] = String(valor); };
      if (nome === 'removeItem') return chave => { delete armazenamento[chave]; };
    }
  });
  const chamadas = [];
  function runner(sucesso, falha) {
    return new Proxy({}, { get(_, nome) {
      if (nome === 'withSuccessHandler') return fn => runner(fn, falha);
      if (nome === 'withFailureHandler') return fn => runner(sucesso, fn);
      return (...args) => {
        chamadas.push({ nome, args });
        Promise.resolve().then(() => responder(nome, ...args)).then(sucesso, falha);
      };
    } });
  }
  const contexto = vm.createContext({
    window: {}, localStorage, google: { script: { run: runner() } },
    console: { info() {}, warn() {} },
    setTimeout(fn) { queueMicrotask(fn); }
  });
  vm.runInContext(source.slice(inicio, fim), contexto);
  return { contexto, armazenamento, chamadas,
    carregar: () => contexto.carregarDashboardPorMes(),
    local: (indiceEsperado = contexto.window.PG_DASHBOARD_INDICE) =>
      Array.from(contexto.pgLerDashboardLocal(indiceEsperado)) };
}

function mensal(meses, geradoEm = '2026-10-08T10:00:00.000Z') {
  const indice = { geradoEm, registros: Object.values(meses).reduce((total, linhas) => total + linhas.length, 0),
    meses: Object.entries(meses).map(([mes, linhas]) => ({ mes, registros: linhas.length })) };
  const textos = Object.fromEntries(Object.entries(meses).map(([mes, linhas]) => [mes, JSON.stringify(linhas)]));
  return { indice, textos, responder(nome, mes, inicio = 0) {
    if (nome === 'getDadosDashboardIndice') return JSON.stringify(indice);
    if (nome === 'getDadosDashboardMes') return textos[mes];
    if (nome === 'getDadosDashboardMesParte') {
      const texto = textos[mes];
      const json = texto.slice(inicio, inicio + 100);
      return { mes, inicio, totalCaracteres: texto.length, identidade: geradoEm,
        json, proximo: inicio + json.length < texto.length ? inicio + json.length : null };
    }
    throw new Error('RPC inesperado: ' + nome);
  } };
}

test('carrega todos os meses e preserva cada registro antes de liberar o dashboard', async () => {
  const dados = { '2026-11': [{ id: 'novembro', nome: 'Gráfica' }],
    '2026-10': Array.from({ length: 120 }, (_, id) => ({ id, texto: 'Dados de produção' })) };
  const servidor = mensal(dados);
  const p = portal(servidor.responder);
  const resultado = await p.carregar();
  assert.deepEqual(JSON.parse(JSON.stringify(resultado)), Object.values(dados).flat());
  assert.equal(p.contexto.window.PG_DASHBOARD_COMPLETO, true);
  assert.deepEqual(JSON.parse(JSON.stringify(p.local())), Object.values(dados).flat());
  assert.equal(p.chamadas.filter(c => c.nome === 'getDadosDashboardMes').length, 2);
  assert.equal(p.chamadas.filter(c => c.nome === 'getDadosDashboardMesParte').length, 0,
    'Meses que chegam completos devem manter o transporte direto');
});

test('erro permanente preserva a causa e impede liberar dashboard incompleto', async () => {
  const servidor = mensal({ '2026-11': [{ id: 'nov' }], '2026-10': [{ id: 'out' }] });
  const p = portal((nome, mes, ...args) => {
    if (mes === '2026-10') throw new Error('Permissão negada na leitura do cache');
    return servidor.responder(nome, mes, ...args);
  });
  await assert.rejects(p.carregar(), /2026-10[\s\S]*Permissão negada/);
  assert.equal(p.contexto.window.PG_DASHBOARD_COMPLETO, false);
  assert.deepEqual(p.local(), []);
});

test('falha de uma nova geração mantém a cópia local completa anterior', async () => {
  let servidor = mensal({ '2026-11': [{ id: 'nov-antigo' }], '2026-10': [{ id: 'out-antigo' }] }, 'antiga');
  let falhar = false;
  const p = portal((nome, mes, ...args) => {
    if (falhar && mes === '2026-10') throw new Error('Cache indisponível');
    return servidor.responder(nome, mes, ...args);
  });
  await p.carregar();
  servidor = mensal({ '2026-11': [{ id: 'nov-novo' }], '2026-10': [{ id: 'out-novo' }] }, 'nova');
  falhar = true;
  await assert.rejects(p.carregar());
  assert.deepEqual(p.local(), [], 'Geracao anterior nao pode substituir a atual');
  const indiceSalvo = JSON.parse(p.armazenamento.PG_DASH_INDICE);
  assert.equal(indiceSalvo.geradoEm, 'antiga');
  assert.deepEqual(JSON.parse(JSON.stringify(p.local(indiceSalvo))), [{ id: 'nov-antigo' }, { id: 'out-antigo' }]);
});

test('copia local completa evita novo transporte depois de confirmar o indice atual', async () => {
  const servidor = mensal({ '2026-10': [{ id: 'outubro' }] });
  let falhar = false;
  const p = portal((nome, ...args) => {
    if (falhar && nome !== 'getDadosDashboardIndice') throw new Error('Falha no transporte');
    return servidor.responder(nome, ...args);
  });
  await p.carregar();
  const leiturasAnteriores = p.chamadas.filter(c => c.nome === 'getDadosDashboardMes').length;
  falhar = true;
  const reutilizado = await p.carregar();
  assert.deepEqual(JSON.parse(JSON.stringify(reutilizado)), [{ id: 'outubro' }]);
  assert.equal(p.chamadas.filter(c => c.nome === 'getDadosDashboardMes').length, leiturasAnteriores,
    'mesma geracao completa nao faz novas RPCs mensais');
  assert.deepEqual(JSON.parse(JSON.stringify(p.local())), [{ id: 'outubro' }]);
});

test('falha na leitura do indice impede usar referencia anterior como se fosse atual', async () => {
  const servidor = mensal({ '2026-10': [{ id: 'outubro' }] });
  let falhar = false;
  const p = portal((nome, ...args) => {
    if (falhar && nome === 'getDadosDashboardIndice') throw new Error('Indice indisponivel');
    return servidor.responder(nome, ...args);
  });
  await p.carregar();
  const indiceSalvo = p.armazenamento.PG_DASH_INDICE;
  falhar = true;
  await assert.rejects(p.carregar());
  assert.equal(p.contexto.window.PG_DASHBOARD_INDICE, null);
  assert.deepEqual(p.local(), []);
  assert.equal(p.armazenamento.PG_DASH_INDICE, indiceSalvo);
});

test('repete resposta invalida e falha transitória sem duplicar registros', async () => {
  const servidor = mensal({ '2026-10': Array.from({ length: 20 }, (_, id) => ({ id })) });
  let tentativasIndice = 0, tentativasParte = 0;
  const p = portal((nome, ...args) => {
    if (nome === 'getDadosDashboardIndice' && tentativasIndice++ === 0) return '{';
    if (nome === 'getDadosDashboardMes') throw new Error('Falha no transporte mensal');
    if (nome === 'getDadosDashboardMesParte' && args[1] === 100 && tentativasParte++ === 0) {
      throw new Error('Servidor temporariamente indisponível');
    }
    return servidor.responder(nome, ...args);
  });
  const resultado = await p.carregar();
  assert.equal(resultado.length, 20);
  assert.equal(new Set(resultado.map(l => l.id)).size, 20);
  assert.equal(p.chamadas.filter(c => c.nome === 'getDadosDashboardIndice').length, 2);
  assert.equal(p.chamadas.filter(c => c.nome === 'getDadosDashboardMesParte' && c.args[1] === 100).length, 2);
});

test('quantidade incompleta não substitui índice local nem libera a tela', async () => {
  const servidor = mensal({ '2026-10': [{ id: 'outubro' }] });
  servidor.indice.meses[0].registros = 2;
  servidor.indice.registros = 2;
  const p = portal(servidor.responder);
  await assert.rejects(p.carregar(), /Quantidade de registros diferente do indice/);
  assert.equal(p.contexto.window.PG_DASHBOARD_COMPLETO, false);
  assert.equal(p.armazenamento.PG_DASH_INDICE, undefined);
});

function backend(textos) {
  const cache = new Map();
  let leiturasDrive = 0;
  const contexto = vm.createContext({
    Logger: { log() {} }, console: { log() {}, warn() {}, error() {} },
    CacheService: { getScriptCache: () => ({
      get: chave => cache.get(chave) ?? null,
      getAll: chaves => Object.fromEntries(chaves.filter(chave => cache.has(chave)).map(chave => [chave, cache.get(chave)])),
      put: (chave, valor) => cache.set(chave, valor),
      putAll: valores => Object.entries(valores).forEach(([chave, valor]) => cache.set(chave, valor))
    }) },
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (algoritmo, texto) => Array.from(crypto.createHash(algoritmo).update(texto, 'utf8').digest()) }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'SalvaJson.js'), 'utf8'), contexto);
  contexto.lerJSONDoDrive = nome => {
    leiturasDrive++;
    return textos[nome.replace(/^cache_dashboard_mes_/, '').replace(/\.json$/, '')];
  };
  return { contexto, cache, get leiturasDrive() { return leiturasDrive; } };
}

test('22 MB atravessam Main e backend em partes limitadas, preservando todos os campos e registros', async () => {
  const linhas = Array.from({ length: 4364 }, (_, id) => ({ id, detalhe: 'Produção gráfica '.repeat(320) }));
  const servidor = mensal({ '2026-10': linhas });
  const b = backend(servidor.textos);
  const tamanhos = [];
  const p = portal((nome, ...args) => {
    if (nome === 'getDadosDashboardIndice') return servidor.responder(nome, ...args);
    if (nome === 'getDadosDashboardMes') throw new Error('Falha no transporte de resposta grande');
    const parte = b.contexto.getDadosDashboardMesParte(...args);
    tamanhos.push(parte.json.length);
    return parte;
  });
  const resultado = await p.carregar();
  assert.ok(servidor.textos['2026-10'].length > 22000000);
  assert.ok(tamanhos.length > 40);
  assert.ok(tamanhos.every(tamanho => tamanho > 0 && tamanho <= 500000));
  assert.equal(b.leiturasDrive, 1, 'Os demais trechos devem reutilizar os chunks mensais');
  assert.deepEqual(JSON.parse(JSON.stringify(resultado)), linhas);
  assert.equal(p.contexto.window.PG_DASHBOARD_COMPLETO, true);
});

function portalComNavegacao({ falhar = false } = {}) {
  const servidor = mensal({ '2026-11': [{ id: 'novembro' }], '2026-10': [{ id: 'outubro' }] });
  const p = portal((nome, ...args) => {
    if (nome === 'getDadosDashboardMes' && falhar) throw Error('Carga indisponível');
    if (nome === 'getDadosDashboardMesParte' && falhar) throw Error('Carga indisponível');
    if (nome.startsWith('getDadosDashboard')) return servidor.responder(nome, ...args);
    if (nome === 'getEmailUsuario') return 'usuario@exemplo.com';
    return {};
  });
  function elemento(...classesIniciais) {
    const classes = new Set(classesIniciais);
    return { style: {}, textContent: '', classList: {
      add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
      toggle: (c, forcar) => forcar ? classes.add(c) : classes.delete(c)
    } };
  }
  const elementos = {
    globalLoading: elemento('hidden'), loadingBar: elemento(), loadingMsg: elemento(),
    userEmail: elemento(), viewDash: elemento('view-visible'), viewCockpit: elemento(), viewChamados: elemento()
  };
  const frames = [], abas = [], avisos = [];
  let inicializacoes = 0, okr = 0;
  const oculto = () => elementos.globalLoading.classList.contains('hidden');
  Object.assign(p.contexto, {
    document: {
      getElementById: id => elementos[id] || null,
      querySelectorAll: s => s === '.view-section'
        ? [elementos.viewDash, elementos.viewCockpit, elementos.viewChamados] : []
    },
    Event: class {}, performance: { now: () => 1000 }, setInterval: () => 1, clearInterval() {},
    setTimeout: (fn, ms) => ms === 200 ? setTimeout(fn, ms) : queueMicrotask(fn), clearTimeout,
    showToast(msg) { avisos.push(msg); }, atualizarRodapeDatas() {}, formatarNum: n => String(n),
    iniciarDashboard(dados) {
      inicializacoes++;
      assert.match(elementos.loadingMsg.textContent, /Dados completos\. Preparando o painel/);
      assert.deepEqual(JSON.parse(JSON.stringify(dados)), [{ id: 'novembro' }, { id: 'outubro' }]);
    }
  });
  p.contexto.console.error = () => {};
  Object.assign(p.contexto.window, {
    requestAnimationFrame: callback => frames.push(callback), dispatchEvent() {},
    alternarAbaDash: id => abas.push(id), iniciarAbaOKRQ2: () => okr++
  });
  const start = source.indexOf('        const pgAbasComLoadingProducao');
  const end = source.indexOf('        let pgMenuHintTimer;', start);
  vm.runInContext(source.slice(start, end), p.contexto);
  p.contexto.pgRecolherMenuAoNavegar = () => {};
  async function pintarPainel(antesDeConcluir = () => {}) {
    await new Promise(setImmediate);
    assert.equal(p.contexto.window.PG_DASHBOARD_COMPLETO, true);
    assert.equal(inicializacoes, 0);
    assert.equal(frames.length, 1);
    frames.shift()();
    await new Promise(setImmediate);
    assert.equal(inicializacoes, 0);
    antesDeConcluir();
    frames.shift()();
  }
  return { ...p, elementos, oculto, abas, avisos, pintarPainel, okr: () => okr,
    iniciar: () => p.contexto.carregarSistema() };
}

test('Home e demais módulos não exibem o carregamento de Produção', async () => {
  const p = portalComNavegacao();
  const carga = p.iniciar();
  assert.equal(p.oculto(), true);
  p.contexto.abrirGrafico('abaEntregasCD');
  p.contexto.navegarView('viewChamados');
  assert.equal(p.oculto(), true);
  await p.pintarPainel();
  await carga;
  assert.equal(p.oculto(), true);
  assert.deepEqual(p.abas, ['abaEntregasCD']);
  assert.equal(p.elementos.viewChamados.classList.contains('view-visible'), true);
  assert.deepEqual(p.avisos, []);
});

test('Produção mostra o andamento existente, abre automaticamente e não repete a tela quando pronta', async () => {
  const p = portalComNavegacao();
  const carga = p.iniciar();
  p.contexto.abrirGrafico('abaFunil');
  assert.equal(p.oculto(), false);
  assert.match(p.elementos.loadingMsg.textContent, /0\/2 bases/);
  assert.deepEqual(p.abas, []);
  await p.pintarPainel(() => {
    assert.equal(p.oculto(), false);
    assert.match(p.elementos.loadingMsg.textContent, /Preparando o painel/);
  });
  await carga;
  assert.equal(p.oculto(), true);
  assert.equal(p.elementos.loadingBar.style.width, '100%');
  assert.deepEqual(p.abas, ['abaFunil']);
  p.contexto.abrirGrafico('abaOKRQ2');
  assert.equal(p.oculto(), true);
  assert.equal(p.okr(), 1);
  assert.deepEqual(p.abas, ['abaFunil', 'abaOKRQ2']);
});

test('sair de Produção durante a carga cancela a abertura pendente', async () => {
  const p = portalComNavegacao();
  const carga = p.iniciar();
  p.contexto.abrirGrafico('abaOKRQ2');
  assert.equal(p.oculto(), false);
  assert.equal(p.okr(), 0);
  p.contexto.navegarView('viewChamados');
  assert.equal(p.oculto(), true);
  await p.pintarPainel();
  await carga;
  assert.deepEqual(p.abas, []);
  assert.equal(p.okr(), 0);
});

test('falha não deixa o portal preso atrás do carregamento', async () => {
  const p = portalComNavegacao({falhar: true});
  const carga = p.iniciar();
  p.contexto.abrirGrafico('abaFunil');
  assert.equal(p.oculto(), false);
  await carga;
  assert.equal(p.oculto(), true);
  assert.deepEqual(p.abas, []);
  assert.match(p.avisos[0], /Abra a visão novamente/);
});

test('boas-vindas cobrem a tela antes da carga, com fundo opaco nas cores do portal', () => {
  assert.match(source, /<div id="pgBoasVindas" role="status"><p>Bem vindo ao portal PG<\/p><\/div>/);
  assert.match(source, /#pgBoasVindas\s*\{[^}]*position:fixed; inset:0; z-index:10000;[^}]*background:#0C2340;/);
  assert.match(source, /#pgBoasVindas p::after\s*\{[^}]*background:#FA4616;/);
  assert.equal((source.match(/boasVindas.hidden = true/g) || []).length, 1);
});

test('boas-vindas são independentes da carga e somem em três segundos', () => {
  const boasVindas = {hidden:true}, ordem = [], timers = [];
  const start = source.indexOf("        document.addEventListener('DOMContentLoaded', function()");
  const end = source.indexOf('        // O cache do dashboard', start);
  const contexto = {
    document: {addEventListener: (_, fn) => fn(), getElementById: () => boasVindas},
    window: {voltarParaHome: () => ordem.push('Home')},
    setTimeout: (fn, ms) => timers.push({fn, ms}),
    google: {script: {run: {registrarAcessoUsuario() {}}}},
    carregarSistema: () => ordem.push('carga')
  };
  vm.runInNewContext(source.slice(start, end), contexto);
  assert.deepEqual(ordem, ['Home', 'carga']);
  assert.equal(boasVindas.hidden, false);
  assert.equal(timers[0].ms, 3000);
  timers[0].fn();
  assert.equal(boasVindas.hidden, true);
});

test('evicção de chunk recupera a mesma fatia sem perder trecho', () => {
  const texto = JSON.stringify([{ detalhe: 'x'.repeat(700000) }]);
  const b = backend({ '2026-10': texto });
  const primeira = b.contexto.getDadosDashboardMesParte('2026-10', 0, '');
  b.cache.delete('DADOS_DASHBOARD_2026-10_chunk_11');
  const segunda = b.contexto.getDadosDashboardMesParte('2026-10', primeira.proximo, primeira.identidade);
  assert.equal(primeira.json + segunda.json, texto);
  assert.equal(b.leiturasDrive, 2);
});

test('conteúdo trocado durante download rejeita partes de outra identidade', () => {
  const texto = JSON.stringify([{ detalhe: 'x'.repeat(700000) }]);
  const b = backend({ '2026-10': texto });
  const primeira = b.contexto.getDadosDashboardMesParte('2026-10', 0, '');
  b.contexto.salvarNoCacheRAM('DADOS_DASHBOARD_2026-10', texto.replace(/x/g, 'y'));
  assert.throws(() => b.contexto.getDadosDashboardMesParte('2026-10', primeira.proximo, primeira.identidade),
    /cache do mes mudou/);
});

test('API_SPG cruza só pelo SKU em todos os envios sem transformar ausência em Não', async () => {
  const {contexto}=portal(()=>{});
  const dados=[{SKU:' COC123 ',ENVIO:'V1',GRAFICA_FINAL:'A',TIRAGEM:100,AVALIACAO:'Não'},
    {SKU_REAL:'coc123',SKU:'OUTRO',ENVIO:'V1',GRAFICA_FINAL:'B',TIRAGEM:40},
    {SKU:'SEM-FICHA',ENVIO:'V1',CAPA_PERSONALIZADA:'Não'},
    {SKU:'COC123',ENVIO:'V2',AVALIACAO:'Não'}];
  const chamadas=[];
  const res=await contexto.pgCruzarEspecPortal(dados,async (nome,skus)=>{
    chamadas.push([nome,[...skus]]);return [['COC123','Sim','Não','Sim','AVALIACAO','Professor']];
  },f=>f());
  assert.deepEqual(chamadas,[['pgCarregarEspecificacaoPortalV1',['COC123','SEM-FICHA']]]);
  assert.deepEqual([...res.slice(0,2).map(l=>[l.GRAFICA_FINAL,l.TIRAGEM,l.CLIENTE_PERSONALIZADO,l.CAPA_PERSONALIZADA,l.AVALIACAO])],
    [['A',100,'Sim','Não','Sim'],['B',40,'Sim','Não','Sim']]);
  assert.equal(res[2].CAPA_PERSONALIZADA,'Não informado');
  assert.equal(res[2].AVALIACAO,'Não informado');
  assert.equal(res[3].AVALIACAO,'Sim');
  assert.equal(res[3].ENVIO,'V2');
  assert.equal(res[3].PUBLICO_ESPEC,'Professor');
  assert.equal(res[2].PUBLICO_ESPEC,'');
});

test('V2 recebe a classificação antes de aparecer, e os demais envios na mesma regra',async()=>{
  const {contexto}=portal(()=>{});
  const v2={SKU:'ATUAL',ENVIO:'V2',CAPA_PERSONALIZADA:'Não',TIRAGEM:50};
  const v3={SKU:'OUTRO',ENVIO:'V3',CAPA_PERSONALIZADA:'Não',TIRAGEM:20};
  const indice={geradoEm:'atual',registros:2,meses:[]};
  const rpc=async(nome,...args)=>{
    if(nome==='getDadosDashboardIndice')return JSON.stringify(indice);
    assert.equal(nome,'pgCarregarEspecificacaoPortalV1');
    return args[0].map(sku=>[sku,'Sim','Sim','Sim','AVALIACAO']);
  };
  const abertas=await contexto.pgPrepararDashboardPorEnvio(indice,rpc,f=>f(),null,[v3,v2]);
  assert.equal(abertas.length,1);
  assert.equal(abertas[0].CAPA_PERSONALIZADA,'Sim');
  assert.equal(abertas[0].TIRAGEM,50);
  const resto=await contexto.window.PG_CARGA_CICLOS.iniciar();
  assert.equal(resto[0].CAPA_PERSONALIZADA,'Sim');
  assert.equal(resto[0].ENVIO,'V3');
});

test('falha da Espec mantém os valores originais sem aplicar classificação parcial', async()=>{
  const {contexto}=portal(()=>{});
  const dados=Array.from({length:5001},(_,i)=>({SKU:'SKU'+i,ENVIO:'V2',CAPA_PERSONALIZADA:'Não'}));
  const chamadas=[];
  const obtido=await contexto.pgCruzarEspecPortal(dados,async(nome,skus)=>{
    chamadas.push(skus.length);
    if(chamadas.length===2)throw Error('API indisponível');
    return [['SKU0','Sim','Sim','Sim']];
  },f=>f());
  assert.deepEqual(chamadas,[5000,1]);
  assert.equal(obtido,dados);
});

test('mês grande exclusivo V1 usa transporte mensal por partes e preserva envios', async () => {
  const v1=Array.from({length:5},(_,i)=>({ENVIO:'V1',id:i,detalhe:'x'.repeat(200)}));
  const v2=[{ENVIO:'V2',id:10}];
  const servidor=mensal({'2026-10':v1,'2027-01':v2});
  servidor.indice.cargaPorEnvio=true;
  servidor.indice.meses[0].envios={V2:0,LEGADO:v1.length};
  servidor.indice.meses[1].envios={V2:v2.length,LEGADO:0};
  const p=portal((nome,mes,...args)=>{
    if(nome==='getDadosDashboardMes' && mes==='2026-10') throw Error('mensagem grande');
    return servidor.responder(nome,mes,...args);
  });
  const atual=await p.carregar();
  assert.deepEqual(JSON.parse(JSON.stringify(atual)),v2);
  const legado=await p.contexto.window.PG_CARGA_CICLOS.iniciar();
  assert.deepEqual(JSON.parse(JSON.stringify(legado)),v1);
  assert.ok(p.chamadas.some(c=>c.nome==='getDadosDashboardMesParte'&&c.args[0]==='2026-10'));
  assert.ok(!p.chamadas.some(c=>c.nome==='getDadosDashboardMesEnvioParte'));
});

test('V1 compactada atravessa o browser e backend sem perder nenhuma linha ou campo', async () => {
  const zlib=require('node:zlib');
  const dados={ '2026-10': Array.from({length:4328},(_,i)=>({ENVIO:'V1',id:i,descricao:'Produção gráfica '.repeat(315)})),
    'sem-data':[{ENVIO:'V1',id:5000},{ENVIO:'V2',id:5001}] };
  const servidor=mensal(dados);
  servidor.indice.cargaPorEnvio=true;
  servidor.indice.meses[0].envios={V2:0,LEGADO:4328};
  servidor.indice.meses[1].envios={V2:1,LEGADO:1};
  const b=backend(servidor.textos);
  b.contexto.getDadosDashboardIndice=()=>JSON.stringify(servidor.indice);
  Object.assign(b.contexto.Utilities,{
    newBlob:s=>Buffer.from(s,'utf8'),gzip:b=>({getBytes:()=>zlib.gzipSync(b)}),
    base64Encode:b=>Buffer.from(b).toString('base64')
  });
  let compactadas=0;
  const p=portal((nome,mes,...args)=>{
    if(nome==='getDadosDashboardMesEnvioCompactado') {
      compactadas++;return b.contexto.getDadosDashboardMesEnvioCompactado(mes,...args);
    }
    if(nome==='getDadosDashboardMesEnvio')return b.contexto.getDadosDashboardMesEnvio(mes,...args);
    return servidor.responder(nome,mes,...args);
  });
  Object.assign(p.contexto,{DecompressionStream,atob,Blob,Response,Uint8Array});
  const atual=await p.carregar();
  const legado=await p.contexto.window.PG_CARGA_CICLOS.iniciar();
  assert.deepEqual(JSON.parse(JSON.stringify(atual)),[dados['sem-data'][1]]);
  assert.deepEqual(JSON.parse(JSON.stringify(legado)),[...dados['2026-10'],dados['sem-data'][0]]);
  assert.equal(compactadas,2);
  assert.equal(p.chamadas.filter(c=>c.nome==='getDadosDashboardMesEnvioParte').length,0);
});
