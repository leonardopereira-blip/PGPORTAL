const PASTA_CACHE_ID = "1BE3_IL2lfsuFfR3JD1a7Bx7PLtc3Oug-";
const CACHE_DASHBOARD_ATIVO = "cache_dashboard_publicado.json";
const CACHE_DASHBOARD_TMP = "cache_dashboard.json";

// Limite pratico do File.setContent() no Apps Script (~10 MB). Acima disso gravamos via Blob.
var PG_LIMITE_SET_CONTENT = 9 * 1024 * 1024;

function pgGravarArquivoDrive_(pasta, nomeArquivo, conteudoJSON) {
  if (nomeArquivo !== 'cache_observacoes.json') {
    return pgGravarArquivoDriveDireto_(pasta,nomeArquivo,conteudoJSON);
  }
  // A publicação de um snapshot pode ocorrer depois da preparação. Releia as
  // fontes na gravação real, sob a mesma trava usada ao salvar notas no Giro.
  var lock = LockService.getScriptLock(), bloqueado = false;
  try {
    lock.waitLock(20000); bloqueado = true;
    var recebido = pgGiroValidarHistoricoObs_(JSON.parse(conteudoJSON));
    var cache = pgGiroLerCacheObsSeguro_(pasta);
    var completo = pgGiroMesclarHistoricosObs_([
      pgBuscarHistoricoObsGiroPortal_(),cache.historico,recebido]);
    return pgGravarArquivoDriveDireto_(pasta,nomeArquivo,JSON.stringify(completo));
  } finally { if (bloqueado) lock.releaseLock(); }
} 

function pgGravarArquivoDriveDireto_(pasta, nomeArquivo, conteudoJSON) {
  var blob = Utilities.newBlob(conteudoJSON, 'application/json', nomeArquivo);
  var bytes = blob.getBytes().length;
  var arquivos = pasta.getFilesByName(nomeArquivo);
  var existente = arquivos.hasNext() ? arquivos.next() : null;

  if (existente && bytes <= PG_LIMITE_SET_CONTENT) {
    console.log('[cache] Drive: gravando ' + nomeArquivo + ' (' + bytes + ' bytes)');
    existente.setContent(conteudoJSON);
    return;
  }

  // Arquivos grandes: cria pelo Blob (setContent estoura o limite de tamanho) e descarta a versao antiga.
  console.log('[cache] Drive: regravando ' + nomeArquivo + ' via Blob (' + bytes + ' bytes)');
  var novo = pasta.createFile(blob);
  novo.setName(nomeArquivo);
  if (existente) existente.setTrashed(true);
  while (arquivos.hasNext()) arquivos.next().setTrashed(true);
}

function salvarJSONNoDrive(nomeArquivo, dadosObjeto) {
  try {
    var conteudoJSON = JSON.stringify(otimizarPayload(dadosObjeto));
    if (typeof pgPreparacaoCache_ !== 'undefined' && pgPreparacaoCache_) {
      pgPreparacaoCache_[nomeArquivo] = conteudoJSON;
      console.log('[snapshot] JSON preparado: ' + nomeArquivo);
      return true;
    }
    console.log('[cache] Drive: abrindo pasta para ' + nomeArquivo);
    var pasta = DriveApp.getFolderById(PASTA_CACHE_ID);
    console.log('[cache] Drive: preparando ' + nomeArquivo + ' (' + conteudoJSON.length + ' caracteres)');
    pgGravarArquivoDrive_(pasta, nomeArquivo, conteudoJSON);
    console.log('[cache] Drive: salvo ' + nomeArquivo);
    return true;
  } catch (e) {
    Logger.log("Erro no cache (" + nomeArquivo + "): " + e.toString());
    console.error('[cache] Falha ao gravar ' + nomeArquivo + ': ' + e.toString());
    return false;
  }
}

function lerJSONDoDrive(nomeArquivo, falharSeErro) {
  try {
    var pasta = DriveApp.getFolderById(PASTA_CACHE_ID); 
    var arquivos = pasta.getFilesByName(nomeArquivo);
    
    if (arquivos.hasNext()) {
      return arquivos.next().getBlob().getDataAsString();
    }
    return "[]"; 
  } catch (e) {
    Logger.log("Erro ao ler " + nomeArquivo + ": " + e.toString());
    if (falharSeErro) throw new Error('Falha ao ler ' + nomeArquivo + ': ' + String(e.message || e));
    return "[]";
  }
}

function salvarNoCacheRAM(chave, dados, duracao) {
  try {
    if (typeof pgPreparacaoCache_ !== 'undefined' && pgPreparacaoCache_) return true;
    var cache = CacheService.getScriptCache();
    var jsonString = (typeof dados === 'string') ? dados : JSON.stringify(dados);
    var maxChars = 45000; 
    var numChunks = Math.ceil(jsonString.length / maxChars);
    var cacheData = {};

    for (var i = 0; i < numChunks; i++) {
      var chunk = jsonString.substring(i * maxChars, (i + 1) * maxChars);
      cacheData[chave + '_chunk_' + i] = chunk;
    }

    var segundos = duracao || 21600;
    cache.putAll(cacheData, segundos);
    cache.put(chave + '_metadata', numChunks.toString(), segundos);
    return true;
  } catch(e) {
    Logger.log("Erro ao salvar RAM Cache: " + e.toString());
    return false;
  }
}

function lerDoCacheRAM(chave) {
  try {
    var cache = CacheService.getScriptCache();
    var numChunksStr = cache.get(chave + '_metadata');

    if (!numChunksStr) return null; 

    var numChunks = parseInt(numChunksStr, 10);
    if (!Number.isInteger(numChunks) || numChunks < 1 || numChunks > 1000) return null;
    var keys = [];
    for (var i = 0; i < numChunks; i++) keys.push(chave + '_chunk_' + i);
    var chunks = cache.getAll(keys);
    var partes = [];
    for (var i = 0; i < keys.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(chunks, keys[i])) return null;
      partes.push(chunks[keys[i]]);
    }
    var jsonString = partes.join('');

    return jsonString;
  } catch(e) {
    return null;
  }
}

// ======================================================
// CACHE DO DASHBOARD FATIADO POR MES DA COLETA FINAL (RE) PLAN
// ======================================================

const CACHE_DASHBOARD_PREFIXO = "cache_dashboard_mes_";
const CACHE_DASHBOARD_INDICE = "cache_dashboard_indice.json";
const COLUNA_MES_DASHBOARD = "Coleta/Internalização de estoque final (re) plan";
const MES_DASHBOARD_SEM_DATA = "sem-data";

function pgArquivoMesDashboard_(mes) {
  return CACHE_DASHBOARD_PREFIXO + mes + ".json";
}

function pgChaveRamMesDashboard_(mes) {
  return 'DADOS_DASHBOARD_' + mes;
}

// Aceita Date, ISO (yyyy-mm-dd...) e dd/mm/aaaa; devolve "aaaa-mm" ou "" quando nao ha data valida.
function pgMesDeValor_(valor) {
  if (valor === null || valor === undefined || valor === "") return "";
  if (valor instanceof Date) {
    if (isNaN(valor.getTime())) return "";
    return Utilities.formatDate(valor, 'GMT-3', 'yyyy-MM');
  }
  if (typeof valor === 'number') return "";
  var texto = String(valor).trim();
  if (!texto) return "";
  var iso = texto.match(/^(\d{4})-(\d{2})/);
  if (iso) return iso[1] + '-' + iso[2];
  var br = texto.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
  if (br) return br[3] + '-' + ('0' + br[2]).slice(-2);
  var data = new Date(texto);
  if (!isNaN(data.getTime())) return Utilities.formatDate(data, 'GMT-3', 'yyyy-MM');
  return "";
}

// Resolve o nome real do cabecalho (acentos/espacos variam entre planilhas).
function pgResolverColunaMes_(registro) {
  if (Object.prototype.hasOwnProperty.call(registro, COLUNA_MES_DASHBOARD)) return COLUNA_MES_DASHBOARD;
  var normalizar = function(texto) {
    return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  };
  var chaves = Object.keys(registro);
  for (var i = 0; i < chaves.length; i++) {
    var n = normalizar(chaves[i]);
    if (n.indexOf('coleta') === 0 && n.indexOf('final') > -1 && n.indexOf('(re) plan') > -1) return chaves[i];
  }
  return "";
}

function pgAgruparDashboardPorMes_(dados) {
  var coluna = "";
  for (var i = 0; i < dados.length && !coluna; i++) coluna = pgResolverColunaMes_(dados[i]);
  if (!coluna) console.warn('[cache] Dashboard: coluna "' + COLUNA_MES_DASHBOARD + '" nao encontrada; tudo vai para ' + MES_DASHBOARD_SEM_DATA);
  var grupos = Object.create(null);
  for (var j = 0; j < dados.length; j++) {
    var chaveColuna = coluna;
    // Registros de outras abas podem trazer o cabecalho com grafia diferente.
    if (chaveColuna && !Object.prototype.hasOwnProperty.call(dados[j], chaveColuna)) {
      chaveColuna = pgResolverColunaMes_(dados[j]);
    }
    var mes = chaveColuna ? pgMesDeValor_(dados[j][chaveColuna]) : "";
    if (!mes) mes = MES_DASHBOARD_SEM_DATA;
    if (!grupos[mes]) grupos[mes] = [];
    grupos[mes].push(dados[j]);
  }
  return { coluna: coluna, grupos: grupos };
}

function pgOrdenarMeses_(meses) {
  return meses.slice().sort(function(a, b) {
    if (a === MES_DASHBOARD_SEM_DATA) return 1;
    if (b === MES_DASHBOARD_SEM_DATA) return -1;
    return a < b ? 1 : (a > b ? -1 : 0); // mais recentes primeiro
  });
}

// Remove fatias de meses que nao existem mais na planilha.
function pgRemoverFatiasObsoletas_(mesesValidos) {
  var validos = Object.create(null);
  mesesValidos.forEach(function(mes) { validos[pgArquivoMesDashboard_(mes)] = true; });
  var removidos = [];
  try {
    var arquivos = DriveApp.getFolderById(PASTA_CACHE_ID).getFiles();
    while (arquivos.hasNext()) {
      var arquivo = arquivos.next();
      var nome = arquivo.getName();
      if (nome.indexOf(CACHE_DASHBOARD_PREFIXO) === 0 && !validos[nome]) {
        arquivo.setTrashed(true);
        removidos.push(nome);
      }
    }
  } catch (e) {
    console.warn('[cache] Dashboard: nao foi possivel limpar fatias antigas: ' + e.message);
  }
  if (removidos.length) console.log('[cache] Dashboard: fatias removidas -> ' + removidos.join(', '));
  return removidos;
}

function getDadosDashboardIndice() {
  var json = lerDoCacheRAM('DADOS_DASHBOARD_INDICE');
  if (!json) json = lerJSONDoDrive(CACHE_DASHBOARD_INDICE, true);
  if (json && json !== "[]") {
    try {
      var indice = JSON.parse(json);
      if (indice && indice.meses && indice.meses.length) {
        salvarNoCacheRAM('DADOS_DASHBOARD_INDICE', json);
        // Compatível com índices já publicados. A divisão começa a valer sem ler planilhas vivas.
        if (typeof pgV2DiretoAtivo_ === 'function' && pgV2DiretoAtivo_()) indice.cargaPorEnvio = true;
        return JSON.stringify(indice);
      }
    } catch (e) {
      console.error('[cache] Indice do dashboard corrompido: ' + e.message);
    }
  }
  throw new Error(CACHE_DASHBOARD_INDICE + ' indisponivel. Atualize o cache antes de abrir o portal.');
}

function getDadosDashboardMes(mes) {
  var chave = String(mes || "").trim();
  if (!/^(\d{4}-\d{2}|sem-data)$/.test(chave)) throw new Error('Mes invalido: ' + mes);
  var json = lerDoCacheRAM(pgChaveRamMesDashboard_(chave));
  if (json && json !== "[]") return json;
  json = lerJSONDoDrive(pgArquivoMesDashboard_(chave), true);
  if (json && json !== "[]") {
    salvarNoCacheRAM(pgChaveRamMesDashboard_(chave), json);
    return json;
  }
  throw new Error('Fatia ' + pgArquivoMesDashboard_(chave) + ' indisponivel.');
}

// Transporta os mesmos JSONs em respostas pequenas. O manifesto reutiliza os
// chunks de 45 mil caracteres do cache mensal e confere seu conteudo antes de
// servir cada parte, inclusive quando uma atualizacao ocorre durante a leitura.
const PG_DASHBOARD_PARTE_MAX = 500000;
const PG_DASHBOARD_CHUNK_RAM = 45000;

function pgHashParteDashboard_(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8)
    .map(function(byte) { return ('0' + (byte & 255).toString(16)).slice(-2); }).join('');
}

function pgPrepararPartesDashboard_(mes) {
  var json = getDadosDashboardMes(mes);
  if (!Array.isArray(JSON.parse(json))) throw new Error('Fatia mensal invalida: ' + mes);
  var manifesto = { identidade: pgHashParteDashboard_(json), totalCaracteres: json.length, hashes: [] };
  for (var inicio = 0; inicio < json.length; inicio += PG_DASHBOARD_CHUNK_RAM) {
    manifesto.hashes.push(pgHashParteDashboard_(json.substring(inicio, inicio + PG_DASHBOARD_CHUNK_RAM)));
  }
  if (salvarNoCacheRAM(pgChaveRamMesDashboard_(mes), json)) {
    try {
      CacheService.getScriptCache().put(pgChaveRamMesDashboard_(mes) + '_partes_manifesto',
        JSON.stringify(manifesto), 21600);
    } catch (e) {} // O cache em RAM e opcional; a resposta continua completa.
  }
  return { json: json, manifesto: manifesto };
}

function getDadosDashboardMesParte(mes, inicio, identidadeEsperada) {
  var chave = String(mes || '').trim();
  if (!/^(\d{4}-\d{2}|sem-data)$/.test(chave)) throw new Error('Mes invalido: ' + mes);
  if (!Number.isSafeInteger(inicio) || inicio < 0) throw new Error('Inicio da parte invalido.');
  var esperado = String(identidadeEsperada || '');
  var cache;
  var manifesto;
  var jsonParte;
  try {
    cache = CacheService.getScriptCache();
    manifesto = JSON.parse(cache.get(pgChaveRamMesDashboard_(chave) + '_partes_manifesto') || 'null');
  } catch (e) {}
  if (!manifesto || !Array.isArray(manifesto.hashes) ||
      !/^[a-f0-9]{64}$/.test(String(manifesto.identidade || '')) ||
      !Number.isSafeInteger(manifesto.totalCaracteres) || manifesto.totalCaracteres < 1 ||
      manifesto.hashes.length !== Math.ceil(manifesto.totalCaracteres / PG_DASHBOARD_CHUNK_RAM)) {
    manifesto = null;
  }
  if (manifesto && esperado && manifesto.identidade !== esperado) {
    throw new Error('O cache do mes mudou durante o carregamento: ' + chave);
  }
  if (manifesto && inicio < manifesto.totalCaracteres) {
    var fim = Math.min(inicio + PG_DASHBOARD_PARTE_MAX, manifesto.totalCaracteres);
    var primeiro = Math.floor(inicio / PG_DASHBOARD_CHUNK_RAM);
    var ultimo = Math.floor((fim - 1) / PG_DASHBOARD_CHUNK_RAM);
    var keys = [];
    for (var i = primeiro; i <= ultimo; i++) keys.push(pgChaveRamMesDashboard_(chave) + '_chunk_' + i);
    try {
      var chunks = cache.getAll(keys);
      var partes = [];
      for (var j = 0; j < keys.length; j++) {
        var chunk = chunks[keys[j]];
        if (typeof chunk !== 'string' || pgHashParteDashboard_(chunk) !== manifesto.hashes[primeiro + j]) {
          partes = null;
          break;
        }
        partes.push(chunk);
      }
      if (partes) jsonParte = partes.join('').substring(inicio - primeiro * PG_DASHBOARD_CHUNK_RAM,
        fim - primeiro * PG_DASHBOARD_CHUNK_RAM);
    } catch (e) {}
  }
  if (jsonParte === undefined) {
    var preparado = pgPrepararPartesDashboard_(chave);
    manifesto = preparado.manifesto;
    if (esperado && manifesto.identidade !== esperado) {
      throw new Error('O cache do mes mudou durante o carregamento: ' + chave);
    }
    if (inicio >= manifesto.totalCaracteres) throw new Error('Inicio fora da fatia mensal: ' + chave);
    jsonParte = preparado.json.substring(inicio, inicio + PG_DASHBOARD_PARTE_MAX);
  }
  var proximo = inicio + jsonParte.length;
  return { mes: chave, inicio: inicio, totalCaracteres: manifesto.totalCaracteres,
    identidade: manifesto.identidade, json: jsonParte,
    proximo: proximo < manifesto.totalCaracteres ? proximo : null };
}

// A separação usa os mesmos registros já publicados, sem reprocessar PCP,
 // sem mudar volumes/regras e sem trazer a planilha viva para a abertura.
function pgDashboardEhV2_(l) {
  return String(l && (l.ENVIO || l.Envio) || '').trim().toUpperCase() === 'V2';
}
function pgDashboardContextoEnvio_(mes, grupo, geracao) {
  if (!['V2','LEGADO'].includes(grupo)) throw new Error('Envio de dashboard inválido.');
  if (!/^(\d{4}-\d{2}|sem-data)$/.test(String(mes))) throw new Error('Mês inválido.');
  var indice = JSON.parse(getDadosDashboardIndice());
  if (!geracao || indice.geradoEm !== geracao) throw new Error('A geração do dashboard mudou. Atualize o portal.');
  var item = indice.meses.find(function(m) { return m.mes === mes; });
  if (!item || !Number.isSafeInteger(item.registros)) throw new Error('Mês não localizado no índice.');
  var esperado = item.envios && item.envios[grupo];
  if (!Number.isSafeInteger(esperado)) esperado = null;
  return { item:item, esperado:esperado, geracao:geracao,
    chave:'DADOS_DASH_ENVIO_'+grupo+'_'+mes+'_'+String(geracao) };
}
function pgDashboardJsonEnvio_(mes,grupo,geracao) {
  var ctx = pgDashboardContextoEnvio_(mes,grupo,geracao);
  var json = lerDoCacheRAM(ctx.chave);
  var quantidade = null;
  // Uma fatia de envio tem identidade própria e é reutilizada nas partes.
  if (json) {
    try {
      var linhasCache = JSON.parse(json);
      if (Array.isArray(linhasCache) && (ctx.esperado===null||linhasCache.length===ctx.esperado) &&
          linhasCache.every(function(l){return pgDashboardEhV2_(l)===(grupo==='V2');})) quantidade=linhasCache.length;
    } catch(e) {}
  }
  if (quantidade===null) {
    if(ctx.esperado===0){json='[]';quantidade=0;}
    else {
      var original=JSON.parse(getDadosDashboardMes(mes));
      if(!Array.isArray(original)||original.length!==ctx.item.registros)
        throw new Error('Quantidade do mês diverge do índice: '+mes);
      var fatia=original.filter(function(l){return pgDashboardEhV2_(l)===(grupo==='V2');});
      quantidade=fatia.length;
      if(ctx.esperado!==null&&quantidade!==ctx.esperado)
        throw new Error('Quantidade do envio diverge do índice: '+mes+' '+grupo);
      json=JSON.stringify(fatia);
      // Para índices anteriores à separação, a contagem também é validada
      // no navegador somando os dois grupos do mesmo mês.
      if(JSON.parse(getDadosDashboardIndice()).geradoEm!==geracao)
        throw new Error('A geração do dashboard mudou durante a leitura.');
      salvarNoCacheRAM(ctx.chave,json);
    }
  }
  return {mes:mes,grupo:grupo,geradoEm:geracao,registros:quantidade,totalMes:ctx.item.registros,json:json};
}
// Transporte compacto de uma fatia publicada. Lê o JSON no Drive uma vez,
 // preserva os campos e evita dezenas de chamadas para um único mês grande.
function getDadosDashboardMesEnvioCompactado(mes,grupo,geracao) {
  var ctx=pgDashboardContextoEnvio_(mes,grupo,geracao);
  var original=JSON.parse(lerJSONDoDrive(pgArquivoMesDashboard_(mes),true));
  if(!Array.isArray(original)||original.length!==ctx.item.registros)
    throw Error('Quantidade do mês diverge do índice: '+mes);
  var fatia=original.filter(function(l){return pgDashboardEhV2_(l)===(grupo==='V2');});
  if(ctx.esperado!==null&&fatia.length!==ctx.esperado)
    throw Error('Quantidade do envio diverge do índice: '+mes+' '+grupo);
  if(JSON.parse(getDadosDashboardIndice()).geradoEm!==geracao)
    throw Error('A geração do dashboard mudou durante a leitura.');
  var json=JSON.stringify(fatia);
  var dados=Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(json,'application/json')).getBytes());
  return {mes:mes,grupo:grupo,geradoEm:geracao,registros:fatia.length,totalMes:ctx.item.registros,
    compactado:dados,formato:'gzip-base64'};
}
function getDadosDashboardMesEnvio(mes,grupo,geracao) {
  return pgDashboardJsonEnvio_(mes,grupo,geracao);
}
function getDadosDashboardMesEnvioParte(mes,grupo,geracao,inicio,identidadeEsperada) {
  if(!Number.isSafeInteger(inicio)||inicio<0)throw new Error('Início de parte inválido.');
  var ctx=pgDashboardContextoEnvio_(mes,grupo,geracao);
  var json=lerDoCacheRAM(ctx.chave), manifesto;
  // A identidade de transporte inclui a geração e o conteúdo exato da fatia.
  // Releitura da fatia após expiração da RAM não permite misturar versões.
  try {manifesto=JSON.parse(CacheService.getScriptCache().get(ctx.chave+'_manifesto')||'null');}catch(e){}
  if(!json||!manifesto||manifesto.totalCaracteres!==json.length){
    var pacote=pgDashboardJsonEnvio_(mes,grupo,geracao);
    json=pacote.json;
    manifesto={totalCaracteres:json.length,identidade:pgHashParteDashboard_(json),registros:pacote.registros};
    try{CacheService.getScriptCache().put(ctx.chave+'_manifesto',JSON.stringify(manifesto),21600);}catch(e){}
  }else if(pgHashParteDashboard_(json)!==manifesto.identidade){
    throw new Error('A fatia do envio mudou durante o carregamento.');
  }
  if(identidadeEsperada&&manifesto.identidade!==identidadeEsperada)throw new Error('A fatia do envio mudou durante o carregamento.');
  if(inicio>=json.length)throw new Error('Início fora da fatia do envio.');
  var trecho=json.substring(inicio,inicio+PG_DASHBOARD_PARTE_MAX),fim=inicio+trecho.length;
  return {mes:mes,grupo:grupo,geradoEm:geracao,inicio:inicio,identidade:manifesto.identidade,
    totalCaracteres:json.length,registros:manifesto.registros,totalMes:ctx.item.registros,json:trecho,
    proximo:fim<json.length?fim:null};
}

// Junta todas as fatias. Usado por chamadores antigos; o portal carrega mes a mes.
function pgJuntarFatiasDashboard_() {
  var indice;
  try { indice = JSON.parse(getDadosDashboardIndice()); } catch (e) { return ""; }
  var partes = [];
  indice.meses.forEach(function(item) {
    var json = getDadosDashboardMes(item.mes);
    if (json && json !== "[]") partes.push(json.replace(/^\s*\[/, '').replace(/\]\s*$/, ''));
  });
  var corpo = partes.filter(function(p) { return p.trim() !== ""; }).join(',');
  return corpo ? '[' + corpo + ']' : "";
}

// Envia o JSON já armazenado, evitando desserializar e serializar milhares de registros no RPC.
function getDadosDashboardInicial() {
  var json = lerDoCacheRAM('DADOS_DASHBOARD');
  if (json && json !== "[]") return json;
  json = pgJuntarFatiasDashboard_();
  if (!json) {
    json = lerJSONDoDrive(CACHE_DASHBOARD_ATIVO);
    if (!json || json === "[]") json = lerJSONDoDrive(CACHE_DASHBOARD_TMP);
  }
  if (json && json !== "[]") {
    salvarNoCacheRAM('DADOS_DASHBOARD', json);
    return json;
  }
  throw new Error('Cache do dashboard indisponivel. Nao foi feita leitura da planilha viva no carregamento inicial.');
}

function getMetadadosCachePortal() {
  try {
    var pasta = DriveApp.getFolderById(PASTA_CACHE_ID);
    var arquivos = pasta.getFilesByName(CACHE_DASHBOARD_INDICE);
    if (!arquivos.hasNext()) arquivos = pasta.getFilesByName(CACHE_DASHBOARD_ATIVO);
    if (!arquivos.hasNext()) arquivos = pasta.getFilesByName(CACHE_DASHBOARD_TMP);
    var atualizadoEm = arquivos.hasNext() ? arquivos.next().getLastUpdated().toISOString() : "";
    return {
      atualizadoEm: atualizadoEm,
      consultadoEm: new Date().toISOString()
    };
  } catch (e) {
    console.error('[cache] Metadados: ' + e.message);
    return {
      atualizadoEm: "",
      consultadoEm: new Date().toISOString(),
      erro: e.message
    };
  }
}

function getDadosDashboard_Cache() {
  var json = getDadosDashboardInicial();
  try { return JSON.parse(json); } catch (e) { return json; }
}

function atualizarCacheDashboard(dadosPreparados, semAgendarSasAdapt) {
  var inicio = Date.now();
  console.log('[cache] Dashboard: iniciando leitura das planilhas');
  var dadosPCP;
  try { dadosPCP = Array.isArray(dadosPreparados) ? dadosPreparados : (pgV2DiretoAtivo_() ? pgV2PrepararDashboardDireto_() : _processarDadosDashboardBruto()); } catch (e) {
    if (e.refNoCabecalhoDashboard) return pgAdiarDashboardPorRef_(e);
    throw e;
  }
  console.log('[cache] Dashboard: leitura concluida, ' + dadosPCP.length + ' registros');
  if (!dadosPCP.length) throw new Error('Dashboard sem registros. Cache anterior preservado.');

  var agrupado = pgAgruparDashboardPorMes_(dadosPCP);
  var meses = pgOrdenarMeses_(Object.keys(agrupado.grupos));
  console.log('[cache] Dashboard: fatiando por ' + (agrupado.coluna || COLUNA_MES_DASHBOARD) + ' -> ' + meses.length + ' meses');

  var indice = { colunaBase: agrupado.coluna || COLUNA_MES_DASHBOARD, registros: dadosPCP.length,
    geradoEm: new Date().toISOString(), meses: [] };

  meses.forEach(function(mes) {
    var fatia = agrupado.grupos[mes];
    var arquivo = pgArquivoMesDashboard_(mes);
    if (!salvarJSONNoDrive(arquivo, fatia)) {
      throw new Error('Falha ao gravar ' + arquivo + '. Consulte o erro do Drive acima.');
    }
    salvarNoCacheRAM(pgChaveRamMesDashboard_(mes), JSON.stringify(otimizarPayload(fatia)));
    var v2 = fatia.reduce(function(n,l) { return n + (pgDashboardEhV2_(l) ? 1 : 0); }, 0);
    indice.meses.push({ mes: mes, registros: fatia.length, arquivo: arquivo,
      envios: { V2: v2, LEGADO: fatia.length - v2 } });
  });

  if (!salvarJSONNoDrive(CACHE_DASHBOARD_INDICE, indice)) {
    throw new Error('Falha ao gravar ' + CACHE_DASHBOARD_INDICE + '. Fatias gravadas, indice anterior preservado.');
  }
  salvarNoCacheRAM('DADOS_DASHBOARD_INDICE', JSON.stringify(indice));
  if (typeof pgPreparacaoCache_ === 'undefined' || !pgPreparacaoCache_) {
    // O monolito em RAM vira obsoleto: o portal passa a ler fatia por fatia.
    try { CacheService.getScriptCache().remove('DADOS_DASHBOARD_metadata'); } catch (e) {}
    pgRemoverFatiasObsoletas_(meses);
  }

  if (!semAgendarSasAdapt && (typeof pgPreparacaoCache_ === 'undefined' || !pgPreparacaoCache_)) pgAgendarTempSasAdapt_();
  console.log('[cache] Dashboard: ' + meses.length + ' fatias atualizadas em ' + ((Date.now() - inicio) / 1000) + 's');
  return { registros: dadosPCP.length, meses: indice.meses };
}

// Reaquece o cache em RAM a partir das fatias publicadas no Drive.
function publicarCacheDashboardAtual() {
  var indiceJson = lerJSONDoDrive(CACHE_DASHBOARD_INDICE);
  if (!indiceJson || indiceJson === "[]") throw new Error(CACHE_DASHBOARD_INDICE + ' indisponivel.');
  var indice = JSON.parse(indiceJson);
  salvarNoCacheRAM('DADOS_DASHBOARD_INDICE', indiceJson);
  var aquecidos = [];
  indice.meses.forEach(function(item) {
    var json = lerJSONDoDrive(item.arquivo || pgArquivoMesDashboard_(item.mes));
    if (json && json !== "[]") {
      salvarNoCacheRAM(pgChaveRamMesDashboard_(item.mes), json);
      aquecidos.push(item.mes);
    }
  });
  return { publicado: true, meses: aquecidos, registros: indice.registros };
}

function pgAtualizarArquivoCache_(arquivo, carregar) {
  console.log('[cache] Iniciando ' + arquivo);
  var dados = carregar();
  if (!dados || dados._ERRO_CRITICO || (Array.isArray(dados) && dados.some(function(r) { return r && r.erro; }))) {
    throw new Error('Dados invalidos para ' + arquivo + '. Cache anterior preservado.');
  }
  if (!salvarJSONNoDrive(arquivo, dados)) throw new Error('Falha ao gravar ' + arquivo);
}

// cache_pre_producao.json (Resumo Executivo) e gerado pelo projeto do Resumo Executivo.

function atualizarCacheMapa() {
  pgAtualizarArquivoCache_('cache_mapa.json', pgV2DiretoAtivo_() ? pgV2MapaDiretoComLegado_ : getDadosMapaSaida);
  return atualizarAcompanhamentoMapa();
}

function atualizarTodoOCache() {
  var falhas = [];
  try {
    var dashboard = atualizarCacheDashboard(undefined, true);
    if (dashboard && dashboard.motivo === 'REF_NO_CABECALHO') return dashboard;
  } catch (e) {
    console.error('[cache] Dashboard: ' + e.message);
    falhas.push('cache_dashboard.json: ' + e.message);
  }
  var etapas = [
    ['cache_cockpit.json', getDadosCockpit],
    ['cache_alocacao.json', getDadosAlocacao],
    ['cache_chamados.json', getDadosChamados],
    ['cache_caixas.json', getDadosCaixas],
    ['cache_mapa.json', pgV2DiretoAtivo_() ? pgV2MapaDiretoComLegado_ : getDadosMapaSaida],
    ['cache_observacoes.json', pgBuscarHistoricoObsGiroCacheSeguro_]
  ];
  etapas.forEach(function(etapa) {
    try { pgAtualizarArquivoCache_(etapa[0], etapa[1]); } catch (e) {
      console.error('[cache] ' + etapa[0] + ': ' + e.message);
      falhas.push(etapa[0] + ': ' + e.message);
    }
  });
  try { pgTempSasAdaptNoCacheGeral_(); }
  catch (e) {
    console.error('[cache] SAS Adapt: ' + e.message);
    falhas.push('cache_temp_sas_adapt.json: ' + e.message);
  }
  if (falhas.length) throw new Error('Caches com falha: ' + falhas.join(' | '));
  if (typeof atualizarAcompanhamentoMapa === 'function') atualizarAcompanhamentoMapa();
  console.log('[cache] Todos os caches atualizados');
}

function atualizarCacheObservacoes() {
  pgAtualizarArquivoCache_('cache_observacoes.json',pgBuscarHistoricoObsGiroCacheSeguro_);
  return {success:true};
}

function getDadosAlocacao_Cache() { return JSON.parse(lerJSONDoDrive("cache_alocacao.json")); }
function getDadosCaixas_Cache() { return JSON.parse(lerJSONDoDrive("cache_caixas.json")); }
function getDadosChamados_Cache() { return JSON.parse(lerJSONDoDrive("cache_chamados.json")); }
function getDadosCockpit_Cache() { return JSON.parse(lerJSONDoDrive("cache_cockpit.json")); }
function getDadosMapaSaida_Cache() {
  try {
    var json = lerJSONDoDrive("cache_mapa.json", true);
    if (!json || json === "[]") throw new Error('cache_mapa.json nao encontrado. Execute atualizarCacheMapa.');
    var mapa = JSON.parse(json);
    return pgComplementarEventosTPMapa_(mapa, json);
  } catch (e) {
    console.error('[cache] Mapa de Saida: ' + e.message);
    return { __agendaTPCompleta: false, __erroAgendaTP: e.message };
  }
}
function buscarHistoricoObsGiro_Cache() { return buscarHistoricoObsGiro(); }
function getDadosPreProducao_Cache() { return JSON.parse(lerJSONDoDrive("cache_pre_producao.json")); }

function otimizarPayload(dados) {
  if (!Array.isArray(dados)) return dados;
  return dados.map(function(registro) {
    var limpo = {};
    for (var chave in registro) {
      if (!(String(chave).indexOf("Col") === 0 && registro[chave] === "")) {
        limpo[chave] = registro[chave];
      }
    }
    return limpo;
  });
}








// EXPORTADOR NATIVO GOOGLE SHEETS
function exportarGiroGSheets(dados) {
  try {
    var ss = SpreadsheetApp.create("Giro_Semanal_Pendencias_" + Utilities.formatDate(new Date(), "GMT-3", "dd_MM_yyyy_HHmm"));
    var sheet = ss.getActiveSheet();
    sheet.setName("Pendencias_Giro");
    
    var header = ["Gráfica", "Marca", "Série", "Status Geral", "Etapa Pendente", "Qtd SKUs", "Tiragem Total"];
    sheet.appendRow(header);
    sheet.getRange(1, 1, 1, header.length).setFontWeight("bold").setBackground("#059669").setFontColor("#ffffff");
    
    if (dados && dados.length > 0) {
      var rows = dados.map(function(r) {
        return [r.grafica || "", r.marca || "", r.serie || "", r.status || "", r.pendencia || "", r.qtd || 0, r.tiragemTotal || 0];
      });
      sheet.getRange(2, 1, rows.length, header.length).setValues(rows);
    }
    
    sheet.autoResizeColumns(1, header.length);
    return { success: true, url: ss.getUrl() };
  } catch(e) {
    return { success: false, error: e.toString() };
  }
}

// =========================================================================
// MÓDULO DE DISPARO DE E-MAIL E CONSOLIDAÇÃO (GIRO SEMANAL) - V3 (SHEETS)
// =========================================================================
function enviarEmailsPendenciasGiro(dados) {
  try {
    // Trava de Segurança no Servidor
    var usuarioAtual = Session.getActiveUser().getEmail();
    if (usuarioAtual && usuarioAtual.toLowerCase() !== "leonardo.pereira@arcoeducacao.com.br") {
      return { success: false, error: "Acesso Negado: Apenas Leonardo Pereira pode disparar estes e-mails." };
    }
    var ssId = "1QqtNrdqJftDYT8LnfiPJmFUWZbkeoPcF2av2wUobxLM";
    var ss = SpreadsheetApp.openById(ssId);
    
    // 1. Limpar e preencher a aba "Pendencias" da linha 2 em diante (Consolidado)
    var abaPend = ss.getSheetByName("Pendencias");
    if (abaPend) {
      var ultimaLinha = abaPend.getLastRow();
      if (ultimaLinha > 1) {
        abaPend.getRange(2, 1, ultimaLinha - 1, abaPend.getLastColumn()).clearContent(); 
      }
      if (dados && dados.length > 0) {
        var linhas = dados.map(function(d) {
          return [d.grafica, d.sku, d.marca, d.serie, d.desc, d.pendencia, d.dias, d.tiragem];
        });
        abaPend.getRange(2, 1, linhas.length, 8).setValues(linhas);
      }
    }
    
    if (!dados || dados.length === 0) return { success: true, count: 0 };

    // 2. Mapear os destinatários da Aba "Email"
    var abaEmail = ss.getSheetByName("Email");
    var mapEmails = {};
    if (abaEmail) {
      var emailsData = abaEmail.getDataRange().getValues();
      for (var i = 1; i < emailsData.length; i++) {
        var g = String(emailsData[i][0]).trim().toUpperCase();
        var e = String(emailsData[i][1]).trim();
        if (g && e) mapEmails[g] = e;
      }
    }
    
    // 3. Agrupar dados por gráfica
    var grupos = {};
    dados.forEach(function(d) {
       var g = String(d.grafica || "N/A").toUpperCase();
       if (!grupos[g]) grupos[g] = { skus: 0, tiragem: 0, itens: [] };
       grupos[g].skus++;
       grupos[g].tiragem += Number(d.tiragem) || 0;
       grupos[g].itens.push(d);
    });
    
    var emailCCMaster = "leonardo.pereira@arcoeducacao.com.br";
    var enviosDisparados = 0;
    
    // 4. Disparar e-mail APENAS para as gráficas mapeadas
    Object.keys(grupos).forEach(function(g) {
        var destinatario = mapEmails[g];
        if (!destinatario) return;
        
        var info = grupos[g];
        
        // 4.1 CRIAR PLANILHA GOOGLE SHEETS EXCLUSIVA PARA A GRÁFICA
        var nomeArquivo = "Backlog_Producao_" + g + "_" + Utilities.formatDate(new Date(), "GMT-3", "dd_MM_yyyy");
        var novaSs = SpreadsheetApp.create(nomeArquivo);
        var novaAba = novaSs.getActiveSheet();
        novaAba.setName("Pendencias");
        
        var cabecalho = ["Gráfica", "SKU", "Marca", "Série", "Descrição", "Etapa Pendente", "Dias de Atraso", "Tiragem"];
        novaAba.appendRow(cabecalho);
        novaAba.getRange(1, 1, 1, cabecalho.length).setFontWeight("bold").setBackground("#0f172a").setFontColor("#ffffff");
        
        // Ordenar itens do mais atrasado pro menos atrasado (negativos)
        info.itens.sort(function(a, b) { return a.dias - b.dias; }); 
        
        var linhasGrafica = info.itens.map(function(item) {
            return [item.grafica, item.sku, item.marca, item.serie, item.desc, item.pendencia, item.dias, item.tiragem];
        });
        
        novaAba.getRange(2, 1, linhasGrafica.length, cabecalho.length).setValues(linhasGrafica);
        novaAba.autoResizeColumns(1, cabecalho.length);
        
        // Tenta compartilhar para qualquer pessoa com o link poder ler
        try { DriveApp.getFileById(novaSs.getId()).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch(e) {}
        
        var linkPlanilha = novaSs.getUrl();
        
        // 4.2 CONSTRUIR O HTML DO EMAIL
        var html = "<div style='font-family: Arial, sans-serif; color: #333; max-width: 650px; margin: auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;'>";
        html += "<div style='background-color: #0f172a; padding: 20px; text-align: center;'><h2 style='color: #ffffff; margin: 0;'>🚨 Relatório de Pendências (Backlog V1)</h2><p style='color: #94a3b8; margin: 5px 0 0 0; font-size: 14px;'>Gráfica: <b>" + g + "</b></p></div>";
        html += "<div style='padding: 20px;'>";
        html += "<p style='font-size: 14px;'>Olá, seguem as pendências de <b>Produção (Envio V1)</b> mapeadas no Backlog que requerem atualização no <b>PCP</b>.</p>";
        
        html += "<div style='display: flex; gap: 15px; margin: 25px 0;'>";
        html += "<div style='flex: 1; background: #f8fafc; padding: 15px; border-radius: 8px; border-left: 4px solid #3b82f6; text-align: center;'><b style='color: #64748b; font-size: 12px; text-transform: uppercase;'>SKUs Atrasados:</b> <span style='font-size: 24px; display: block; color: #1e40af; font-weight: bold; margin-top: 5px;'>" + info.skus + "</span></div>";
        html += "<div style='flex: 1; background: #f8fafc; padding: 15px; border-radius: 8px; border-left: 4px solid #ef4444; text-align: center;'><b style='color: #64748b; font-size: 12px; text-transform: uppercase;'>Tiragem Atrasada:</b> <span style='font-size: 24px; display: block; color: #b91c1c; font-weight: bold; margin-top: 5px;'>" + info.tiragem.toLocaleString('pt-BR') + "</span></div>";
        html += "</div>";

        // Botão para a Planilha do Google
        html += "<div style='text-align: center; margin: 20px 0;'>";
        html += "<a href='" + linkPlanilha + "' style='background-color: #10b981; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block; font-size: 14px;'>📊 Acessar Planilha de Pendências</a>";
        html += "</div>";
        
        html += "<h3 style='color: #334155; border-bottom: 1px solid #cbd5e1; padding-bottom: 5px;'>Top 10 Itens Críticos (Por Dias de Atraso):</h3>";
        html += "<table style='width: 100%; border-collapse: collapse; font-size: 11px; text-align: left; margin-top: 10px;'>";
        html += "<tr style='background: #f1f5f9;'><th style='padding: 8px; border-bottom: 2px solid #cbd5e1;'>SKU / Marca</th><th style='padding: 8px; border-bottom: 2px solid #cbd5e1;'>Etapa Pendente</th><th style='padding: 8px; border-bottom: 2px solid #cbd5e1; text-align: center;'>Atraso</th><th style='padding: 8px; border-bottom: 2px solid #cbd5e1; text-align: right;'>Tiragem</th></tr>";
        
        var topItens = info.itens.slice(0, 10);
        topItens.forEach(function(item) {
            html += "<tr style='border-bottom: 1px solid #e2e8f0;'>";
            html += "<td style='padding: 8px; color: #0f172a;'><strong style='display: block;'>" + item.sku + "</strong><span style='color: #64748b; font-size: 9px;'>" + item.marca + " | " + item.serie + "</span></td>";
            html += "<td style='padding: 8px; color: #475569;'>" + item.pendencia + "</td>";
            html += "<td style='padding: 8px; text-align: center; color: #dc2626; font-weight: bold;'>" + item.dias + " d</td>";
            html += "<td style='padding: 8px; text-align: right; font-weight: bold; color: #334155;'>" + Number(item.tiragem).toLocaleString('pt-BR') + "</td>";
            html += "</tr>";
        });
        
        html += "</table>";
        html += "<p style='margin-top: 25px; font-size: 11px; color: #94a3b8; text-align: center; background: #f8fafc; padding: 10px; border-radius: 6px;'>Acesse a planilha no link acima para ver a lista completa de " + info.skus + " SKUs.</p>";
        html += "</div></div>";
        
        MailApp.sendEmail({
            to: destinatario,
            cc: emailCCMaster,
            subject: "🚨 Backlog de Produção Gráfica (V1) - " + g,
            htmlBody: html
        });
        
        enviosDisparados++;
    });
    
    return { success: true, count: enviosDisparados };
  } catch(e) {
    return { success: false, error: e.toString() };
  }
}

// =========================================================================
// GERADOR DE PLANILHA - EXATAMENTE O QUE ESTÁ FILTRADO NA TELA
// =========================================================================
// Resumo do Giro: somente itens efetivamente atrasados nos filtros exportados.
// Mantém o analítico intacto, sem transformar a planilha em um consolidado.
function pgResumoAtrasosGiro(dados) {
  var graficas = new Map();
  (dados || []).forEach(function(d) {
    var dias = Number(d.dias);
    var status = String(d.status || '').trim().toUpperCase();
    if (!isFinite(dias) || dias >= 0 ||
        (status !== 'EM ABERTO' && status !== 'COLETADO A MENOS')) return;
    var volume = Number(d.tiragem);
    if (!isFinite(volume) || volume <= 0) return;
    var grafica = String(d.grafica || '(Sem gráfica)').trim();
    var marca = String(d.marca || '(Sem marca)').trim();
    var serie = String(d.serie || '(Sem série)').trim();
    var cd = String(d.cd || '(Sem CD)').trim();
    var analista = String(d.analista || '').trim();
    var time = String(d.time || '').trim();
    var chave = JSON.stringify([marca, serie, cd, analista, time]);
    if (!graficas.has(grafica)) graficas.set(grafica, { grafica: grafica, total: 0, skus: new Set(), grupos: new Map(), pior: 0 });
    var g = graficas.get(grafica);
    if (!g.grupos.has(chave)) g.grupos.set(chave, {
      marca: marca, serie: serie, cd: cd, analista: analista, time: time,
      total: 0, skus: new Set(), pior: 0
    });
    var detalhe = g.grupos.get(chave);
    g.total += volume;
    detalhe.total += volume;
    var sku = String(d.sku || '').trim();
    if (sku) { g.skus.add(sku); detalhe.skus.add(sku); }
    g.pior = Math.max(g.pior, Math.abs(dias));
    detalhe.pior = Math.max(detalhe.pior, Math.abs(dias));
  });
  return Array.from(graficas.values()).sort(function(a,b) {
    return b.total-a.total || a.grafica.localeCompare(b.grafica,'pt-BR');
  }).map(function(g) {
    g.detalhes = Array.from(g.grupos.values()).sort(function(a,b) {
      return b.total-a.total || a.marca.localeCompare(b.marca,'pt-BR') ||
        a.serie.localeCompare(b.serie,'pt-BR') || a.cd.localeCompare(b.cd,'pt-BR');
    });
    return g;
  });
}

function gerarPlanilhaGiroFiltrado(dados, opcoes) {
  try {
    // Não aceitar e-mail informado pelo navegador: a identidade precisa
    // vir da sessão autenticada no servidor.
    var solicitante = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
    if (!solicitante || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(solicitante)) {
      throw new Error('Não foi possível identificar o usuário. A exportação não foi criada.');
    }
    var nomeArquivo = "Giro_Filtrado_" + Utilities.formatDate(new Date(), "GMT-3", "dd_MM_yyyy_HHmm");
    var ss = SpreadsheetApp.create(nomeArquivo);
    var criarResumoGiro = !!(opcoes && opcoes.resumoGiro === true);
    var exportarTelaGiro = criarResumoGiro && Array.isArray(opcoes.gruposGiro);
    var resumo = criarResumoGiro ? ss.getActiveSheet() : null;
    if (resumo) resumo.setName("Resumo_Atrasos");
    var aba = resumo ? ss.insertSheet("Giro_Filtrado") : ss.getActiveSheet();
    if (!resumo) aba.setName("Giro_Filtrado");

    dados = Array.isArray(dados) ? dados.slice() : [];
    if (exportarTelaGiro) {
      ss.setSpreadsheetLocale('pt_BR');
      pgEscreverAbaTelaGiro_(aba, dados, [
        ['Gráfica', 'grafica'], ['Marca', 'marca'], ['Série', 'serie'], ['CD', 'cd'],
        ['Envio', 'envio'], ['Kit PCP', 'kitPcp'], ['SKU', 'sku'], ['Descrição', 'desc'],
        ['Status', 'status'], ['Etapa Pendente', 'pendencia'],
        ['Dias de Atraso', 'dias', '#,##0'], ['Tiragem pendente', 'tiragem', '#,##0'],
        ['Tiragem total', 'tiragemOriginal', '#,##0'], ['Tiragem coletada', 'tiragemColetada', '#,##0'],
        ['% coletado', 'percentualColetado', '0.00%'],
        ['Mapa de saída', 'mapasSaida'], ['NF Venda', 'nfsVenda'],
        ['Observações (Ação / Motivo)', 'observacaoGeral'],
        ['Observação Específica do SKU', 'observacaoSku'], ['Nova data', 'novaData', 'dd/mm/yyyy'],
        ['Analista', 'analista'], ['Time', 'time'], ['Tipo', 'tipo'],
        ['Cliente personalizado', 'clientePersonalizado']
      ]);
      pgEscreverAbaTelaGiro_(ss.insertSheet("Giro_Grupos"), opcoes.gruposGiro, [
        ['Gráfica', 'grafica'], ['Marca', 'marca'], ['Série', 'serie'], ['CD', 'cd'],
        ['Envio', 'envio'], ['Status Geral', 'status'], ['Etapa Pendente', 'pendencia'],
        ['SKUs pendentes', 'qtdSkusPendentes', '#,##0'], ['SKUs totais', 'qtdSkusTotal', '#,##0'],
        ['SKUs coletados', 'qtdSkusColetados', '#,##0'], ['Tiragem pendente', 'tiragemTotal', '#,##0'],
        ['Tiragem total', 'tiragemPrevistaTotal', '#,##0'],
        ['Tiragem coletada', 'tiragemColetadaTotal', '#,##0'], ['% coletado', 'percentualColetado', '0.00%'],
        ['Observações (Ação / Motivo)', 'observacaoGeral'], ['Nova data', 'novaData', 'dd/mm/yyyy']
      ]);
    } else {
      // As outras visões mantêm a exportação e a ordenação anteriores.
      dados.sort(function(a, b) { return a.dias - b.dias; });

      // As observações ficam nas abas históricas do Giro, não na base PCP.
      // Os outros pontos de entrada consultam a fonte no momento da exportação.
      var temChavesObs = dados.some(function(d) { return d.chaveMaster || d.chaveSku; });
      var historico = temChavesObs ? buscarHistoricoObsGiro() : {master:{}, sku:{}};
      var notaMaisRecente = function(escopo, chave) {
        var registros = (historico[escopo] || {})[String(chave || '')] || [];
        return registros.length ? String(registros[0].obs || '').trim() : '';
      };
      var observacoes = dados.map(function(d) {
        var geral = notaMaisRecente('master', d.chaveMaster);
        var sku = notaMaisRecente('sku', d.chaveSku);
        if (geral && sku && geral !== sku) return 'Geral: ' + geral + '\nSKU: ' + sku;
        return sku || geral || '';
      });
      var temObservacoes = observacoes.some(function(nota) { return !!nota; });

      var cabecalho = ["Gráfica", "Marca", "Série", "CD", "SKU", "Descrição",
          "Status Geral", "Etapa Pendente", "Dias de Atraso", "Tiragem",
          "Analista", "Time", "Tipo", "Cliente personalizado"];
      if (temObservacoes) cabecalho.push("Observações");
      aba.appendRow(cabecalho);
      aba.getRange(1, 1, 1, cabecalho.length).setFontWeight("bold").setBackground("#0f172a").setFontColor("#ffffff");

      var linhas = dados.map(function(d, i) {
        var linha = [d.grafica, d.marca, d.serie, d.cd || '', d.sku, d.desc,
            d.status, d.pendencia, d.dias, d.tiragem,
            d.analista || '', d.time || '', d.tipo || '', d.clientePersonalizado || ''];
        if (temObservacoes) linha.push(observacoes[i]);
        return linha;
      });

      if (linhas.length > 0) {
        aba.getRange(2, 1, linhas.length, cabecalho.length).setValues(linhas);
      }
      aba.autoResizeColumns(1, cabecalho.length);
      aba.setFrozenRows(1);
    }

    if (resumo) {
      var agrupado = pgResumoAtrasosGiro(dados);
      var titulosResumo = ["Gráfica", "Marca", "Série", "CD", "Qtd. SKUs",
          "Tiragem atrasada", "Maior atraso (dias)", "Analista", "Time"];
      resumo.getRange(1, 1, 1, titulosResumo.length).setValues([titulosResumo])
          .setFontWeight("bold").setBackground("#0f172a").setFontColor("#ffffff");
      resumo.setFrozenRows(1);

      // Um subtotal por gráfica, seguido dos recortes marca x série x CD.
      // Ordenação decrescente pela tiragem TOTAL atrasada de cada gráfica.
      var linhasResumo = [], subtotais = [];
      agrupado.forEach(function(g) {
        subtotais.push(linhasResumo.length + 2);
        linhasResumo.push([g.grafica, "TOTAL DA GRÁFICA", "", "",
            g.skus.size, g.total, g.pior, "", ""]);
        g.detalhes.forEach(function(d) {
          linhasResumo.push([g.grafica, d.marca, d.serie, d.cd,
              d.skus.size, d.total, d.pior, d.analista, d.time]);
        });
      });
      if (linhasResumo.length) {
        if (exportarTelaGiro) {
          var linhasNecessarias = linhasResumo.length + 1;
          var maxLinhasResumo = resumo.getMaxRows();
          if (linhasNecessarias > maxLinhasResumo) {
            resumo.insertRowsAfter(maxLinhasResumo, linhasNecessarias - maxLinhasResumo);
          }
          linhasResumo = linhasResumo.map(function(linha) {
            return linha.map(function(celula) {
              return typeof celula === 'string' ? pgTextoExportacaoGiro_(celula) : celula;
            });
          });
        }
        resumo.getRange(2, 1, linhasResumo.length, titulosResumo.length)
            .setValues(linhasResumo);
        subtotais.forEach(function(l) {
          resumo.getRange(l, 1, 1, titulosResumo.length)
              .setFontWeight("bold").setBackground("#dbeafe");
        });
        resumo.getRange(2, 5, linhasResumo.length, 3).setNumberFormat("#,##0");
      } else {
        resumo.getRange(2, 1).setValue("Não há itens com prazo vencido entre os registros exportados.");
      }
      resumo.autoResizeColumns(1, titulosResumo.length);
    }
    SpreadsheetApp.flush();

    var arquivo = DriveApp.getFileById(ss.getId());
    var proprietario = String(arquivo.getOwner().getEmail() || '').trim().toLowerCase();
    var transferido = proprietario === solicitante;
    var aviso = '';

    if (!transferido) {
      try {
        // No Google Workspace, a propriedade pode ser transferida ao autor
        // do clique sem alterar a identidade de execução do portal inteiro.
        arquivo.setOwner(solicitante);
        transferido = String(arquivo.getOwner().getEmail() || '').trim().toLowerCase() === solicitante;
      } catch (erroProprietario) {
        // Acesso imediato, caso as políticas do Drive proíbam transferência.
        transferido = false;
      }
      if (!transferido) {
        arquivo.addEditor(solicitante);
        aviso = 'Planilha compartilhada com você para edição. O Google Drive não permitiu transferir a propriedade.';
      }
    }
    var url = ss.getUrl();
    if (exportarTelaGiro) url += '#gid=' + aba.getSheetId();
    return { success: true, url: url, proprietarioTransferido: transferido, aviso: aviso };
  } catch(e) {
    return { success: false, error: e.toString() };
  }
}

function pgTextoExportacaoGiro_(valor) {
  var texto = String(valor == null ? '' : valor);
  // O Sheets interpreta texto iniciado por "=" em setValues como fórmula.
  return /^[\s\u200b]*[=+@'\-]/.test(texto) ? "'" + texto : texto;
}

function pgEscreverAbaTelaGiro_(aba, dados, colunas) {
  var quantidade = dados.length;
  var maxLinhas = aba.getMaxRows(), maxColunas = aba.getMaxColumns();
  if (quantidade + 1 > maxLinhas) aba.insertRowsAfter(maxLinhas, quantidade + 1 - maxLinhas);
  if (colunas.length > maxColunas) aba.insertColumnsAfter(maxColunas, colunas.length - maxColunas);
  aba.appendRow(colunas.map(function(coluna) { return coluna[0]; }));
  aba.getRange(1, 1, 1, colunas.length).setFontWeight("bold").setBackground("#0c2340").setFontColor("#ffffff");
  aba.setFrozenRows(1);
  if (quantidade) {
    var corpo = aba.getRange(2, 1, quantidade, colunas.length).setNumberFormat('@');
    var linhas = dados.map(function(d) {
      return colunas.map(function(coluna) {
        var valor = d[coluna[1]];
        if (!coluna[2]) return pgTextoExportacaoGiro_(valor);
        if (coluna[2] === 'dd/mm/yyyy') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(valor))) return '';
          var data = new Date(valor + 'T00:00:00Z');
          if (!isFinite(data.getTime()) || data.toISOString().slice(0, 10) !== valor) return '';
          // Serial civil do Sheets, independente do fuso de quem exporta.
          return (data.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
        }
        return typeof valor === 'number' && Number.isFinite(valor) ? valor : '';
      });
    });
    colunas.forEach(function(coluna, i) {
      if (!coluna[2]) return;
      var intervalo = aba.getRange(2, i + 1, quantidade, 1).setNumberFormat(coluna[2]);
      if (coluna[2] === '0.00%') {
        intervalo.setFontColors(linhas.map(function(linha) {
          var percentual = linha[i];
          return [percentual === '' ? '#64748b' : percentual === 1 ? '#047857' :
            percentual >= 0.9 ? '#92400e' : '#b91c1c'];
        }));
      }
    });
    corpo.setValues(linhas);
  }
  aba.autoResizeColumns(1, colunas.length);
}


// ============================================================================
// REPORT EXECUTIVA — EXPORTADOR GOOGLE SHEETS
// ============================================================================
function gerarPlanilhaReportExecutiva(payload) {
  try {
    payload = payload || {};
    var abas = Array.isArray(payload.abas) ? payload.abas : [];

    if (!abas.length) {
      throw new Error("Nenhuma aba recebida para exportação.");
    }
    if (payload.auditoriaPortal) {
      abas.forEach(function(spec) {
        (spec.linhas || []).forEach(function(linha, indice) {
          var obrigatorias = spec.colunasObrigatorias || [];
          if (linha.length !== spec.cabecalho.length || linha.some(function(v) {
            return v == null || (typeof v === 'number' && !isFinite(v));
          }) || obrigatorias.some(function(c) { return String(linha[c]).trim() === ''; })) {
            throw new Error('Dados incompletos em ' + spec.nome + ', linha ' + (indice + 2) + '.');
          }
        });
      });
    }

    var nomeBase = String(payload.nome || "Report_Executiva")
      .replace(/[\\\/:*?"<>|#%]+/g, "_")
      .substring(0, 120);

    var nomeArquivo = nomeBase + "_" +
      Utilities.formatDate(new Date(), "GMT-3", "dd_MM_yyyy_HHmm");

    var ss = SpreadsheetApp.create(nomeArquivo);
    var primeira = ss.getActiveSheet();
    if (payload.auditoriaPortal) ss.setSpreadsheetTimeZone('America/Sao_Paulo');

    function nomeAbaSeguro_(nome, indice) {
      var n = String(nome || ("Aba_" + (indice + 1)))
        .replace(/[\\\/?*[\]:]+/g, "_")
        .trim()
        .substring(0, 90);

      return n || ("Aba_" + (indice + 1));
    }

    abas.forEach(function(spec, indice) {
      var sheet = indice === 0 ? primeira : ss.insertSheet();
      sheet.setName(nomeAbaSeguro_(spec.nome, indice));

      var cabecalho = Array.isArray(spec.cabecalho) ? spec.cabecalho : [];
      var linhas = Array.isArray(spec.linhas) ? spec.linhas : [];
      if (payload.auditoriaPortal) {
        var nLinhas = linhas.length + 1, nColunas = cabecalho.length;
        if (sheet.getMaxRows() < nLinhas) sheet.insertRowsAfter(sheet.getMaxRows(), nLinhas - sheet.getMaxRows());
        if (sheet.getMaxRows() > nLinhas) sheet.deleteRows(nLinhas + 1, sheet.getMaxRows() - nLinhas);
        if (sheet.getMaxColumns() < nColunas) sheet.insertColumnsAfter(sheet.getMaxColumns(), nColunas - sheet.getMaxColumns());
        if (sheet.getMaxColumns() > nColunas) sheet.deleteColumns(nColunas + 1, sheet.getMaxColumns() - nColunas);
      }

      if (cabecalho.length) {
        sheet.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]);
        sheet.getRange(1, 1, 1, cabecalho.length)
          .setFontWeight("bold")
          .setBackground("#48659a")
          .setFontColor("#ffffff");
        sheet.setFrozenRows(1);
      }

      if (linhas.length && cabecalho.length) {
        var normalizadas = linhas.map(function(l) {
          var linha = Array.isArray(l) ? l.slice(0, cabecalho.length) : [];
          while (linha.length < cabecalho.length) linha.push("");
          if (payload.auditoriaPortal) linha = linha.map(function(v, coluna) {
            if ((spec.colunasData || []).indexOf(coluna) >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) {
              return new Date(v + 'T12:00:00-03:00');
            }
            return typeof v === 'string' && /^[=+@-]/.test(v) ? "'" + v : v;
          });
          return linha;
        });

        sheet.getRange(2, 1, normalizadas.length, cabecalho.length)
          .setValues(normalizadas);
        if (payload.auditoriaPortal) {
          (spec.colunasData || []).forEach(function(c) {
            sheet.getRange(2, c + 1, normalizadas.length, 1).setNumberFormat('dd/mm/yyyy');
          });
          (spec.colunasNumero || []).forEach(function(c) {
            sheet.getRange(2, c + 1, normalizadas.length, 1).setNumberFormat('#,##0.##########');
          });
          (spec.colunasPercentual || []).forEach(function(c) {
            sheet.getRange(2, c + 1, normalizadas.length, 1).setNumberFormat('0%');
          });
          sheet.getDataRange().createFilter();
          sheet.setFrozenColumns(Math.min(2, cabecalho.length));
        }
      }

      if (cabecalho.length) {
        sheet.autoResizeColumns(1, cabecalho.length);

        for (var c = 1; c <= cabecalho.length; c++) {
          var largura = sheet.getColumnWidth(c);
          if (largura > 360) sheet.setColumnWidth(c, 360);
        }
      }

      sheet.getDataRange().setVerticalAlignment("middle");
    });

    var file = DriveApp.getFileById(ss.getId());

    var emailSessao = "";
    try {
      emailSessao = Session.getActiveUser().getEmail() || "";
    } catch (e) {}

    var emailSolicitado = String(payload.usuarioEmail || "").trim().toLowerCase();
    var usuario = String(emailSessao || emailSolicitado || "").trim().toLowerCase();
    var ownerWarning = "";

    if (usuario) {
      try {
        file.addEditor(usuario);
      } catch (eAdd) {
        ownerWarning += "Não foi possível adicionar o usuário como editor: " + eAdd.message + ". ";
      }

      try {
        var ownerAntes = file.getOwner();
        var ownerAntesEmail = ownerAntes ? String(ownerAntes.getEmail() || "").toLowerCase() : "";

        if (ownerAntesEmail !== usuario) {
          file.setOwner(usuario);
        }
      } catch (eOwner) {
        ownerWarning += "Transferência de propriedade não permitida: " + eOwner.message + ". ";
      }
    }

    var ownerEmail = "";
    try {
      var ownerFinal = file.getOwner();
      ownerEmail = ownerFinal ? String(ownerFinal.getEmail() || "").toLowerCase() : "";
    } catch (eFinal) {
      ownerWarning += "Não foi possível confirmar o proprietário final: " + eFinal.message + ". ";
    }

    var ownerOk = usuario ? ownerEmail === usuario : true;

    return {
      success: true,
      url: ss.getUrl(),
      id: ss.getId(),
      usuario: usuario,
      ownerEmail: ownerEmail,
      ownerOk: ownerOk,
      ownerWarning: ownerWarning.trim()
    };

  } catch (e) {
    return {
      success: false,
      error: e && e.message ? e.message : String(e)
    };
  }
}

// PG_REPORT_EXPORT_SHEETS_V14

// V2: a promoção é explícita; a atualização geral usa fontes diretas após ativação.
// V1 permanece como snapshot separado até que seja solicitado seu fechamento.
function pgV2DiretoAtivo_() {
  return typeof PropertiesService !== 'undefined' && typeof PropertiesService.getScriptProperties === 'function' &&
    PropertiesService.getScriptProperties().getProperty('PG_V2_DIRETO_ATIVO') === 'SIM';
}
function pgV2LerArquivoObrigatorio_(nome) {
  var dados=JSON.parse(lerJSONDoDrive(nome,true));
  if (!dados || (Array.isArray(dados) && !dados.length)) throw Error('V2: backup ausente ou vazio: '+nome);
  return dados;
}
function pgV2EhEnvioAtual_(l) {
  return pgV2Norm_(l.ENVIO || l.Envio)==='V2' && (!l.CICLO || pgV2Texto_(l.CICLO)==='2027');
}
// Backup V1 em partes limitadas por tamanho, com manifesto publicado por ultimo.
// O nome antigo fica reservado para leitura de backups anteriores.
var PG_V1_BACKUP_MANIFESTO_ = 'cache_v1_dashboard_backup_indice.json';
var PG_V1_BACKUP_MAX_CHARS_ = 8000000; // <=24 MB UTF-8; abaixo do limite do Blob, com menos chamadas Drive.
function pgV1BackupPartes_(linhas) {
  var partes=[], itens=[], tamanho=2;
  linhas.forEach(function(linha){
    var json=JSON.stringify(linha);
    if(json.length+2>PG_V1_BACKUP_MAX_CHARS_)throw Error('V1: registro excede limite seguro.');
    var adicional=json.length+(itens.length?1:0);
    if(itens.length && tamanho+adicional>PG_V1_BACKUP_MAX_CHARS_){
      partes.push(itens);itens=[];tamanho=2;adicional=json.length;
    }
    itens.push(linha);tamanho+=adicional;
  });
  if(itens.length)partes.push(itens);
  return partes;
}
function pgV1LerBackupDashboard_() {
  var raw=lerJSONDoDrive(PG_V1_BACKUP_MANIFESTO_,true);
  if(raw && raw!=='[]'){
    var m=JSON.parse(raw);
    if(m.versao!==1||!Array.isArray(m.partes)||!m.partes.length||!Number.isInteger(m.registros)||m.registros<1)throw Error('V1: manifesto invalido.');
    var linhas=[],vistos=Object.create(null);
    m.partes.forEach(function(p){
      if(!/^cache_v1_dashboard_backup_[a-zA-Z0-9_-]+_parte_[0-9]+\.json$/.test(p.arquivo)||vistos[p.arquivo])throw Error('V1: parte invalida no manifesto.');
      vistos[p.arquivo]=true;
      var parte=pgV2LerArquivoObrigatorio_(p.arquivo);
      if(!Array.isArray(parte)||parte.length!==p.registros)throw Error('V1: parte incompleta '+p.arquivo);
      parte.forEach(function(l){linhas.push(l);});
    });
    if(linhas.length!==m.registros||linhas.some(pgV2EhEnvioAtual_))throw Error('V1: backup inconsistente.');
    return linhas;
  }
  var antigo=lerJSONDoDrive('cache_v1_dashboard_backup.json',true);
  if(antigo&&antigo!=='[]'){
    var v1=JSON.parse(antigo);
    if(!Array.isArray(v1)||!v1.length||v1.some(pgV2EhEnvioAtual_))throw Error('V1: backup anterior invalido.');
    return v1;
  }
  return null;
}
function preservarCacheV1ParaV2() {
  var existente=pgV1LerBackupDashboard_();
  if(existente)return {preservado:true,existente:true,registros:existente.length};
  var publicados=JSON.parse(pgJuntarFatiasDashboard_() || lerJSONDoDrive(CACHE_DASHBOARD_ATIVO,true));
  if(!Array.isArray(publicados))throw Error('V2: dashboard publicado inválido.');
  var v1=publicados.filter(function(l){return !pgV2EhEnvioAtual_(l);});
  if(!v1.length)throw Error('V2: nenhuma linha legada para preservar.');
  var mapaJson=lerJSONDoDrive('cache_mapa.json',true);
  var mapa=mapaJson && mapaJson!=='[]' ? JSON.parse(mapaJson) : getDadosMapaSaida();
  if(!mapa || Array.isArray(mapa) || mapa._ERRO_CRITICO || !mapa.__agendaTPCompleta)throw Error('V2: nao foi possivel preservar mapa V1.');
  if(!salvarJSONNoDrive('cache_v1_mapa_backup.json',mapa))throw Error('V2: falha no backup do mapa.');
  var geracao=Utilities.getUuid(),partes=pgV1BackupPartes_(v1);
  var indice={versao:1,geradoEm:new Date().toISOString(),registros:v1.length,partes:[]};
  partes.forEach(function(parte,i){
    var arquivo='cache_v1_dashboard_backup_'+geracao+'_parte_'+(i+1)+'.json';
    if(!salvarJSONNoDrive(arquivo,parte))throw Error('V1: falha ao gravar '+arquivo);
    indice.partes.push({arquivo:arquivo,registros:parte.length});
  });
  if(!salvarJSONNoDrive(PG_V1_BACKUP_MANIFESTO_,indice))throw Error('V1: falha ao publicar manifesto do backup.');
  console.log('[V1] Backup preservado: '+v1.length+' registros em '+partes.length+' partes.');
  return {preservado:true,registros:v1.length,partes:partes.length};
}
function pgV2PrepararDashboardDireto_() {
  var v1=pgV1LerBackupDashboard_();
  if(!Array.isArray(v1)||!v1.length||v1.some(pgV2EhEnvioAtual_))throw Error('V2: backup legado inválido.');
  var carga=pgV2CargaDireta_();
  gerarJSONsV2Diretos();
  return v1.concat(carga.linhas).map(pgCanonRegistroFornecedor_);
}
function pgV2MapaDiretoComLegado_() {
  var mapa=pgV2LerArquivoObrigatorio_('cache_v1_mapa_backup.json');
  if(Array.isArray(mapa))throw Error('V2: backup do mapa inválido.');
  var carga=pgV2CargaDireta_();
  // O mapa legado conserva a V1. Os registros V2 do APP não se somam à cópia antiga.
  Object.keys(mapa).forEach(function(k){
    if(Array.isArray(mapa[k]))mapa[k]=mapa[k].filter(function(e){return !e||pgV2Norm_(e.envio)!=='V2';}).map(pgCanonRegistroFornecedor_);
  });
  carga.eventos.forEach(function(e){
    var k=e.chaveMapa;(mapa[k]||(mapa[k]=[])).push(e);
  });
  if(!Array.isArray(mapa.__linhasFisicas))mapa.__linhasFisicas=[];
  Array.prototype.push.apply(mapa.__linhasFisicas,carga.eventos);
  mapa.__agendaTPGeradoEm=new Date().toISOString();
  return mapa;
}
// Executar somente após auditoria dos JSONs V2 no DEV.
// Nunca cria datas de armazém/OKR nem inventa saldo de internalização.
function ativarV2FontesDiretas() {
  var carga=pgV2CargaDireta_();
  preservarCacheV1ParaV2();
  var dados=pgV2PrepararDashboardDireto_();
  var mapa=pgV2MapaDiretoComLegado_();
  // Validação antes de substituir os arquivos operacionais.
  if(!dados.length||!carga.linhas.length||mapa._ERRO_CRITICO)throw Error('V2: carga inválida.');
  // Salvar o mapa antes do dashboard para que a primeira abertura da V2 já o encontre.
  // Caso a publicação do dashboard falhe, restabelecer o mapa anterior.
  var mapaAnteriorJson=lerJSONDoDrive('cache_mapa.json',true);
  var mapaAnterior=mapaAnteriorJson && mapaAnteriorJson!=='[]' ? JSON.parse(mapaAnteriorJson) : pgV2LerArquivoObrigatorio_('cache_v1_mapa_backup.json');
  if(!salvarJSONNoDrive('cache_mapa.json',mapa))throw Error('V2: mapa não publicado.');
  var r;
  try {
    r=atualizarCacheDashboard(dados);
    if(!r||!r.registros)throw Error('V2: dashboard não publicado.');
  } catch(e) {
    salvarJSONNoDrive('cache_mapa.json',mapaAnterior);
    throw e;
  }
  PropertiesService.getScriptProperties().setProperty('PG_V2_DIRETO_ATIVO','SIM');
  try{CacheService.getScriptCache().remove('DADOS_DASHBOARD_metadata');}catch(e){}
  return {dashboard:r,auditoria:carga.auditoria};
}

// Entrada única para execução manual no Apps Script.
function liberarV2() {
  var token=pgReservarCachePorCopia_();
  try { return ativarV2FontesDiretas(); }
  finally { pgLiberarCachePorCopia_(token); }
}


// Auditoria nativa: nenhuma permissão de acesso é concedida antes da última linha.
const PG_AUD_APP_ID_ = '1HxKyD0K6lqyR3m3VGWuttl8Vpb3ESGOkYKOKW5A9T2c';
const PG_AUD_ABA_ = 'Base do Portal';
const PG_AUD_NFE_NS_ = 'http://www.portalfiscal.inf.br/nfe';
const PG_AUD_FIXAS_ = ['Gráfica (ou acabadora)', 'Marca', 'CD Destino', 'Tipo de destino'];
const PG_AUD_FINAIS_ = ['Mapa de saída', 'NF', 'Quantidade em NF (item ou kit)', 'Status de coleta', 'Data de coleta TP', 'Data de entrega TP'];

function pgAudNorm_(v) {
  return String(v == null ? '' : v).trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g,' ');
}
function pgAudMapa_(v) { return pgAudNorm_(v).replace(/[–—]/g,'-'); }
function pgAudDataCab_(s) {
  var n=pgAudNorm_(s);
  if (!n || /^(COLETA_TP|ENTREGA_TP|STATUS\b|ATRASO\b|TIRAGEM\b|PENDENTE\b)/.test(n)) return false;
  return /^(DATA\b|DATA_|DT\b|DT_|META (OKR|ARMAZEM|DE ENTREGA)|COLETA OKR$|ENTREGA OKR$|ENTREGA_REPLAN$|MAPA_AGENDADO$|INICIO DE ENVIO MATERIAL$|FINAL DO ENVIO DE MATERIAL$|ULTIMA DATA VALIDADA$)/.test(n) ||
    /^(ENV ARQUIVO|REC BONECO|APV BONECO|IMPRESSAO|ACBTO|ACABAMENTO|FORMACAO DE KIT|FORM DE KIT|COLETA\/INTERNALIZACAO|VALIDACAO DE CUSTO|OC\b|RECEBIMENTO DE MATERIAL).*\b(PLAN|REAL|BASELINE)\b/.test(n);
}
function pgAudEmail_() {
  var email=String(Session.getActiveUser().getEmail()||'').trim().toLowerCase();
  if (!/^[a-z0-9.!_+-]+@arcoeducacao\.com\.br$/.test(email)) throw Error('Entre com sua conta da Arco para gerar uma planilha privada.');
  return email;
}
function pgAudIndice_(geracao, total) {
  var ix=JSON.parse(getDadosDashboardIndice());
  if (!geracao || ix.geradoEm!==geracao || (total!==undefined && ix.registros!==total))
    throw Error('A base do portal mudou ou ainda não carregou por inteiro. Recarregue e tente novamente.');
  return ix;
}
function pgAudCabecalhoPortal(geracao,total) {
  pgAudEmail_();
  pgAudIndice_(geracao,total);
  var p=PG_V2_FONTES_DIRETAS_.pcp, a=PG_V2_FONTES_DIRETAS_.acab;
  var fontes=[
    [PG_ARQUIVO_PCPS,["'PCP'!A1:EI1","'PCP_ACABADORAS'!A1:CP1"]],
    [p.id,["'"+p.aba+"'!A"+p.cabecalho+":BD"+p.cabecalho]],
    [a.id,["'"+a.aba+"'!A"+a.cabecalho+":BK"+a.cabecalho]]
  ];
  var cab=[];
  fontes.forEach(function(f) {
    var lista=Sheets.Spreadsheets.Values.batchGet(f[0],{ranges:f[1]}).valueRanges||[];
    if(lista.length!==f[1].length||lista.some(function(r){return !r.values||!r.values[0]||!r.values[0].length;}))
      throw Error('Não foi possível conferir todos os cabeçalhos de datas do PCP.');
    lista.forEach(function(r){cab.push(r.values[0]);});
  });
  return [...new Set(cab.flat().map(function(h){return String(h||'').trim();}).filter(pgAudDataCab_))];
}
function pgAudNumeroNF_(v) {
  var s=String(v==null?'':v).trim();
  return /^[0-9]{1,9}$/.test(s) && /[1-9]/.test(s) ? s.replace(/^0+(?=\d)/,'') : '';
}
function pgAudDestinoFiscal_(v) {
  var n=pgAudNorm_(v).replace(/\s*-\s*(SP|CE|PR)$/,'');
  if (/^(CJUN|CD JDI|JDI|JUNDIAI)$/.test(n)) return 'JUNDIAI';
  if (/^(CITA|CD FOR|FOR|ITAITINGA)$/.test(n)) return 'ITAITINGA';
  if (/^(CRPR|CD RP|RP|RIBEIRAO PRETO)$/.test(n)) return 'RIBEIRAO PRETO';
  if (/^(KN|CLOV|LOUVEIRA|KN ACABADORA)$/.test(n)) return 'LOUVEIRA';
  if (/^(RAIZES|CSJR|SAO JOSE DO RIO PRETO|RAIZES ACABADORA)$/.test(n)) return 'SAO JOSE DO RIO PRETO';
  if (/^(POSIGRAF|CCWB|CURITIBA)$/.test(n)) return 'CURITIBA';
  if (/^(ACABADORA\s*-\s*)?ATHOS OSASCO$/.test(n)) return 'OSASCO';
  return n;
}
// A NF fiscal vem exclusivamente da coluna S original. Nunca imputar qCom de outro det.
function pgAudChaveValida_(chave){
  if(!/^\d{44}$/.test(chave)||chave.slice(20,22)!=='55')return false;
  var soma=0,peso=2;
  for(var i=42;i>=0;i--){soma+=Number(chave[i])*peso;if(++peso>9)peso=2;}
  var dv=11-soma%11;
  return String(dv>=10?0:dv)===chave[43];
}
function pgAudLerXml_(xml) {
  if(typeof xml!=='string'||!xml.trim()||xml.length>500000||/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) return null;
  var el;
  try {el=XmlService.parse(xml).getRootElement();}catch(e){return null;}
  var ns=XmlService.getNamespace(PG_AUD_NFE_NS_);
  if(el.getNamespace().getURI()!==PG_AUD_NFE_NS_)return null;
  var nome=el.getName();
  var tx=function(n,k){return n&&n.getChildText(k,ns)||'';};
  var child=function(n,k){return n&&n.getChild(k,ns);};
  if(nome==='procEventoNFe'){
    var ev=child(child(el,'evento'),'infEvento'), ret=child(child(el,'retEvento'),'infEvento');
    var ch=tx(ev,'chNFe'), status=tx(ret,'cStat');
    return tx(ev,'tpEvento')==='110111'&&/^(135|155)$/.test(status)&&/^\d{44}$/.test(ch)&&tx(ret,'chNFe')===ch
      ?{cancelada:ch}:null;
  }
  var nfe=nome==='NFe'?el:nome==='nfeProc'?child(el,'NFe'):null;
  var inf=child(nfe,'infNFe'), ide=child(inf,'ide');
  var id=inf&&inf.getAttribute('Id'), chave=id&&String(id.getValue()).replace(/^NFe/,'');
  var nf=pgAudNumeroNF_(tx(ide,'nNF')), fin=tx(ide,'finNFe');
  var emit=child(inf,'emit'), cnpj=tx(emit,'CNPJ');
  if(!chave||!pgAudChaveValida_(chave)||!nf||!/^1$/.test(fin)||
    (tx(ide,'tpNF')&&tx(ide,'tpNF')!=='1')||
    pgAudNumeroNF_(chave.slice(25,34))!==nf||!/^\d{14}$/.test(cnpj)||chave.slice(6,20)!==cnpj) return null;
  if(nome==='nfeProc'){
    var prot=child(child(el,'protNFe'),'infProt');
    if(!/^(100|150)$/.test(tx(prot,'cStat'))||tx(prot,'chNFe')!==chave) return null;
  }
  var entrega=child(inf,'entrega');
  var destino=pgAudNorm_(tx(entrega||child(child(inf,'dest'),'enderDest'),'xMun'));
  if(!destino)return null;
  var vistos=new Set();
  var itens=inf.getChildren('det',ns).map(function(det) {
    var prod=child(det,'prod'), n=det.getAttribute('nItem'), i=n&&n.getValue();
    var qtd=tx(prod,'qCom');
    if(!/^[1-9]\d*$/.test(i||'')||vistos.has(i)||!/^\d{1,12}(?:\.\d{1,6})?$/.test(qtd))return null;
    vistos.add(i);
    return {item:i,cProd:pgAudNorm_(tx(prod,'cProd')),descricao:pgAudNorm_(tx(prod,'xProd')),q:Number(qtd)};
  });
  if(!itens.length||itens.some(function(x){return !x;}))return null;
  return {nf:nf,chave:chave,cnpj:cnpj,destino:destino,itens:itens};
}
function pgAudItemXmlConfere_(item,sku) {
  if(item.cProd===sku) return true;
  if(!item.descricao.endsWith(sku))return false;
  var prefixo=item.descricao.slice(0,-sku.length);
  // Um código de kit no fim da descrição não transforma a unidade de um componente em kit.
  if(/(?:NUMERO|CODIGO|COD|N\.?)[ .]*(?:DO |DE )?KIT[\s:#=-]*$|\bKIT[\s:#=-]+$/.test(prefixo))return false;
  return !prefixo || /[\s:;/([#-]$/.test(prefixo);
}
function pgAudNotaMapeada_(pedido, docs, canceladas) {
  var filtradas=docs.filter(function(n){
    return n.nf===pedido.nf&&n.destino===pedido.destino&&(!pedido.grafica||n.grafica===pedido.grafica)&&!canceladas.has(n.chave);
  });
  var unicas=new Map();
  for(var n of filtradas){
    var velho=unicas.get(n.chave);
    if(velho&&JSON.stringify(velho)!==JSON.stringify(n))return [];
    unicas.set(n.chave,n);
  }
  if(unicas.size!==1)return []; // Mesmo nNF com emitentes diferentes não resolve por aproximação.
  var nota=Array.from(unicas.values())[0];
  return nota.itens.filter(function(i){return pgAudItemXmlConfere_(i,pedido.sku);}).map(function(i){return [nota.chave,i.item,i.q];});
}
function pgAudHash_(s){
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,s)).replace(/=+$/,'');
}
// Use a última linha efetivamente preenchida, não a capacidade da aba.
function pgAudPlanoInventario(geracao) {
  pgAudEmail_();pgAudIndice_(geracao);
  var aba="'output_records'!";
  var rs=Sheets.Spreadsheets.Values.batchGet(PG_AUD_APP_ID_,{ranges:[aba+'D1:D',aba+'S1'],
    valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges||[];
  var d=rs[0]?.values||[];
  if(rs.length!==2||String(d[0]?.[0]||'').trim()!=='mapa_code'||
    String(rs[1]?.values?.[0]?.[0]||'').trim()!=='nfs')
    throw Error('Cabeçalhos do mapa e do XML não conferem no APP.');
  if(d.length>100000)throw Error('O inventário fiscal excedeu o limite seguro.');
  return d.length;
}
// Mantém a varredura global dos cancelamentos, inclusive em mapas não exportados.
function pgAudInventarioFiscal(geracao,inicio,fim) {
  pgAudEmail_();pgAudIndice_(geracao);
  if(!Number.isSafeInteger(inicio)||!Number.isSafeInteger(fim)||inicio<2||fim<inicio||fim>100000||fim-inicio>=768)
    throw Error('Posição do inventário fiscal inválida.');
  var aba="'output_records'!";
  var rs=Sheets.Spreadsheets.Values.batchGet(PG_AUD_APP_ID_,{ranges:[aba+'D'+inicio+':D'+fim,aba+'S'+inicio+':S'+fim],
    valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges||[];
  if(rs.length!==2)throw Error('O inventário fiscal não recebeu as duas colunas do APP.');
  var d=rs[0].values||[], s=rs[1].values||[], canceladas=new Set();
  var encontrados=d.map(function(row,i){
    var mapa=pgAudMapa_(row[0]), bruto=String(s[i]?.[0]||'').trim();
    if(!mapa||!bruto||bruto==='[]')return null;
    var xml=false;
    try {
      var ns=JSON.parse(bruto);
      if(Array.isArray(ns)) ns.forEach(function(n){
        if(typeof n?.xmlNF!=='string'||!n.xmlNF.trim().startsWith('<'))return;
        xml=true;
        if(/110111|CANCELAD/i.test(String(n.status||''))||n.cancelado===true||n.cancelada===true||
          /<\s*(?:\w+:)?tpEvento[^>]*>\s*110111\s*</i.test(n.xmlNF)){
          var d=pgAudLerXml_(n.xmlNF);
          var ch=d&&(d.cancelada||d.chave);
          if(ch)canceladas.add(pgAudHash_(ch));
        }
      });
    }catch(e){}
    return [mapa,xml];
  }).filter(Boolean);
  return {mapas:encontrados,canceladas:[...canceladas],inicio:inicio,fim:fim};
}
function pgAudFiscalPortal(geracao, consultas) {
  pgAudEmail_(); pgAudIndice_(geracao);
  if (!Array.isArray(consultas) || !consultas.length || consultas.length>120) throw Error('Lote fiscal inválido.');
  var ps=consultas.map(function(x) {
    if(!Array.isArray(x)||x.length!==5)throw Error('Consulta fiscal inválida.');
    var mapa=pgAudMapa_(x[0]),nf=pgAudNumeroNF_(x[1]), sku=pgAudNorm_(x[2]), dest=pgAudDestinoFiscal_(x[3]), grafica=pgV2Grafica_(x[4]);
    if(!/^[A-Z0-9][ A-Z0-9._/-]{2,89}$/.test(mapa)||(x[1]!==''&&!nf)||!/^[A-Z0-9][A-Z0-9._/-]{1,54}$/.test(sku)||!dest||dest.length>100||!grafica||grafica.length>120)return null;
    return {mapa:mapa,nf:nf,sku:sku,destino:dest,grafica:grafica};
  });
  var alvos=new Set(ps.filter(Boolean).map(function(p){return p.mapa;}));
  if(alvos.size>12)throw Error('Lote fiscal excede 12 mapas.');
  var hdr=Sheets.Spreadsheets.Values.batchGet(PG_AUD_APP_ID_,{ranges:["'output_records'!D1:D","'output_records'!S1"]}).valueRanges||[];
  var d=hdr[0]&&hdr[0].values||[];
  if(!d.length||String(d[0][0]).trim()!=='mapa_code'||String(hdr[1]?.values?.[0]?.[0]||'').trim()!=='nfs')
    throw Error('Cabeçalhos do mapa e do XML não conferem no APP.');
  var linhas=[];
  for(var j=1;j<d.length;j++){var m=pgAudMapa_(d[j][0]);if(alvos.has(m))linhas.push([j+1,m]);}
  var docs=Object.create(null), canceladas=new Set(), registroEmS=new Set();
  // Mais de uma linha do mesmo mapa é possível. Releia D junto de S no mesmo intervalo.
  if(linhas.length>40)throw Error('Há muitos registros repetidos para estes mapas no APP. Não foi feita suposição.');
  var ranges=linhas.map(function(l){return "'output_records'!D"+l[0]+":S"+l[0];});
  if(ranges.length){
    var rs=Sheets.Spreadsheets.Values.batchGet(PG_AUD_APP_ID_,{ranges:ranges,valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges||[];
    if(rs.length!==linhas.length)throw Error('O APP não confirmou todos os registros fiscais. Tente novamente.');
    rs.forEach(function(r,i){
      var v=r.values&&r.values[0]||[], mapa=linhas[i][1];
      if(pgAudMapa_(v[0])!==mapa)throw Error('O registro do mapa mudou durante a leitura fiscal. Tente novamente.');
      if(typeof v[15]!=='string'||!v[15].trim()||v[15].trim()==='[]')return;
      registroEmS.add(mapa);
      var grafica=pgV2Grafica_(v[3]);
      var lista;try{lista=JSON.parse(v[15]);}catch(e){return;} // Célula truncada: não extrair XML incompleto.
      if(!Array.isArray(lista))return;
      lista.forEach(function(x){
        var info=x&&pgAudLerXml_(x.xmlNF);if(!info)return;
        if(info.cancelada){canceladas.add(info.cancelada);return;}
        if(x.numero!=null&&String(x.numero).trim()!==''&&pgAudNumeroNF_(x.numero)!==info.nf)return;
        if(x.cancelada===true||x.cancelado===true||/^CANCELAD/.test(pgAudNorm_(x.status))){canceladas.add(info.chave);return;}
        var remetente=String(x.cnpjEmitente||x.emitenteCnpj||'').replace(/\D/g,'');
        if(!grafica||(remetente&&remetente!==info.cnpj))return;
        info.grafica=grafica;
        (docs[mapa]||(docs[mapa]=[])).push(info);
      });
    });
  }
  // Devolve apenas prova pseudonimizada, quantidade e número solicitado. Nunca o XML ou a chave da nota.
  return ps.map(function(p){
    if(!p)return {notas:[],incerta:true};
    var lista=docs[p.mapa]||[];
    var nums=p.nf?[p.nf]:[...new Set(lista.map(function(d){return d.nf;}))];
    var notas=nums.map(function(n){
      return {nf:n,itens:pgAudNotaMapeada_({nf:n,sku:p.sku,destino:p.destino,grafica:p.grafica},lista,canceladas)
        .map(function(i){return [pgAudHash_(i[0]+':'+i[1]),i[2],pgAudHash_(i[0])];})};
    }).filter(function(n){return p.nf||n.itens.length;});
    return {notas:notas,incerta:registroEmS.has(p.mapa)};
  });
}
function pgAudTransportesPortal(geracao,codigos) {
  pgAudEmail_(); pgAudIndice_(geracao);
  if(!Array.isArray(codigos)||codigos.length>12000||codigos.some(function(c){return typeof c!=='string'||c.length>90;}))
    throw Error('Lista de mapas fora do limite.');
  if(!codigos.length)return [];
  var hoje=Utilities.formatDate(new Date(),'America/Sao_Paulo','yyyy-MM-dd');
  var idx=pgV2IndexarTransportes_(pgChLerTransportes_(true).rows,hoje);
  return codigos.map(function(c){var x=idx[pgV2CodigoMapaTP_(c)];return x?[x.coleta||'',x.entrega||'']:['',''];});
}
function pgAudJobChave_(email){return 'PG_AUD_SHEETS_'+pgAudHash_(email);}
function pgAudComLock_(fn){
  var lock=LockService.getUserLock();
  if(!lock.tryLock(8000))throw Error('Há outra etapa da exportação em andamento. Tente novamente.');
  try{return fn();}finally{lock.releaseLock();}
}
function pgAudPermissoes_(id,email) {
  var res=Drive.Permissions.list(id,{fields:'nextPageToken,permissions(type,role,emailAddress,deleted)',pageSize:100});
  var ativos=(res.permissions||[]).filter(function(p){return !p.deleted;});
  if(res.nextPageToken||!ativos.some(function(p){return p.type==='user'&&p.role==='owner';})||
    ativos.some(function(p){return p.type!=='user'||(p.role!=='owner'&&String(p.emailAddress||'').toLowerCase()!==email);}))
    throw Error('Não foi possível confirmar que a planilha é privada. Ela não será liberada.');
  return ativos.some(function(p){return p.type==='user'&&String(p.emailAddress||'').toLowerCase()===email&&['writer','owner'].includes(p.role);});
}
function pgAudIniciarSheets(geracao,total,nonce,datas,linhas,linhasPortal) {
  var email=pgAudEmail_();
  pgAudIndice_(geracao,total);
  if(!/^[a-z0-9-]{16,80}$/i.test(String(nonce||''))||!Number.isSafeInteger(linhasPortal)||linhasPortal<1||linhasPortal>total||!Number.isSafeInteger(linhas)||linhas<linhasPortal||linhas>total*10+100||
    !Array.isArray(datas)||datas.length<14||datas.length>125||new Set(datas).size!==datas.length||
    datas.some(function(c){return typeof c!=='string'||c.length>120||!pgAudDataCab_(c);}))throw Error('Estrutura da exportação inválida.');
  var h=PG_AUD_FIXAS_.concat(datas,PG_AUD_FINAIS_);
  if((linhas+1)*h.length>9500000)throw Error('A base ultrapassa o tamanho seguro de uma planilha Google.');
  return pgAudComLock_(function(){
    var props=PropertiesService.getScriptProperties(), k=pgAudJobChave_(email);
    var j=JSON.parse(props.getProperty(k)||'null');
    if(j&&j.nonce===nonce&&j.geracao===geracao&&j.total===linhas&&j.cols===h.length)
      return {token:j.token,proximo:j.cursor};
    var nome='PGPORTAL - Base de produção - '+Utilities.formatDate(new Date(),'America/Sao_Paulo','yyyy-MM-dd HHmm');
    var ss=Sheets.Spreadsheets.create({properties:{title:nome,locale:'pt_BR',timeZone:'America/Sao_Paulo'},
      sheets:[{properties:{sheetId:0,title:PG_AUD_ABA_,gridProperties:{rowCount:linhas+1,columnCount:h.length}}}]});
    var id=ss.spreadsheetId;
    pgAudPermissoes_(id,email);
    var range=function(a,b){return {sheetId:0,startRowIndex:1,endRowIndex:linhas+1,startColumnIndex:a,endColumnIndex:b};};
    var fmt=function(r,v){return {repeatCell:{range:r,cell:{userEnteredFormat:{numberFormat:v}},fields:'userEnteredFormat.numberFormat'}};};
    var req=[
      {updateCells:{start:{sheetId:0,rowIndex:0,columnIndex:0},rows:[{values:h.map(function(s,i){
        return {userEnteredValue:{stringValue:s},userEnteredFormat:{wrapStrategy:'WRAP',backgroundColor:{red:0.08,green:0.19,blue:0.37},
          verticalAlignment:'MIDDLE',textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}},
                    ...(i===0?{note:'SKU, kit e origem ficam na nota de cada linha para manter só as colunas solicitadas.'}:
            i===h.length-3?{note:'Compara somente quantidade do XML confirmado com a tiragem no PCP. Sem evidência, fica em branco.'}:{})};
      })}],fields:'userEnteredValue,userEnteredFormat,note'}},
      {updateDimensionProperties:{range:{sheetId:0,dimension:'COLUMNS',startIndex:0,endIndex:h.length},properties:{pixelSize:148},fields:'pixelSize'}},
      {updateDimensionProperties:{range:{sheetId:0,dimension:'ROWS',startIndex:0,endIndex:1},properties:{pixelSize:64},fields:'pixelSize'}},
      fmt(range(4,4+datas.length),{type:'DATE',pattern:'dd/mm/yyyy'}),
      fmt(range(h.length-2,h.length),{type:'DATE',pattern:'dd/mm/yyyy'}),
      fmt(range(h.length-4,h.length-3),{type:'NUMBER',pattern:'#,##0.######'})
    ];
    Sheets.Spreadsheets.batchUpdate({requests:req},id);
    j={nonce:nonce,token:Utilities.getUuid(),geracao:geracao,total:linhas,cursor:0,cols:h.length,id:id,email:email,criado:Date.now()};
    props.setProperty(k,JSON.stringify(j));return {token:j.token,proximo:j.cursor};
  });
}
function pgAudCarregarJob_(token){
  var email=pgAudEmail_(), k=pgAudJobChave_(email), props=PropertiesService.getScriptProperties();
  var j=JSON.parse(props.getProperty(k)||'null');
  if(!j||j.email!==email||j.token!==token||Date.now()-j.criado>3600000)throw Error('Exportação expirada ou não pertence à sua conta.');
  return {k:k,j:j,props:props};
}
function pgAudEscreverSheets(token,inicio,linhas) {
  return pgAudComLock_(function(){
    var ctx=pgAudCarregarJob_(token), j=ctx.j;
    if(!Number.isSafeInteger(inicio)||inicio<0||!Array.isArray(linhas)||!linhas.length||linhas.length>1500||
      inicio+linhas.length>j.total||JSON.stringify(linhas).length>800000)throw Error('Lote de planilha fora do limite.');
    if(inicio<j.cursor&&inicio+linhas.length<=j.cursor)return j.cursor; // repetição após perda de resposta
    if(inicio!==j.cursor||j.finalizado)throw Error('Ordem dos lotes não confere.');
    var dados=linhas.map(function(l){
      if(!Array.isArray(l)||l.length!==j.cols+1)throw Error('Linha da exportação não confere com o cabeçalho.');
      return {values:l.slice(0,j.cols).map(function(v,i){
        var val={};
        if(typeof v==='number'&&Number.isFinite(v))val.userEnteredValue={numberValue:v};
        else if(typeof v==='string'&&v.length<=1000&&v!=='')val.userEnteredValue={stringValue:v};
        else if(v!=='')throw Error('Valor inválido na exportação.');
        if(i===0&&typeof l[j.cols]==='string'&&l[j.cols].length<=1000&&l[j.cols])val.note=l[j.cols];
        return val;
      })};
    });
    Sheets.Spreadsheets.batchUpdate({requests:[{updateCells:{start:{sheetId:0,rowIndex:inicio+1,columnIndex:0},
      rows:dados,fields:'userEnteredValue,note'}}]},j.id);
    j.cursor+=linhas.length;ctx.props.setProperty(ctx.k,JSON.stringify(j));return j.cursor;
  });
}
function pgAudFinalizarSheets(token) {
  return pgAudComLock_(function(){
    var ctx=pgAudCarregarJob_(token), j=ctx.j;
    if(j.cursor!==j.total)throw Error('A base ainda não terminou de ser gravada.');
    if(!j.finalizado){
      var fim=Sheets.Spreadsheets.get(j.id,{ranges:["'"+PG_AUD_ABA_+"'!A"+(j.total+1)],
        fields:'sheets(data(startRow,rowData(values(note))))'});
      var grid=fim.sheets?.[0]?.data?.[0];
      if(grid?.startRow!==j.total||!String(grid?.rowData?.[0]?.values?.[0]?.note||'').includes('SKU:'))
        throw Error('O Sheets ainda não confirmou a última linha. A planilha continua privada.');
    }
    if(!pgAudPermissoes_(j.id,j.email))Drive.Permissions.create({type:'user',role:'writer',emailAddress:j.email},j.id,{sendNotificationEmail:false});
    if(!pgAudPermissoes_(j.id,j.email))throw Error('O Drive ainda não confirmou o acesso privado. Tente abrir novamente.');
    j.finalizado=true;ctx.props.setProperty(ctx.k,JSON.stringify(j));
    return {url:'https://docs.google.com/spreadsheets/d/'+j.id+'/edit',linhas:j.total};
  });
}
