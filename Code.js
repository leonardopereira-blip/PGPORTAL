// =========================================================================
// MÓDULO 0 - CACHE TURBO (FATIAMENTO PARA BURLAR O LIMITE DE 100KB)
// =========================================================================

// Alias de fornecedor: apenas nomes/campos de rota, nunca SKU, NF, OP ou ID físico.
function pgCanonFornecedorTratto_(v) { return typeof v === 'string' && /^(?:ACABADORA)?(?:FEL[KC](?:MANUSEIOLTDA|PRESTACAODESERVICOSDEMANUSEIOEMEMBALAGENS)?|TRATTO(?:FEL[KC])?)$/.test(String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'')) ? 'TRATTO' : v; }
function pgCanonRegistroFornecedor_(l) {
  if(!l || typeof l!=='object')return l;
  var campos=['GRAFICA_FINAL','GRÁFICA','GRAFICA','GRÁFICA_MAPA','GRÁFICA DE ORIGEM','GRAFICA DE ORIGEM','CD_MAPA','CD DESTINO','CD_DESTINO','CD_FINAL','CD','CK','BQ','AD','S','R','AS','CD_DESTINO_PCP_ORIGINAL','grafica','destino','printer','cd','fornecedor','Fornecedor','FORNECEDOR','Acabadora','ACABADORA'];
  campos.forEach(function(k){if(!Object.prototype.hasOwnProperty.call(l,k))return;var antes=l[k],depois=pgCanonFornecedorTratto_(antes);if(antes!==depois){(l._PG_TRATTO_ORIGEM||(l._PG_TRATTO_ORIGEM={}))[k]=antes;l[k]=depois;}});
  if(l._PG_MAPA_IDENTIDADE)pgCanonRegistroFornecedor_(l._PG_MAPA_IDENTIDADE);
  if(l.METADATA)pgCanonRegistroFornecedor_(l.METADATA);
  return l;
}

function salvarNoCache(chave, dados) {
  var cache = CacheService.getScriptCache();
  var jsonString = JSON.stringify(dados);
  // Limite seguro de caracteres (aprox. 90KB, já que JS usa 2 bytes por char)
  var maxChars = 45000; 
  var numChunks = Math.ceil(jsonString.length / maxChars);
  var cacheData = {};

  for (var i = 0; i < numChunks; i++) {
    var chunk = jsonString.substring(i * maxChars, (i + 1) * maxChars);
    cacheData[chave + '_chunk_' + i] = chunk;
  }

  // Salva no cache por 30 minutos (1800 segundos)
  cache.putAll(cacheData, 1800);
  cache.put(chave + '_metadata', numChunks.toString(), 1800);
}

function lerDoCache(chave) {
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

  try {
    return JSON.parse(jsonString);
  } catch(e) {
    return null;
  }
}

// ⚠️ ATENÇÃO: Configure um Acionador (Trigger) de tempo para rodar esta função a cada 10 ou 15 minutos!
function TRIGGER_AtualizarCache() {
  var dados;
  try { dados = _processarDadosDashboardBruto(); } catch (e) {
    if (e.refNoCabecalhoDashboard) return pgAdiarDashboardPorRef_(e);
    throw e;
  }
  salvarNoCache('DADOS_DASHBOARD', dados);
  Logger.log("Cache atualizado com sucesso. SKUs lidos: " + dados.length);
}

// ======================================================
// 1. ROTEAMENTO E HTML (CORE DO SISTEMA)
// ======================================================

function doGet() {
  return HtmlService.createTemplateFromFile('Main')
      .evaluate()
      .setTitle('Portal da Produção Gráfica')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(filename) {
  return HtmlService.createTemplateFromFile(filename).evaluate().getContent();
} 

function getMatrizSLAPortal() {
  var id = SpreadsheetApp.getActiveSpreadsheet().getId();
  var resposta = Sheets.Spreadsheets.Values.get(id, "'Matriz_SLA'!A1:K", {
    valueRenderOption: 'UNFORMATTED_VALUE'
  });
  return resposta.values || [];
}

// ======================================================
// 2. DADOS DO DASHBOARD (INDEX) - COM CACHE ATIVADO
// ======================================================

function getDadosDashboard() {
  var dadosEmCache = lerDoCache('DADOS_DASHBOARD');
  
  if (dadosEmCache) {
    return dadosEmCache;
  }
  
  var dadosFrescos = _processarDadosDashboardBruto();
  salvarNoCache('DADOS_DASHBOARD', dadosFrescos);
  return dadosFrescos;
}

// A FUNÇÃO ORIGINAL RENOMEADA (A "LEITURA TURBO REVISADA")
function _processarDadosDashboardBruto(lerLegado) {
  if (lerLegado !== true && typeof pgV2DiretoAtivo_ === "function" && pgV2DiretoAtivo_()) return pgV2PrepararDashboardDireto_();
  pgValidarCabecalhosDashboard_();
  var result = [];

  function limparHeader(h) { return h ? String(h).trim() : ""; }
  function personalizacaoSimNao(valor) {
    return String(valor == null ? "" : valor).trim().toUpperCase() === "SIM" ? "Sim" : "Não";
  }
  // Desconsiderar a marca PES exclusivamente no envio V1.
  function pgExcluirPESV1_(item) {
    var marca = String(item.MARCA_FINAL || item.UNIDADE || item.MARCA || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
    var envio = String(item.ENVIO || item.Envio || '').trim().toUpperCase();
    return marca === 'PES' && envio === 'V1';
  }
 
  var safeIsoDate = function(valData) {
      if (!valData || valData === "") return "";
      if (valData instanceof Date) return valData.toISOString();
      if (typeof valData === 'string' && valData.includes('-')) return valData;
      return "";
  };

  // --- A. LER ABA PCP PRINCIPAL ---
  var dataPCP = pgLerAbaCache_('PCP');
  if(dataPCP) {
    console.log('[cache] PCP: leitura concluida, ' + dataPCP.length + ' linhas; processando');
    if (dataPCP.length > 1) {
      var headersPCP = dataPCP[0].map(limparHeader);
     
      for (var i = 1; i < dataPCP.length; i++) {
        // TRAVA: IGNORAR ITENS CANCELADOS
        var statusCancelado = false;
        if (dataPCP[i].length > 61 && String(dataPCP[i][61] || "").trim().toUpperCase() === "CANCELADO") statusCancelado = true;
        if (dataPCP[i].length > 72 && String(dataPCP[i][72] || "").trim().toUpperCase() === "CANCELADO") statusCancelado = true;
        if (statusCancelado) continue;
        var obj = {};
       
        for (var j = 0; j < headersPCP.length; j++) {
          var val = dataPCP[i][j];
          if(val !== "" && val !== null) {
            if (val instanceof Date) {
               obj[headersPCP[j]] = val.toISOString();
            } else {
               obj[headersPCP[j]] = val;
            }
          }
        }
        
        // MAPEAMENTO POR ÍNDICE
        obj["GIRO_STATUS_AY"] = String(dataPCP[i][50] || "").trim();
        obj["GIRO_COLETADA_AZ"] = dataPCP[i][51];
        obj["GIRO_TOTAL_BA"] = dataPCP[i][52];
        if(dataPCP[i].length > 1)   obj["JOIN_KEY"] = String(dataPCP[i][1] || "").trim();
        if(dataPCP[i].length > 2)   obj["META_OKR_POS"] = safeIsoDate(dataPCP[i][2]);
        if(dataPCP[i].length > 3)   obj["META_COLETA_D"] = safeIsoDate(dataPCP[i][3]);
        if(dataPCP[i].length > 16)  obj["Chave"] = dataPCP[i][16] || "";                 
        obj['_PG_TP_CHAVE_FORECAST'] = String(dataPCP[i][6] || '').trim(); // G: PROCX K/T
        if(dataPCP[i].length > 46)  obj["META_ARM_POS"] = safeIsoDate(dataPCP[i][46]);   
        if(dataPCP[i].length > 68)  obj["GRAFICA_FINAL"] = String(dataPCP[i][68] || "").trim().toUpperCase(); 
        if(dataPCP[i].length > 74)  obj["SKU_REAL"] = dataPCP[i][74] || "";              
        if(dataPCP[i].length > 88)  obj["CD_FINAL"] = String(dataPCP[i][88] || "").trim().toUpperCase(); 
        if(dataPCP[i].length > 89)  obj["META_PCP_POS"] = safeIsoDate(dataPCP[i][89]);   
        if(dataPCP[i].length > 90)  obj["META_COL_LIMITE"] = safeIsoDate(dataPCP[i][90]); 
        if(dataPCP[i].length > 110) obj["DT_ENTREGA_DG"] = safeIsoDate(dataPCP[i][110]); 
        if(dataPCP[i].length > 111) obj["META_COL_BASE"] = safeIsoDate(dataPCP[i][111]); 
        if(dataPCP[i].length > 134) obj["STATUS_EE"] = String(dataPCP[i][134] || "").trim(); 
        if(dataPCP[i].length > 69) obj["MARCA_FINAL"] = String(dataPCP[i][69] || "").trim().toUpperCase(); 
        if(dataPCP[i].length > 51)  obj["VOLUME_AZ"] = dataPCP[i][51] || 0;          // Coluna AZ (Tiragem Coletada)
        if(dataPCP[i].length > 129) obj["DATA_DZ"] = safeIsoDate(dataPCP[i][129]);   // Coluna DZ (Data Coleta TP)
        if(dataPCP[i].length > 130) obj["DATA_EA"] = safeIsoDate(dataPCP[i][130]);   // Coluna EA (Data Entrega TP)
        
        // PCP: CD_MAPA e a unica origem do CD para filtros, calculos e cruzamentos.
        // Conserva o CD original somente para auditoria, sem usá-lo como fallback.
        obj["CD_DESTINO"] = obj["CD_DESTINO"] ?? obj["CD DESTINO"] ?? "";
        obj["CD_DESTINO_PCP_ORIGINAL"] = obj["CD DESTINO"] || "";
        var cdMapaPCP = String(obj["CD_MAPA"] == null ? "" : obj["CD_MAPA"]).trim().toUpperCase();
        obj["CD DESTINO"] = cdMapaPCP;
        obj["CD_FINAL"] = cdMapaPCP;
        obj["CD"] = cdMapaPCP;
        obj["CK"] = cdMapaPCP; // Alias legado usado no cruzamento com o mapa.

        obj["TIRAGEM"] = obj["TIRAGEM"] || obj["QUANTIDADE"] || 0;
        
        if (!obj["Chave"] || obj["Chave"] === "") {
             var op = obj["Ordem de Produção"] || obj["Ordem"] || obj["OP"] || "";
             var sku = obj["Produto"] || obj["Item"] || obj["SKU"] || "";
             if(op && sku) obj["Chave"] = op + "_" + sku;
        }
        if (pgExcluirPESV1_(obj)) continue;
        if(obj["Chave"]) {
          obj["AVALIACAO"] = personalizacaoSimNao(dataPCP[i][138]); // EI: Avaliacao
          obj["CLIENTE_PERSONALIZADO"] = personalizacaoSimNao(dataPCP[i][136]); // EG
          obj["CAPA_PERSONALIZADA"] = personalizacaoSimNao(dataPCP[i][137]); // EH
          obj["_SOURCE"] = "PCP";
          obj['_PG_TP_LINHA'] = i + 1;
          result.push(pgCanonRegistroFornecedor_(obj));
        }
      }
    }
  }
 
  // --- B. LER ABA PCP_ACABADORAS ---
  var dataAcab = pgLerAbaCache_('PCP_ACABADORAS', 0, false, true);
  if(dataAcab) {
    console.log('[cache] PCP_ACABADORAS: leitura concluida, ' + dataAcab.length + ' linhas; processando');
    if (dataAcab.length > 1) {
      var headersAcab = dataAcab[0].map(limparHeader);
      var headersAcabNormalizados = headersAcab.map(function(h) { return h.toUpperCase(); });
      var indiceClienteAcab = headersAcabNormalizados.indexOf('CLIENTE_PERSONALIZADO');
      var indiceCapaAcab = headersAcabNormalizados.indexOf('CAPA_PERSONALIZADA');
      // As colunas podem se deslocar quando a origem recebe novos campos.
      // O índice antigo só atende cargas que ainda não tenham o cabeçalho.
      if (indiceClienteAcab < 0) indiceClienteAcab = 88;
      if (indiceCapaAcab < 0) indiceCapaAcab = 89;
     
      for (var i = 1; i < dataAcab.length; i++) {
        var statusAcab = String(dataAcab[i][33] || "").trim().toUpperCase();
        if (statusAcab === "CANCELADO") continue;
        var obj = {};
       
        for (var j = 0; j < headersAcab.length; j++) {
          var val = dataAcab[i][j];
          if(val !== "" && val !== null) {
            if (val instanceof Date) {
               obj[headersAcab[j]] = val.toISOString();
            } else {
               obj[headersAcab[j]] = val;
            }
          }
        }
         
        obj["CD_DESTINO"] = obj["CD_DESTINO"] ?? obj["CD DESTINO"] ?? "";
        obj["Chave"] = dataAcab[i][0]; 
        if(dataAcab[i].length > 1)  obj["JOIN_KEY"] = String(dataAcab[i][1] || "").trim(); 
        if(dataAcab[i].length > 2)  obj["META_OKR_POS"] = safeIsoDate(dataAcab[i][2]);    
        if(dataAcab[i].length > 3)  obj["META_COLETA_D"] = safeIsoDate(dataAcab[i][3]);   
        if(dataAcab[i].length > 7)  obj["META_ARM_POS"] = safeIsoDate(dataAcab[i][7]);    
        if(dataAcab[i].length > 29) obj["GRAFICA_FINAL"] = String(dataAcab[i][29] || "").trim().toUpperCase(); 
        if(dataAcab[i].length > 43) obj["TIRAGEM"] = dataAcab[i][43] || 0;               
        if(dataAcab[i].length > 44) obj["CD_FINAL"] = String(dataAcab[i][44] || "").trim().toUpperCase(); 
        if(dataAcab[i].length > 48) obj["META_PCP_POS"] = safeIsoDate(dataAcab[i][48]);   
        if(dataAcab[i].length > 49) obj["META_COL_LIMITE"] = safeIsoDate(dataAcab[i][49]); 
        if(dataAcab[i].length > 72) obj["DT_ENTREGA_DG"] = safeIsoDate(dataAcab[i][72]); 
        if(dataAcab[i].length > 73) obj["META_COL_BASE"] = safeIsoDate(dataAcab[i][73]); 
        if(dataAcab[i].length > 30) obj["MARCA_FINAL"] = String(dataAcab[i][30] || "").trim().toUpperCase(); 
        
        // BLINDAGEM SAS x WAYS NA PCP_ACABADORAS.
        var marcaAcabKey = String(obj["MARCA_FINAL"] || "").trim().toUpperCase();

        function pgCorrigirPrefixoSasWaysAcab_(valor) {
          var chave = String(valor || "").trim();
          if (!chave) return chave;

          if (marcaAcabKey === "SAS" && /^WAYS(?=CD)/i.test(chave)) {
            return "SAS" + chave.substring(4);
          }

          if (marcaAcabKey === "WAYS" && /^SAS(?=CD)/i.test(chave)) {
            return "WAYS" + chave.substring(3);
          }

          return chave;
        }

        obj["JOIN_KEY"] = pgCorrigirPrefixoSasWaysAcab_(obj["JOIN_KEY"]);
        obj["Chave"] = pgCorrigirPrefixoSasWaysAcab_(obj["Chave"]);

        if (pgExcluirPESV1_(obj)) continue;
        if(obj["Chave"]) {
          obj["AVALIACAO"] = personalizacaoSimNao(obj.Avaliacao ?? obj.AVALIACAO);
          obj["CLIENTE_PERSONALIZADO"] = personalizacaoSimNao(dataAcab[i][indiceClienteAcab]);
          obj["CAPA_PERSONALIZADA"] = personalizacaoSimNao(dataAcab[i][indiceCapaAcab]);
          obj["_SOURCE"] = "ACABADORA";
          obj['_PG_TP_LINHA'] = i + 1;
          result.push(pgCanonRegistroFornecedor_(obj));
        }
      }
    }
  }
  return result;
}

// =========================================================================
// MÓDULOS SECUNDÁRIOS E DADOS DE APOIO
// =========================================================================

function atualizar_PCP_Funil_e_Atrasos() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  

  /* =====================================================
     MÓDULO 2 – IMPORT_MP → MAPA DE SAÍDA
     ===================================================== */
  const abaImportMP = ss.getSheetByName("import_mp");
  const abaMapaSaida = ss.getSheetByName("MAPA DE SAÍDA");
  if (!abaImportMP || !abaMapaSaida) throw new Error("Aba import_mp ou MAPA DE SAÍDA não encontrada.");
  abaMapaSaida.getRange("D2:AC").clearContent();
  const ultimaLinhaMP = abaImportMP.getLastRow();
  if (ultimaLinhaMP >= 2) {
    const dadosMP = abaImportMP
      .getRange(2, 1, ultimaLinhaMP - 1, 26)
      .getValues()
      .filter(l => l[1] !== "");
    if (dadosMP.length > 0) {
      abaMapaSaida.getRange(2, 4, dadosMP.length, dadosMP[0].length)
        .setValues(dadosMP);
    }
  }
}

// As duas abas de observações já existem no arquivo PCPs; manter as chaves
// MASTER/SKU e as cinco colunas históricas, sem gravar no workbook da PGBM.
function pgArquivoObservacoesGiro_() {
  if (typeof PG_ARQUIVO_PCPS === 'undefined' || !PG_ARQUIVO_PCPS) {
    throw new Error('ID da planilha PCPs indisponível.');
  }
  return SpreadsheetApp.openById(PG_ARQUIVO_PCPS);
}

// A chave não incorpora tiragem, status, linha ou aba (Principal/Congelados).
// Converte também as chaves antigas SKU com seis campos, retirando só o
// quarto campo quando ele é a tiragem numérica: gráfica|marca|SKU|volume|envio|CD.
function pgGiroNormalizarChave_(tipo, chave) {
  var partes = String(chave == null ? '' : chave).split('|').map(function(v) {
    return String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ').trim().toUpperCase()
      // As séries antigas usavam "9O ANO" / "2A SERIE"; hoje vêm como 9º / 2ª.
      .replace(/\b(\d+)[º°O](?=\s+ANOS?\b)/g, '$1')
      .replace(/\b(\d+)[ªA](?=\s+SERIES?\b)/g, '$1');
  });
  if(tipo === 'SKU' && partes.length === 6 && /^\d[\d.,]*$/.test(partes[3])) {
    partes.splice(3, 1);
  }
  if(partes.length)partes[0]=pgCanonFornecedorTratto_(partes[0]);
  if(partes.length>=5&&/^V\s*\d+\b/.test(partes[partes.length-2]))partes[partes.length-1]=pgCanonFornecedorTratto_(partes[partes.length-1]);
  return partes.join('|');
}
function pgGiroTextoComparavel_(texto) {
  return String(texto == null ? '' : texto).normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}
function pgGiroMomento_(texto) {
  var m=String(texto || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if(!m)return NaN;
  return Date.UTC(+m[3],+m[2]-1,+m[1],+m[4],+m[5],+(m[6]||0));
}
function pgGiroEhMesmoEvento_(a,b) {
  var x=pgGiroMomento_(a),y=pgGiroMomento_(b);
  return Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<=120000;
}

function salvarObsGiro(tipo, chave, obs, contextoStr, eventoId) {
  return pgSalvarObsGiroPortal_(tipo, chave, obs, contextoStr, eventoId);
}

function buscarHistoricoObsGiro() {
  return pgBuscarHistoricoObsGiroPortal_();
}

function getDadosCockpit() {
  var data = pgLerAbaCache_('Base_Cockpit_Status', 30, true);
  var result = [];
  
  function safeDate(val) {
    if (!val) return "";
    return String(val).trim();
  }
  
  for (var i = 1; i < data.length; i++) {
    if (data[i][1]) {
      var k = data[i][0];
      var row = { _rowIndex: i + 1 };
      row["CHAVE"] = k;
      row["METADATA"] = {
        grafica: data[i][1], unidade: data[i][2], ciclo: data[i][3], envio: data[i][4],
        caracteristica: data[i][5], segmento: data[i][6], serie: data[i][7],
        tipo: data[i][8], cd: data[i][9]
      };
      
      row["ESTATICAS"] = { status: data[i][10], dtPlan: safeDate(data[i][11]), dtReal: safeDate(data[i][12]), resp: data[i][13], obs: data[i][14] };
      row["CAIXAS"]    = { status: data[i][15], dtPlan: safeDate(data[i][16]), dtReal: safeDate(data[i][17]), resp: data[i][18], obs: data[i][19] };
      row["PAPEL"]     = { status: data[i][20], dtPlan: safeDate(data[i][21]), dtReal: safeDate(data[i][22]), resp: data[i][23], obs: data[i][24] };
      row["ENVIO_EZ"]  = { status: data[i][25], dtPlan: safeDate(data[i][26]), dtReal: safeDate(data[i][27]), resp: data[i][28], obs: data[i][29] };
      
      result.push(pgCanonRegistroFornecedor_(row));
    }
  }
  return result;
}

function salvarItemCockpit(form) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Base_Cockpit_Status");
  var row = Number(form.rowIndex);
  var type = form.tipoItem;
 
  var colStart = 0;
  if(type === 'ESTATICAS') colStart = 11;
  if(type === 'CAIXAS') colStart = 16;
  if(type === 'PAPEL') colStart = 21;
  if(type === 'ENVIO_EZ') colStart = 26;
 
  if(colStart === 0 || row < 2) return { success: false, msg: "Erro de mapeamento" };
 
  var dadosSalvar = [[form.status, form.dataPlan, form.dataReal, form.responsavel, form.obs]];
  sheet.getRange(row, colStart, 1, 5).setValues(dadosSalvar);
  return { success: true };
}

function salvarLoteCockpit(form, rowIndexes) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Base_Cockpit_Status");
  if (!sheet) return { success: false, msg: "Aba não encontrada" };
 
  var type = form.tipoItem;
  var colStart = 0;
  if(type === 'ESTATICAS') colStart = 11;
  if(type === 'CAIXAS') colStart = 16;
  if(type === 'PAPEL') colStart = 21;
  if(type === 'ENVIO_EZ') colStart = 26;
 
  if(colStart === 0 || !rowIndexes || rowIndexes.length === 0) {
    return { success: false, msg: "Configuração inválida ou lista vazia" };
  }
  
  function getColLetter(idx) {
    var letter = "";
    while (idx > 0) {
      var temp = (idx - 1) % 26;
      letter = String.fromCharCode(temp + 65) + letter;
      idx = (idx - temp - 1) / 26;
    }
    return letter;
  }
  
  var cStatus = getColLetter(colStart);
  var cDtPlan = getColLetter(colStart + 1);
  var cDtReal = getColLetter(colStart + 2);
  var cResp   = getColLetter(colStart + 3);
  var cObs    = getColLetter(colStart + 4);
  var rangesStatus = [], rangesDtPlan = [], rangesDtReal = [], rangesResp = [], rangesObs = [];
  
  rowIndexes.forEach(function(r) {
    rangesStatus.push(cStatus + r);
    rangesDtPlan.push(cDtPlan + r);
    rangesDtReal.push(cDtReal + r);
    rangesResp.push(cResp + r);
    rangesObs.push(cObs + r);
  });
  
  if(form.status) sheet.getRangeList(rangesStatus).setValue(form.status);
  if(form.dataPlan) sheet.getRangeList(rangesDtPlan).setValue(form.dataPlan);
 
  if(form.status === 'CONCLUIDO') {
      if(form.dataReal) sheet.getRangeList(rangesDtReal).setValue(form.dataReal);
      if(form.responsavel) sheet.getRangeList(rangesResp).setValue(form.responsavel);
  }
 
  if(form.obs) sheet.getRangeList(rangesObs).setValue(form.obs);
  return { success: true, count: rowIndexes.length };
}

function getEmailUsuario() {
  try {
    return Session.getActiveUser().getEmail();
  } catch(e) {
    return "Modo Desenvolvedor";
  }
}

// PG_FORECAST_COLETA_SERVER_V1
var PG_FORECAST_COLETA_EDITOR = 'leonardo.pereira@arcoeducacao.com.br';
var PG_FORECAST_COLETA_ABA = 'Forecast_Coleta_Portal';

function getForecastsColetaPortal() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(PG_FORECAST_COLETA_ABA);
  if (!sheet || sheet.getLastRow() < 2) return {};

  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
  var out = {};
  vals.forEach(function(r) {
    var chave = String(r[0] || '').trim();
    var dataRaw = r[1];
    var data = dataRaw instanceof Date
      ? Utilities.formatDate(dataRaw, Session.getScriptTimeZone() || 'GMT-3', 'yyyy-MM-dd')
      : String(dataRaw || '').trim();
    var valor = Number(r[2]);
    if (!chave || !/^\d{4}-\d{2}-\d{2}$/.test(data) || !isFinite(valor) || valor < 0) return;
    if (!out[chave]) out[chave] = [];
    out[chave].push({ data: data, valor: valor });
  });
  Object.keys(out).forEach(function(chave) {
    out[chave].sort(function(a, b) { return a.data.localeCompare(b.data); });
  });
  return out;
}

function salvarForecastColetaPortal(payload) {
  var email = '';
  try { email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase(); } catch (e) {}
  if (email !== PG_FORECAST_COLETA_EDITOR) throw new Error('Usuário não autorizado a alterar o Forecast.');

  payload = payload || {};
  var chave = String(payload.chave || '').trim();
  if (!/^FC_[0-9A-F]{8}$/.test(chave)) throw new Error('Contexto de Forecast inválido.');

  var pontos = Array.isArray(payload.pontos) ? payload.pontos : [];
  if (pontos.length > 500) throw new Error('Quantidade de pontos de Forecast acima do limite.');

  var limpos = [];
  pontos.forEach(function(p) {
    var data = String((p && p.data) || '').trim();
    var valor = Number(p && p.valor);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error('Data inválida no Forecast: ' + data);
    if (!isFinite(valor) || valor < 0) throw new Error('Valor inválido no Forecast: ' + valor);
    limpos.push({ data: data, valor: Math.round(valor) });
  });
  limpos.sort(function(a, b) { return a.data.localeCompare(b.data); });

  for (var i = 1; i < limpos.length; i++) {
    if (limpos[i].data === limpos[i - 1].data) throw new Error('Data duplicada no Forecast: ' + limpos[i].data);
    if (limpos[i].valor < limpos[i - 1].valor) throw new Error('O Forecast acumulado não pode diminuir entre as datas.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(PG_FORECAST_COLETA_ABA);
    if (!sheet) {
      sheet = ss.insertSheet(PG_FORECAST_COLETA_ABA);
      sheet.getRange(1, 1, 1, 5).setValues([['Chave', 'Data', 'Forecast acumulado', 'Atualizado em', 'Usuário']]);
      sheet.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#1e293b').setFontColor('#ffffff');
      sheet.getRange('B:B').setNumberFormat('@');
      sheet.setFrozenRows(1);
    }

    var existentes = [];
    if (sheet.getLastRow() >= 2) {
      existentes = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues()
        .filter(function(r) { return String(r[0] || '').trim() !== chave; });
      sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).clearContent();
    }

    var agora = new Date();
    var novas = limpos.map(function(p) { return [chave, p.data, p.valor, agora, email]; });
    var final = existentes.concat(novas);
    if (final.length) sheet.getRange(2, 1, final.length, 5).setValues(final);
    SpreadsheetApp.flush();
    return { success: true, chave: chave, pontos: limpos };
  } finally {
    lock.releaseLock();
  }
}

function getDadosPreProducao() {
  var data = pgLerAbaCache_('CAL. EDIT.', 40, true, false, true);
  var result = [];
  
  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    var sku = row[18];
    var status = row[16]; 
   
    if(!sku || sku.toString().trim() === "") continue;
    if(status && status.toString().trim().toUpperCase() === "CANCELADO") continue;
    
    var periodoRaw = row[38] ? String(row[38]).trim() : "";
    var periodoTratado = "(Vazio)";
    
    if (periodoRaw !== "" && periodoRaw !== "-") {
      var partes = periodoRaw.split("/");
      if (partes.length === 3) {
        var mes = parseInt(partes[1], 10);
        var ano = partes[2];
        if (ano.length === 2) ano = "20" + ano; 
        var tri = "";
        if (mes >= 1 && mes <= 3) tri = "T1";
        else if (mes >= 4 && mes <= 6) tri = "T2";
        else if (mes >= 7 && mes <= 9) tri = "T3";
        else if (mes >= 10 && mes <= 12) tri = "T4";
        if (tri !== "") periodoTratado = tri + "." + ano;
        else periodoTratado = periodoRaw.toUpperCase();
      }
      else if (periodoRaw.includes("-") && periodoRaw.split("-").length >= 3) {
        var partesISO = periodoRaw.split(" ")[0].split("T")[0].split("-");
        var anoISO = partesISO[0];
        var mesISO = parseInt(partesISO[1], 10);
        var triISO = "";
        if (mesISO >= 1 && mesISO <= 3) triISO = "T1";
        else if (mesISO >= 4 && mesISO <= 6) triISO = "T2";
        else if (mesISO >= 7 && mesISO <= 9) triISO = "T3";
        else if (mesISO >= 10 && mesISO <= 12) triISO = "T4";
        if (triISO !== "") periodoTratado = triISO + "." + anoISO;
        else periodoTratado = periodoRaw.toUpperCase();
      }
      else {
        periodoTratado = periodoRaw.toUpperCase();
      }
    }
    
    result.push({
      sku: sku,
      descricao: row[19],
      un: row[10],          
      ciclo: row[11],      
      envio: row[12],      
      pr: row[13],          
      indexTiragem: row[14],
      segmento: row[20],    
      serie: row[21],      
      tipo: row[22],        
      paginas: row[24],    
      grafica: pgCanonFornecedorTratto_(row[25]),    
      dtEnvioPlan: row[33],
      dtEnvioReal: row[34],
      dtRecBonPlan: row[35],
      dtRecBonReal: row[36],
      dtApvBonPlan: row[38],
      dtApvBonReal: row[39],
      periodo: periodoTratado 
    });
  }
  
  if (result.length === 0) {
    return [{ erro: "Li a aba, mas não achei dados na Coluna S (SKU)." }];
  }
  return result;
}

function getUltimaAtualizacaoPCP() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName("PCP");
   
    if (!sheet) return "Aba PCP não encontrada";
    var dataHora = sheet.getRange(2, 66).getDisplayValue(); // Coluna BN
   
    return dataHora && dataHora !== "" ? dataHora : "Data não disponível";
  } catch(e) {
    return "Erro ao ler data";
  }
}

function registrarAcessoUsuario() {
  try {
    var email = Session.getActiveUser().getEmail();
    if (!email || email === "") email = "Usuário Anônimo / Fora do Domínio";
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName("Log_Acessos");
    
    if (!sheet) {
      sheet = ss.insertSheet("Log_Acessos");
      sheet.appendRow(["Data e Hora do Acesso", "Email do Usuário"]);
      sheet.getRange("A1:B1").setFontWeight("bold").setBackground("#4f46e5").setFontColor("white");
      sheet.setFrozenRows(1); 
      sheet.setColumnWidth(1, 200); 
      sheet.setColumnWidth(2, 300); 
    }
    
    var agora = new Date();
    sheet.appendRow([agora, email]);
    return true;
  } catch (e) {
    Logger.log("Erro ao registrar acesso invisível: " + e.message);
    return false;
  }
}

function getDadosAlocacao() {
  try {
    var data = pgLerAbaCache_('Alocacao_Reentradas', 30);
    if (data.length <= 1) return [];
    var headers = data[0];
    var result = [];
    
    for (var i = 1; i < data.length; i++) {
      if (!data[i][0] && !data[i][1]) continue; 
     
      var obj = {};
      for (var j = 0; j < headers.length; j++) {
        var header = headers[j] ? String(headers[j]).trim() : "Col" + j;
        var valor = data[i][j];
        obj[header] = (valor instanceof Date) ? valor.toISOString() : valor;
      }
      result.push(pgCanonRegistroFornecedor_(obj));
    }
    return result;
  } catch (e) {
    Logger.log("Erro Alocação: " + e.toString());
    if (e.cacheLeitura) throw e;
    return [];
  }
}

function getDadosChamados() {
  try {
    var data = pgLerAbaCache_('Chamados');
    if (data.length <= 1) return [];
    var headers = data[0];
    var result = [];
    
    for (var i = 1; i < data.length; i++) {
      if (!data[i][6] || String(data[i][6]).trim() === "") continue;
     
      var obj = {};
      var rawRow = []; 
     
      for (var j = 0; j < headers.length; j++) {
        var header = headers[j] ? String(headers[j]).trim() : "Col" + j;
        var valor = data[i][j];
        var valorTratado = (valor instanceof Date) ? valor.toISOString() : valor;
       
        obj[header] = valorTratado;
        rawRow.push(valorTratado); 
      }
     
      obj["_linhaBruta"] = rawRow;
      result.push(pgCanonRegistroFornecedor_(obj));
    }
    return result;
  } catch (e) {
    Logger.log("Erro Chamados: " + e.toString());
    if (e.cacheLeitura) throw e;
    return [];
  }
}

function getDadosCaixas() {
  try {
    var data = pgLerAbaCache_('Caixas', 36);
    if (data.length <= 1) return [];
    var headers = data[0];
   
    var uniqueHeaders = [];
    var headerCounts = {};
    for (var j = 0; j < headers.length; j++) {
        var h = headers[j] ? String(headers[j]).trim() : "Col" + j;
        if (headerCounts[h]) {
            headerCounts[h]++;
            uniqueHeaders.push(h + "_" + headerCounts[h]);
        } else {
            headerCounts[h] = 1;
            uniqueHeaders.push(h);
        }
    }
    
    var result = [];
    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row[5] && !row[9]) continue;
      
      var obj = {};
      for (var j = 0; j < uniqueHeaders.length; j++) {
        var header = uniqueHeaders[j];
        var valor = row[j];
        obj[header] = (valor instanceof Date) ? valor.toISOString() : valor;
      }
      result.push(pgCanonRegistroFornecedor_(obj));
    }
    return result;
  } catch (e) {
    Logger.log("Erro Caixas: " + e.toString());
    if (e.cacheLeitura) throw e;
    return [];
  }
}

function getDadosMapaSaida(lerLegado) {
  if (lerLegado !== true && typeof pgV2DiretoAtivo_ === "function" && pgV2DiretoAtivo_()) return pgV2MapaDiretoComLegado_();
  try {
    // AT/AU guardam as datas TP e AX o envio usado pela formula do PCP.
    var data = pgLerAbaCache_(['MAPA DE SAÍDA', 'MAPA DE SAIDA', 'MAPA DE SAIDA '], 53);
    var mapaSKU = {};
    var linhasAcompanhamento = [];
    var hoje = new Date();
    var hojeTP = Utilities.formatDate(hoje, 'America/Sao_Paulo', 'yyyy-MM-dd');
    hoje.setHours(23, 59, 59, 999);

    var texto = function(val) { return String(val == null ? '' : val).trim(); };
    var quantidadeTP = function(val) {
      if (val === '' || val == null || (typeof val !== 'number' && typeof val !== 'string')) return null;
      var numero = val;
      if (typeof numero === 'string') {
        numero = numero.trim();
        if (!numero) return null;
        if (numero.indexOf(',') >= 0) numero = numero.replace(/\./g, '').replace(',', '.');
        else if (/^-?\d{1,3}(\.\d{3})+$/.test(numero)) numero = numero.replace(/\./g, '');
      }
      numero = Number(numero);
      return isFinite(numero) ? numero : null;
    };
    var interpretarDataTP = function(val) {
      if (val instanceof Date) {
        return isNaN(val.getTime()) ? null : Utilities.formatDate(val, 'America/Sao_Paulo', 'yyyy-MM-dd');
      }
      // Os seriais sao datas civis da planilha, nao instantes em UTC.
      if (typeof val === 'number') {
        if (!isFinite(val) || val < 1 || val > 73050) return null;
        return new Date(Date.UTC(1899, 11, 30) + Math.floor(val) * 86400000).toISOString().slice(0, 10);
      }
      var s = texto(val);
      var iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
      var br = iso ? null : /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
      if (!iso && !br) return null;
      var ano = Number(iso ? iso[1] : br[3]);
      var mes = Number(iso ? iso[2] : br[2]);
      var dia = Number(iso ? iso[3] : br[1]);
      var hora = Number((iso ? iso[4] : br[4]) || 0);
      var minuto = Number((iso ? iso[5] : br[5]) || 0);
      var segundo = Number((iso ? iso[6] : br[6]) || 0);
      var calendario = new Date(Date.UTC(ano, mes - 1, dia));
      if (calendario.getUTCFullYear() !== ano || calendario.getUTCMonth() !== mes - 1 ||
          calendario.getUTCDate() !== dia || hora > 23 || minuto > 59 || segundo > 59) return null;
      if (iso && iso[7]) {
        var instante = new Date(s);
        return isNaN(instante.getTime()) ? null : Utilities.formatDate(instante, 'America/Sao_Paulo', 'yyyy-MM-dd');
      }
      return calendario.toISOString().slice(0, 10);
    };
    var datasTPCache = Object.create(null);
    var dataTP = function(val) {
      var chave = val instanceof Date ? 'date:' + val.getTime() : typeof val + ':' + val;
      if (!Object.prototype.hasOwnProperty.call(datasTPCache, chave)) {
        datasTPCache[chave] = interpretarDataTP(val);
      }
      return datasTPCache[chave];
    };

    // Parser e campos antigos continuam iguais para as telas que usam P/AA.
    var processarData = function(val) {
      if (val instanceof Date) return val;
      if (typeof val === 'string' && val.trim() !== '') {
        var d = new Date(val);
        return isNaN(d.getTime()) ? null : d;
      }
      return null;
    };
    
    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      var skuChave = String(row[41] || "").trim(); // Coluna AP
      if (skuChave && !mapaSKU[skuChave]) mapaSKU[skuChave] = [];
      
      var dtColeta = processarData(row[15]);  // Coluna P
      var dtEntrega = processarData(row[26]); // Coluna AA
      var evento = {
        vol: parseFloat(row[14]) || 0, // Coluna O
        dataColeta: dtColeta ? dtColeta.toISOString().split('T')[0] : null,
        dataEntrega: dtEntrega ? dtEntrega.toISOString().split('T')[0] : null,
        eventoTPVersao: 2,
        chaveMapa: skuChave,
        linhaMapa: i + 1,
        codigoMapa: texto(row[4]), // E: COD MP
        nfVenda: texto(row[20]), // U: NF VENDA
        marca: texto(row[0]), // A: UN PCP
        destino: pgCanonFornecedorTratto_(texto(row[1])), // B: CD PCP, destino aceito pela formula
        grafica: pgCanonFornecedorTratto_(texto(row[2])), // C: GRAFICA PCP
        kit: texto(row[10]), // K: COD KIT; nao elimina parcelas do mesmo SKU
        sku: texto(row[11]), // L: SKU
        envioRaw: texto(row[7]), // H: envio original
        envio: texto(row[49]), // AX: envio normalizado pela planilha
        volumeColetado: quantidadeTP(row[39]), // AN: Volume Coletado
        volumeSolicitado: quantidadeTP(row[14]), // O: tiragem antes de Coleta_TP
        dataAgendada: dataTP(row[43]), // AR: Data_Agendada, sem MAXIFS
        coletaTP: dataTP(row[45]), // AT: Coleta_TP
        entregaTP: dataTP(row[46]), // AU: Entrega_TP
        statusTP: texto(row[47]) // AV: Status_TP
      };
      // Resultados 0/vazios de formulas em linhas sem registro nao sao mapas.
      if (evento.codigoMapa || evento.sku || (evento.volumeSolicitado || 0) !== 0 ||
          (evento.volumeColetado || 0) !== 0 || texto(row[13])) {
        var fisica = Object.assign({}, evento, {
          atualizadoOrigem: row[3] instanceof Date ? row[3].toISOString() : texto(row[3]),
          marcaOriginal: texto(row[5]), destinoOriginal: texto(row[6]), graficaOriginal: texto(row[13]),
          descricao: texto(row[12]), tiragemRelacionada: quantidadeTP(row[42]),
          solicitado: quantidadeTP(row[50]), confirmado: quantidadeTP(row[51]), naoGraficos: texto(row[52])
        });
        linhasAcompanhamento.push(fisica);
      }

      // AP nao participa da chave da formula. Agenda tambem recebe essas linhas,
      // sem inclui-las nas listas usadas por Coleta TP/Entrega TP realizadas.
      if (!skuChave) {
        if (evento.volumeSolicitado !== null || evento.marca || evento.sku) {
          if (!mapaSKU.__parcelasAgendaSemAP) mapaSKU.__parcelasAgendaSemAP = [];
          mapaSKU.__parcelasAgendaSemAP.push(evento);
        }
        continue;
      }

      if (dtColeta && dtColeta > hoje) {
        // P futuro segue fora das arrays antigas. A visao por eventos pode usar
        // AT realizado sem mudar a selecao das telas que dependem de P/AA.
        if (evento.coletaTP || evento.dataAgendada) {
          if (!mapaSKU.__eventosTPAdicionais) mapaSKU.__eventosTPAdicionais = [];
          mapaSKU.__eventosTPAdicionais.push(evento);
        }
        continue;
      }

      mapaSKU[skuChave].push(evento);
    }
    // Forecast e parcelas pertencem a mesma geracao do cache. Nunca consultar
    // a planilha durante a abertura do portal para completar este payload.
    mapaSKU.__forecastTP = pgChavesForecastTP_();
    mapaSKU.__agendaTPCompleta = true;
    mapaSKU.__agendaTPGeradoEm = new Date().toISOString();
    mapaSKU.__acompanhamentoMapaVersao = 1;
    mapaSKU.__linhasFisicas = linhasAcompanhamento;
    return mapaSKU;
   
  } catch (e) {
    if (e.cacheLeitura) throw e;
    return { _ERRO_CRITICO: "Erro ao ler Mapa: " + e.toString() };
  }
}



// V2 2027: adaptador de fontes oficiais em paralelo com a V1.
function pgV2Texto_(v){return String(v==null?"":v).trim();}

function pgV2Norm_(v){return pgV2Texto_(v).normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").toUpperCase();}

// Canonicidade de fornecedor V2 somente: aliases de cadastro/rota conhecidos,
// sem inferir cidade isolada, destino genérico ou fornecedor por substring.
function pgV2Grafica_(v){
  var n=pgV2Norm_(v), compacto=n.replace(/[^A-Z0-9]/g,''), acab=compacto.replace(/^ACABADORA/,'');
  if(/^(?:TRATT?O(?:MANUSEIO(?:LTDA)?|FEL[KC])?|FEL[KC](?:MANUSEIO(?:LTDA)?|PRESTACAODESERVICOSDEMANUSEIOEMEMBALAGENS(?:LTDA)?|TRATTO)?)(?:BARUERI(?:SP)?)?$/.test(acab))return "TRATTO";
  if(/^(?:ACABADORA)?HR(?:ACABAMENTOS(?:LTDA)?)?$/.test(compacto))return "HR";
  if(/^(?:ACABADORA)?ATHOS(?:OSASCO)?$/.test(compacto))return "ATHOS";
  if(n==="ANTIHAS")return "ANTILHAS";
  if(compacto==="MAXI"||compacto==="MAXIGRAFICA")return "MAXI";
  if(compacto==="LOGPRINT"||compacto==="LOGPRINTVINHEDO")return "LOGPRINT";
  if(compacto==="STAR7")return "STAR 7";
  if(compacto==="PIFFERPRINT"||compacto==="PIFFER"||compacto==="PITFER")return "PIFFER";
  if(compacto==="SAOFRANCISCO"||compacto==="SAOFRANCISCOGRAFICA"||compacto==="GRAFICASAOFRANCISCO")return "SAO FRANCISCO";
  if(compacto==="CASADAGRAFICA"||compacto==="CDG")return "CASA DA GRAFICA";
  if(compacto==="EMBALART"||compacto==="EMBALARTE")return "EMBALARTE";
  return n;
}

function pgV2Destino_(v){var n=pgV2Norm_(v);if(/^(CD\s*)?(JDI|JUNDIAI)(\s*-\s*SP)?$/.test(n))return "CD JDI";if(/^(CD\s*)?(FOR|FORTALEZA|ITAITINGA)(\s*-\s*CE)?$/.test(n))return "CD FOR";if(/^(CD\s*)?(RP|RIBEIRAO PRETO)(\s*-\s*SP)?$/.test(n))return "CD RP";if(/^(CJUN)$/.test(n))return "CD JDI";if(n==="CITA")return "CD FOR";if(n==="CRPR")return "CD RP";if(/^(KN ACABADORA|CLOV|LOUVEIRA(?:\s*-\s*SP)?)$/.test(n))return "KN";if(/^(RAIZES ACABADORA|CSJR|SAO JOSE DO RIO PRETO(?:\s*-\s*SP)?)$/.test(n))return "RAIZES";if(/^(CCWB|CURITIBA(?:\s*-\s*PR)?)$/.test(n))return "POSIGRAF";return pgV2Grafica_(n);}

function pgV2Data_(v){if(v===""||v==null)return "";var s=pgV2Texto_(v);if(v instanceof Date)return isNaN(v.getTime())?"":v.toISOString().slice(0,10);if(typeof v==="number"){if(v<1||v>73050)return "";return new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000).toISOString().slice(0,10);}var m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);if(m)s=m[3]+"-"+("0"+m[2]).slice(-2)+"-"+("0"+m[1]).slice(-2);var a=/^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/.exec(s);if(!a)return "";var d=new Date(a[1]+"T00:00:00Z");return !isNaN(d.getTime())&&d.toISOString().slice(0,10)===a[1]?a[1]:"";}

function pgV2Numero_(v){if(v===""||v==null)return null;var s=typeof v==="number"?v:pgV2Texto_(v);if(typeof s==="string"){if(s.indexOf(",")>=0)s=s.replace(/\./g,"").replace(",",".");else if(/^-?\d{1,3}(\.\d{3})+$/.test(s))s=s.replace(/\./g,"");}var n=Number(s);return isFinite(n)&&n>=0?n:null;}

function pgV2Objeto_(headers,row){var obj={};headers.forEach(function(h,i){if(h&&row[i]!==""&&row[i]!=null)obj[h]=row[i];});return obj;}

function pgV2Identidade_(marca,grafica,sku,cd,envio){return JSON.stringify([pgV2Norm_(marca),pgV2Grafica_(grafica),pgV2Norm_(sku),pgV2Destino_(cd),pgV2Norm_(envio)]);}

function pgV2AdaptarPCP_(matriz,acab,linhaCabecalho){
 var headers=(matriz[linhaCabecalho-1]||[]).map(pgV2Texto_);
 var campoVolume=acab?"TIRAGEM A ENTREGAR (total por CD)":"TIRAGEM";
 ["GRÁFICA","UNIDADE","CICLO","ENVIO","SKU","CD DESTINO","CARACTERÍSTICA DA SOLICITAÇÃO",campoVolume,"META DE ENTREGA NO CD","DATA LIMITE DE COLETA","Status da produção"].forEach(function(h){if(headers.indexOf(h)<0)throw Error("V2: cabeçalho ausente: "+h);});
 var out=[];var audit={fonte:acab?"ACABADORA":"PCP",linhas:0,tiragem:0,cancelados:0,destinos:{}};
 matriz.slice(linhaCabecalho).forEach(function(row,i){
  var o=pgV2Objeto_(headers,row);
  if(pgV2Norm_(o.ENVIO)!=="V2"||pgV2Texto_(o.CICLO)!=="2027")return;
  if(/CANCELAD/.test(pgV2Norm_(o["Status da produção"]))||/CANCELAD/.test(pgV2Norm_(o["CARACTERÍSTICA DA SOLICITAÇÃO"]))){audit.cancelados++;return;}
  var sku=pgV2Texto_(o.SKU),marca=pgV2Norm_(o.UNIDADE),grafica=pgV2Grafica_(o["GRÁFICA"]),destino=pgV2Destino_(o["CD DESTINO"]),v=pgV2Numero_(o[campoVolume]);
  if(v===null && pgV2Texto_(o[campoVolume])===""){v=0;audit.semTiragem=(audit.semTiragem||0)+1;}
  if(!sku||!marca||!grafica||v===null)throw Error("V2: identidade/volume inválido em "+audit.fonte+" linha "+(i+linhaCabecalho+1));
  var rawDestino=o["CD DESTINO"];var chave=[grafica,marca,"2027","V2",pgV2Texto_(o["CARACTERÍSTICA DA SOLICITAÇÃO"]),pgV2Texto_(o.SEGMENTO),pgV2Texto_(o["SÉRIE"]),pgV2Texto_(o.TIPO),pgV2Texto_(pgCanonFornecedorTratto_(rawDestino))].join("");
  var join=[marca,destino,grafica,sku,"V2"].join("");
  Object.keys(o).forEach(function(h){if(/\b(?:plan|real|baseline)\b|^META DE ENTREGA NO CD$|^DATA LIMITE DE COLETA$|^Inicio de envio material$|^Final do envio de material$|^Data entrega final$/i.test(h)&&!/atraso/i.test(h)&&!/^Tiragem/i.test(h)){var d=pgV2Data_(o[h]);if(d)o[h]=d;else delete o[h];}});
  o._SOURCE=acab?"ACABADORA":"PCP";o._PG_V2_FONTE_DIRETA=true;o._PG_V2_LINHA_ORIGEM=i+linhaCabecalho+1;
  o._PG_TP_LINHA=1000000+i+linhaCabecalho+1;
  o._PG_V2_GRAFICA_ORIGINAL=o["GRÁFICA"]||"";o._PG_V2_GRAFICA_ORIGEM_ORIGINAL=o["GRÁFICA DE ORIGEM"]||"";o.GRAFICA_FINAL=grafica;o.MARCA_FINAL=marca;o.SKU_REAL=sku;o.UNIDADE=marca;o["GRÁFICA"]=grafica;
  o.CD_DESTINO_PCP_ORIGINAL=pgCanonFornecedorTratto_(rawDestino)||"";o.CD_DESTINO=destino;o["CD DESTINO"]=destino;o.CD_MAPA=destino;o.CD_FINAL=destino;o.CD=destino;o.CK=destino;
  o["GRÁFICA_MAPA"]=grafica;o.S=grafica;o.R=destino;o.Chave=chave;o.CHAVE_PESQUISA_COCKPIT=chave;o.JOIN_KEY=join;o.Chave_mapa=join;
  o._PG_TP_CHAVE_FORECAST=[destino,grafica,sku,"V2"].join("");o["CD+GRAF+SKU+ENVIO"]=o._PG_TP_CHAVE_FORECAST;o["CD+SKU+ENVIO"]=[destino,sku,"V2"].join("");o["SKU+ENVIO"]=sku+"V2";o["chave_marca_mapa"]=sku+grafica+"V2";
  o.TIRAGEM=v;o[campoVolume]=v;o["TIRAGEM TOTAL"]=v;o.GIRO_TOTAL_BA=v;o["TIRAGEM COLETADA"]=0;o.GIRO_COLETADA_AZ=0;o.VOLUME_AZ=0;o["STATUS COLETA"]="Pendente";o.GIRO_STATUS_AY="Pendente";
  o.META_PCP_POS=o["META DE ENTREGA NO CD"]||"";o.META_COL_LIMITE=o["DATA LIMITE DE COLETA"]||"";o.META_COL_BASE=o["COLETA/INTERNALIZAÇÃO FIM BASELINE"]||"";o.DT_ENTREGA_DG=o["Coleta/Internalização de estoque Final Real"]||"";
  o.serie_corrigida=o["SÉRIE"]||"";o.Congelado=/CONGELADO/.test(pgV2Norm_(o["CARACTERÍSTICA DA SOLICITAÇÃO"]))?"Sim":"Não";o._PG_V2_INTERNALIZACAO_STATUS="Não apurado";
  if(acab){o["GRÁFICA DE ORIGEM"]=pgV2Grafica_(o["GRÁFICA DE ORIGEM"]);o["Recebimento de material inicial plan"]=o["Inicio de envio material"]||"";o["Recebimento de material final plan"]=o["Data entrega final"]||o["Final do envio de material"]||"";o["Tiragem recebida (Total SKU)"]=Math.min(pgV2Numero_(o["Tiragem recebida (Total MIOLO)"])||0,pgV2Numero_(o["Tiragem recebida (Total CAPA)"])||0);o["Acbto Inicio (re) plan"]=o["Acbto Inicio (re) plan - ESPIRALAÇÃO"]||o["Acbto Inicio (re) plan - FURAÇÃO"]||"";o["Acbto Inicio Real"]=o["Acbto Inicio Real - ESPIRALAÇÃO"]||o["Acbto Inicio Real - FURAÇÃO"]||"";o["Acbto Final (re) plan"]=o["Acbto Final (re) plan - ESPIRALAÇÃO"]||o["Acbto Final (re) plan - FURAÇÃO"]||"";o["Acbto Final Real"]=o["Acbto Final Real - ESPIRALAÇÃO"]||o["Acbto Final Real - FURAÇÃO"]||"";o["ACABAMENTO FIM BASELINE"]=o["ACABAMENTO ESPIRALAÇÃO FIM BASELINE"]||o["ACABAMENTO FURAÇÃO FIM BASELINE"]||"";}
  o._PG_MAPA_IDENTIDADE={marca:marca,grafica:grafica,destino:destino,sku:sku,envio:"V2",linha:o._PG_TP_LINHA};
  out.push(o);audit.linhas++;audit.tiragem+=v;audit.destinos[destino]=(audit.destinos[destino]||0)+v;
 });
 if(!out.length)throw Error("V2: fonte "+audit.fonte+" sem registros; cache preservado.");
 return {linhas:out,auditoria:audit};
}

// Conferência independente das datas de pré-produção do PCP: a leitura larga
// do consolidado pode omitir Q:V mesmo com as linhas e volumes presentes.
// Ler a faixa estreita, por blocos, e conferir a identidade física antes de
// aplicar as datas. Uma aprovação realmente vazia continua vazia.
function pgV2ConferirPreProducao_(id,prefixo,cab,dados,grupos,envioIdx){
 var campos=['ENV ARQUIVO PLAN','ENV ARQUIVO REAL','REC BONECO PLAN','REC BONECO REAL','APV BONECO PLAN','APV BONECO REAL'];
 var identidade=['ID','KIT','SKU','CD DESTINO','GRÁFICA','UNIDADE','CICLO','ENVIO','TIRAGEM'];
 var ix=campos.map(function(k){return cab.indexOf(k);});
 var ids=identidade.map(function(k){return cab.indexOf(k);});
 if(ix.concat(ids).some(function(n){return n<0;}))throw Error('V2 PCP: cabeçalho de pré-produção ou identidade ausente.');
 var largura=Math.max.apply(null,ix.concat(ids))+1, col=pgColunaCache_(largura);
 var blocos=[];
 grupos.forEach(function(g){for(var n=g.inicio;n<=g.fim;n+=150)blocos.push({inicio:n,fim:Math.min(n+149,g.fim)});});
 for(var j=0;j<blocos.length;j+=5){
  var lote=blocos.slice(j,j+5),ranges=lote.map(function(g){return prefixo+'A'+g.inicio+':'+col+g.fim;});
  var resp=Sheets.Spreadsheets.Values.batchGet(id,{ranges:ranges,valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'});
  if(!resp.valueRanges||resp.valueRanges.length!==lote.length)throw Error('V2 PCP: conferência de pré-produção incompleta.');
  lote.forEach(function(g,i){
   var vals=resp.valueRanges[i].values||[];
   for(var n=g.inicio;n<=g.fim;n++){
    var row=dados[n-1];
    if(!row||pgV2Norm_(row[envioIdx])!=='V2')continue;
    var fonte=vals[n-g.inicio];
    if(!fonte||ids.some(function(k){return pgV2Texto_(fonte[k])!==pgV2Texto_(row[k]);}))
      throw Error('V2 PCP: identidade mudou na conferência de pré-produção, linha '+n+'. Cache anterior preservado.');
    ix.forEach(function(k){
      var raw=fonte[k],anterior=row[k];
      var data=pgV2Data_(typeof raw==='string'&&/^\d{5}(?:\.\d+)?$/.test(raw.trim())?Number(raw):raw);
      if(pgV2Texto_(raw)&&!data)throw Error('V2 PCP: data de pré-produção inválida, linha '+n+', '+cab[k]+'. Cache anterior preservado.');
      if(pgV2Texto_(anterior)&&pgV2Data_(typeof anterior==='string'&&/^\d{5}(?:\.\d+)?$/.test(anterior.trim())?Number(anterior):anterior)!==data)
        throw Error('V2 PCP: data de pré-produção divergente, linha '+n+', '+cab[k]+'. Cache anterior preservado.');
      row[k]=data||'';
    });
   }
  });
 }
}

function pgV2LerDireto_(id,nome,largura){
 var meta=pgMetadadosPlanilhaCache_(id),aba=meta.abas.filter(function(s){return s.title===nome;})[0];
 if(!aba)throw Error("V2: aba ausente "+nome);
 var header=nome==='CONSOLIDADO'?2:1, prefixo="'"+nome.replace(/'/g,"''")+"'!", col=pgColunaCache_(largura);
 var cab=pgValoresComRetentativa_(id,prefixo+'A'+header+':'+col+header,false).values||[];
 if(cab.length!==1)throw Error("V2: cabecalho ausente "+nome);
 var envioIdx=cab[0].indexOf(nome==='consolidado_app'?'OUT_ENVIO':'ENVIO');
 if(envioIdx<0)throw Error("V2: coluna envio ausente "+nome);
 var envioCol=pgColunaCache_(envioIdx+1);
 var envios=pgValoresComRetentativa_(id,prefixo+envioCol+(header+1)+':'+envioCol+aba.gridProperties.rowCount,false).values||[];
 var dados=Array.from({length:header+envios.length},function(){return [];});
 dados[header-1]=cab[0];
 var grupos=[],alvos=0;
 envios.forEach(function(r,i){
  if(pgV2Norm_(r[0])!=='V2')return;
  alvos++;
  var linha=header+i+1,ultimo=grupos[grupos.length-1];
  if(ultimo&&linha-ultimo.fim<=12&&linha-ultimo.inicio<700)ultimo.fim=linha;
  else grupos.push({inicio:linha,fim:linha});
 });
 for(var j=0;j<grupos.length;j+=5){
  var lote=grupos.slice(j,j+5),ranges=lote.map(function(g){return prefixo+'A'+g.inicio+':'+col+g.fim;});
  var resp=Sheets.Spreadsheets.Values.batchGet(id,{ranges:ranges,valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'});
  if(!resp.valueRanges||resp.valueRanges.length!==lote.length)throw Error("V2: leitura incompleta "+nome);
  lote.forEach(function(g,i){var vals=resp.valueRanges[i].values||[];
   if(vals.length!==g.fim-g.inicio+1)throw Error("V2: intervalo incompleto "+ranges[i]);
   vals.forEach(function(row,k){dados[g.inicio-1+k]=row;});
  });
 }
 var recebidos=dados.slice(header).filter(function(r){return pgV2Norm_(r[envioIdx])==='V2';}).length;
 if(recebidos!==alvos)throw Error("V2: fonte mudou durante leitura "+nome+" ("+alvos+"/"+recebidos+")");
 if(nome==='CONSOLIDADO')pgV2ConferirPreProducao_(id,prefixo,cab[0],dados,grupos,envioIdx);
 return dados;
}
function pgV2CodigoMapaTP_(v) {
  return pgV2Norm_(v).replace(/[–—−]/g, '-').replace(/\s*-\s*/g, '-');
}

function pgV2IndexarTransportes_(linhas, hoje) {
  var indice = Object.create(null);
  linhas.forEach(function(r) {
    var codigo = pgV2CodigoMapaTP_(r.map);
    if (!codigo) return;
    var mapa = indice[codigo] || (indice[codigo] = { coleta: '', entregas: [] });
    // G pode estar preenchida antes do embarque; AK=NAO veta essa coleta.
    var coleta = pgV2Norm_(r.confirmacaoColeta) === 'NAO' ? '' : pgV2Data_(r.pick);
    var entrega = pgV2Data_(r.delivery);
    if (coleta && coleta <= hoje && coleta > mapa.coleta) mapa.coleta = coleta;
    if (entrega && entrega <= hoje) mapa.entregas.push(entrega);
  });
  Object.keys(indice).forEach(function(codigo) {
    var mapa = indice[codigo];
    mapa.entrega = mapa.entregas.reduce(function(ultima, d) {
      return (!mapa.coleta || d >= mapa.coleta) && d > ultima ? d : ultima;
    }, '');
    delete mapa.entregas;
  });
  return indice;
}

function pgV2VetoTipoMapa_(o) {
  var nao = /^(NAO|FALSE|0)$/;
  var sim = /^(SIM|TRUE|1)$/;
  var ciclo = pgV2Texto_(o.OUT_CICLO || o.CICLO);
  if (ciclo && ciclo !== '2027') return 'OUTRO_CICLO';
  if (!nao.test(pgV2Norm_(o.IS_REENTRADA)) || !nao.test(pgV2Norm_(o.IS_REENTRADA_ITEM)) ||
      (pgV2Texto_(o.COL_IS_REENTRADA) && !nao.test(pgV2Norm_(o.COL_IS_REENTRADA))) ||
      ['CHAMADO_TICKET','COL_CHAMADO_TICKET','NF_REENTRADA_ITEM'].some(function(k){ return !!pgV2Texto_(o[k]); }))
    return 'REENTRADA_OU_TIPO_NAO_COMPROVADO';
  if (sim.test(pgV2Norm_(o.OUT_IS_INCLUSIVO_AMPLIADO)) || sim.test(pgV2Norm_(o.IS_INCLUSIVO_AMPLIADO_ITEM)) ||
      pgV2Texto_(o.OUT_CHAMADO_INCLUSIVO_AMPLIADO)) return 'INCLUSIVO_AMPLIADO';
  return '';
}
function pgV2EventosApp_(matriz, linhas, transportes) {
  var h = (matriz[0] || []).map(pgV2Texto_);
  ['INFO_MAPA_CODE', '1. ID_Código SKU', '2. INF_Marca', 'QTD_SCAN', 'OUT_ENVIO',
    'OUT_CODIGO_GRAFICA', 'DESTINO_OUT', 'OUT_IS_CANCELADO', 'OUT_STATUS',
    'IS_REENTRADA', 'IS_REENTRADA_ITEM'].forEach(function(k) {
    if (h.indexOf(k) < 0) throw Error('V2 APP: cabeçalho ausente ' + k);
  });
  var identidades = Object.create(null), vistos = new Set(), eventos = [], porIdentidade = Object.create(null);
  var audit = { linhasV2: 0, cancelados: 0, semCorrespondencia: 0, duplicados: 0, semIdentidade: 0,
    semScan: 0, semTransportes: 0, comColeta: 0, comEntrega: 0, solicitados: 0, volumeSolicitado: 0,
    volumeVinculado: 0, volumeSemCorrespondencia: 0, volumeAmbiguo: 0, volumeAcimaPCP: 0,
    volumeNaoValidado: 0, naoValidados: 0, naoValidadosDetalhe: [] };
  linhas.forEach(function(l) {
    var k = pgV2Identidade_(l.MARCA_FINAL, l.GRAFICA_FINAL, l.SKU, l.CD_MAPA, 'V2');
    l._PG_V2_MAPA_VINCULO_VALIDADO = false;
    if (pgV2Norm_(l.ENVIO) !== 'V2' || pgV2Texto_(l.CICLO) !== '2027' ||
        !/^(SEM QUEBRA|MATERIAL ACABADORA|PRODUCAO COM ACABADORA|QUEBRAS - 50%)$/.test(pgV2Norm_(l['CARACTERÍSTICA DA SOLICITAÇÃO']))) return;
    (identidades[k] || (identidades[k] = [])).push(l);
  });
  var vetosMapa = Object.create(null);
  matriz.slice(1).forEach(function(row) {
    if (pgV2Norm_(row[h.indexOf('OUT_ENVIO')]) !== 'V2') return;
    var o = pgV2Objeto_(h,row), codigo = pgV2CodigoMapaTP_(o.INFO_MAPA_CODE || o.OUT_MAPA_CODE);
    var veto = pgV2VetoTipoMapa_(o);
    if (codigo && veto) vetosMapa[codigo] = veto;
  });
  // consolidado_app pode repetir o item físico em cada KIT que contém o SKU.
  // Só colapsar projeções quando o próprio OUT_ID comprovar contagem e quantidade.
  var projecoesPorSaida = Object.create(null), projecoesConfirmadas = Object.create(null);
  var ixKit = h.indexOf('1. ID_Código Kit'), ixDescKit = h.indexOf('1. ID_Descrição Kit');
  function pgProjecaoFisica_(row) { return JSON.stringify(h.map(function(_,j){return j===ixKit || j===ixDescKit ? null : (row[j] == null ? '' : row[j]);})); }
  matriz.slice(1).forEach(function(row) {
    if (pgV2Norm_(row[h.indexOf('OUT_ENVIO')]) !== 'V2') return;
    var o = pgV2Objeto_(h,row), codigo = pgV2CodigoMapaTP_(o.INFO_MAPA_CODE || o.OUT_MAPA_CODE);
    var saida = pgV2Texto_(o.OUT_ID);
    if (!codigo || !saida || ixKit < 0) return;
    var kSaida = JSON.stringify([codigo,saida]);
    var grupo = projecoesPorSaida[kSaida] || (projecoesPorSaida[kSaida] = {itens: new Map(), linhas:0, valido:true, qtd:pgV2Numero_(o.OUT_TOTAL_QUANTITY), n:pgV2Numero_(o.OUT_ITEM_COUNT)});
    var q = pgV2Numero_(o.QTD_SCAN);
    if (!pgV2Texto_(o.INFO_SCAN_ID || o.OUT_SCAN_ID) || !pgV2Texto_(o.NF_ITEM) || !pgV2Texto_(o['1. ID_Código SKU']) || !pgV2Texto_(o['1. ID_Código Kit']) || !q || grupo.qtd!==pgV2Numero_(o.OUT_TOTAL_QUANTITY) || grupo.n!==pgV2Numero_(o.OUT_ITEM_COUNT) || ['TRUE','SIM','1'].indexOf(pgV2Norm_(o.OUT_IS_CANCELADO)) >= 0 || /CANCELAD/.test(pgV2Norm_(o.OUT_STATUS))) { grupo.valido=false; return; }
    var chave = pgProjecaoFisica_(row), item = grupo.itens.get(chave);
    if (!item) { item={q:q,kits:new Set()}; grupo.itens.set(chave,item); }
    item.kits.add(pgV2Texto_(o['1. ID_Código Kit']));
    grupo.linhas++;
  });
  Object.keys(projecoesPorSaida).forEach(function(k) {
    var g=projecoesPorSaida[k];
    if (!g.valido || !g.n || !g.qtd || g.linhas<=g.itens.size || g.itens.size!==g.n) return;
    var total=0, temMultiKit=false;
    g.itens.forEach(function(item){total+=item.q; if(item.kits.size>1) temMultiKit=true;});
    if (temMultiKit && total===g.qtd) projecoesConfirmadas[k]=g.itens;
  });
  matriz.slice(1).forEach(function(row, i) {
    if (pgV2Norm_(row[h.indexOf('OUT_ENVIO')]) !== 'V2') return;
    var o = pgV2Objeto_(h, row);
    audit.linhasV2++;
    if (['TRUE', 'SIM', '1'].indexOf(pgV2Norm_(o.OUT_IS_CANCELADO)) >= 0 ||
        /CANCELAD/.test(pgV2Norm_(o.OUT_STATUS))) { audit.cancelados++; return; }
    var codigo = pgV2CodigoMapaTP_(o.INFO_MAPA_CODE || o.OUT_MAPA_CODE);
    var sku = pgV2Texto_(o['1. ID_Código SKU']), marca = pgV2Norm_(o['2. INF_Marca']);
    var grafica = pgV2Grafica_(o.OUT_CODIGO_GRAFICA || o.ORG_ID);
    var destino = pgV2Destino_(o.DESTINO_OUT || o.COL_DESTINO);
    var nf = pgV2Texto_(o.NF_ITEM), scan = pgV2Texto_(o.INFO_SCAN_ID || o.OUT_SCAN_ID);
    var kit = pgV2Texto_(o['1. ID_Código Kit']), q = pgV2Numero_(o.QTD_SCAN);
    if (!codigo || q === null) { audit.semIdentidade++; return; }
    if (q === 0) { audit.semTiragem = (audit.semTiragem || 0) + 1; return; }
    if (!scan) audit.semScan++;
    var k = pgV2Identidade_(marca, grafica, sku, destino, 'V2');
    var projecoes = projecoesConfirmadas[JSON.stringify([codigo,pgV2Texto_(o.OUT_ID)])];
    var projecao = projecoes && pgProjecaoFisica_(row);
    var itemFisico = projecoes && projecoes.get(projecao);
    var movimento = itemFisico ? JSON.stringify(['PROJECAO_KIT', codigo, pgV2Texto_(o.OUT_ID), projecao]) : JSON.stringify([codigo, scan || ('LINHA:' + (i + 2)), k, kit, nf, q]);
    if (itemFisico && itemFisico.kits.size>1) kit = '';
    if (vistos.has(movimento)) { audit.duplicados++; return; }
    vistos.add(movimento);
    var tp = transportes[codigo], col = tp && tp.coleta || null, ent = tp && tp.entrega || null;
    if (!tp) audit.semTransportes++;
    if (col) audit.comColeta++;
    if (ent) audit.comEntrega++;
    audit.solicitados++;
    audit.volumeSolicitado += q;
    var evento = { eventoTPVersao:2, _PG_V2_APP:true, linhaMapa:2000000+i+2, codigoMapa:codigo,
      nfVenda:nf, marca:marca, grafica:grafica, destino:destino, sku:sku, kit:kit, envio:'V2', envioRaw:'V2',
      chaveMapa:sku && marca && grafica && destino ? [marca,destino,grafica,sku,'V2'].join('') : '',
      vol:q, volumeSolicitado:q, volumeColetado:col?q:0, dataColeta:col, dataEntrega:ent, coletaTP:col,
      entregaTP:ent, dataAgendada:pgV2Data_(o.DATA_AGEND || o.AGENDAMENTO_COLETA) || null,
      statusTP:ent?'Entregue':col?'Coletado':'Sem data na Transportes',
      marcaOriginal:o['2. INF_Marca'], graficaOriginal:o.OUT_CODIGO_GRAFICA, destinoOriginal:o.DESTINO_OUT };
    eventos.push(evento);
    var alvo = identidades[k] || [];
    var motivo = vetosMapa[codigo] || '';
    if (!motivo && (!evento.chaveMapa || !alvo.length)) motivo = 'SEM_IDENTIDADE_CORRESPONDENTE_NO_PCP_V2_2027';
    // Um SKU avulso pode abastecer vários kits no mesmo destino. A OP não
    // identifica a remessa; o volume físico deve ser rateado uma única vez.
    if (!motivo && alvo.some(function(l){return l._SOURCE === 'PCP';}) &&
        alvo.some(function(l){return l._SOURCE === 'ACABADORA';})) motivo = 'IDENTIDADE_AMBIGUA_ENTRE_FONTES_V2_2027';
    evento._PG_V2_MAPA_VINCULO_VALIDADO = !motivo;
    if (motivo) {
      evento.motivoSemVinculo = motivo;
      audit.naoValidados++;
      audit.volumeNaoValidado += q;
      audit.naoValidadosDetalhe.push({linha:i+2,mapa:codigo,marca:marca,grafica:grafica,sku:sku,destino:destino,volume:q,motivo:motivo});
      if (motivo === 'IDENTIDADE_AMBIGUA_ENTRE_FONTES_V2_2027') audit.volumeAmbiguo += q;
      if (motivo === 'SEM_IDENTIDADE_CORRESPONDENTE_NO_PCP_V2_2027') { audit.semCorrespondencia++; audit.volumeSemCorrespondencia += q; }
      return;
    }
    (porIdentidade[k] || (porIdentidade[k] = [])).push(evento);
  });
  var alocar = function(eventosGrupo, tipo, grupo) {
    var campo = tipo === 'coleta' ? 'coletaTP' : 'entregaTP';
    var fila = eventosGrupo.filter(function(e) { return e[campo]; })
      .sort(function(a,b) { return a[campo].localeCompare(b[campo]) || a.linhaMapa-b.linhaMapa; });
    var cursor = 0, saldo = fila.length ? fila[0].volumeSolicitado : 0;
    grupo.forEach(function(l, pos) {
      var falta = pos === grupo.length-1 ? Infinity : l.TIRAGEM, parcelas = l._PG_V2_EVENTOS_TP[tipo];
      while (falta > 0 && cursor < fila.length) {
        var e = fila[cursor], volume = Math.min(falta, saldo);
        parcelas.push({data:e[campo], volume:volume, codigoMapa:e.codigoMapa, linhaMapa:e.linhaMapa,
          chaveMapa:e.chaveMapa, kit:e.kit});
        falta -= volume; saldo -= volume;
        if (!saldo && ++cursor < fila.length) saldo = fila[cursor].volumeSolicitado;
      }
    });
  };
  Object.keys(identidades).forEach(function(k) {
    var grupo = identidades[k], ev = porIdentidade[k] || [];
    var solicitado = ev.reduce(function(s,e) { return s+e.volumeSolicitado; },0);
    var ambiguo = grupo.some(function(l) { return l._SOURCE === 'PCP'; }) &&
      grupo.some(function(l) { return l._SOURCE === 'ACABADORA'; });
    grupo.forEach(function(l) { l._PG_V2_EVENTOS_TP = {coleta:[], entrega:[]}; });
    if (ambiguo) {
      if (ev.length) {
        audit.identidadesAmbiguas = (audit.identidadesAmbiguas || 0) + 1;
        audit.volumeAmbiguo += solicitado;
      }
      return;
    }
    alocar(ev, 'coleta', grupo);
    alocar(ev, 'entrega', grupo);
    var restante = solicitado;
    grupo.forEach(function(l, pos) {
      var total = l.TIRAGEM;
      var sol = pos === grupo.length-1 ? restante : Math.min(total, restante);
      restante -= sol;
      var c = l._PG_V2_EVENTOS_TP.coleta, e = l._PG_V2_EVENTOS_TP.entrega;
      var real = c.reduce(function(s,p) { return s+p.volume; },0);
      if (ev.length) { l._PG_V2_COLETA_FONTE = 'TRANSPORTES'; l._PG_V2_MAPA_VINCULO_VALIDADO = true; }
      l['TIRAGEM COLETADA'] = real; l.GIRO_COLETADA_AZ = real; l.VOLUME_AZ = real;
      l['STATUS COLETA'] = real >= total && total > 0 ? 'Coleta OK' : real > 0 ? 'Coletado a menos' : 'Pendente';
      l.GIRO_STATUS_AY = l['STATUS COLETA'];
      l['TIRAGEM AGENDADA'] = sol-real;
      l.DATA_DZ = l.Coleta_TP = c.length ? c[c.length-1].data : '';
      l.DATA_EA = l.Entrega_TP = e.length ? e[e.length-1].data : '';
    });
    audit.volumeVinculado += solicitado;
    audit.volumeAcimaPCP += Math.max(0, solicitado-grupo.reduce(function(s,l) { return s+l.TIRAGEM; },0));
  });
  return {eventos:eventos,auditoria:audit};
}

var PG_V2_FONTES_DIRETAS_ = {
 pcp:{id:'1a23ywSGYdeAb4ZEoLHz4DtLAdqoWdGAFnBwQPaN1_Nc',aba:'CONSOLIDADO',largura:56,cabecalho:2},
 acab:{id:'13RTXxoBhFm35l8wgPQs4NB_ty3GoI4hMtJtX7905ix0',aba:'Consolidado',largura:63,cabecalho:1},
 mapa:{id:'1HxKyD0K6lqyR3m3VGWuttl8Vpb3ESGOkYKOKW5A9T2c',aba:'consolidado_app',largura:105}
};
// Custos e OC do Principal V2-27: o PCP não traz as datas finais destas etapas.
// Não usar "Ultima data validada" do PCP: sua busca só por SKU cruza ciclos e rotas.
function pgV2VincularCustosPrincipal_(linhas, matrizCustos, matrizOC, hoje) {
  var audit={custosConfirmados:0,ocsConfirmadas:0,semVinculoSeguro:0,validacoesVetadas:0};
  var key=(marca,grafica,sku,cd)=>{
    var m=pgV2Norm_(marca),g=pgV2Grafica_(grafica),s=pgV2Norm_(sku),d=pgV2Destino_(pgV2Texto_(cd).replace(/_/g,' '));
    if(m==='PLENO')m='PLE';
    return m&&g&&s&&d ? JSON.stringify([m,g,s,d]) : '';
  };
  var ocToken=v=>pgV2Texto_(v).replace(/\.0+$/,'');
  var vetada=v=>/\bCANCEL|\bCUSTO ERRADO\b/.test(pgV2Norm_(v));
  var dataReal=v=>{var d=pgV2Data_(v);return d&&d<=hoje?d:'';};
  var header=(m,cols)=>{var h=(m[1]||[]).map(pgV2Norm_);return cols.map(c=>{
    var i=h.indexOf(pgV2Norm_(c));if(i<0)throw Error('Principal V2: coluna financeira ausente: '+c);return i;
  });};
  var ci=header(matrizCustos,['ID do lote da validação','Tipo de produção','Ciclo','Marca','SKU','Destino','Tiragem','Gráfica','Status Validação','Data fim','Observação Validação de custos','Número do chamado','Número da OC','Status aprovação 1','Status aprovação total']);
  var oi=header(matrizOC,['ID','ENVIO','TIPO','N° CHAMADO/ REQUISIÇÃO','DT. ENVIO OC','NÚMERO OC','STATUS APROVAÇÃO - NÍVEL 1 (SELECIONAR A OPÇÃO)','OBSERVAÇÃO (INSERIR OBSERVAÇÃO SE NECESSÁRIO)','STATUS OC']);
  var ocs=new Map(), grupos=new Map(), pcp=new Map(), pernas=new Map();
  matrizOC.slice(2).forEach(row=>{
    var [id,envio,tipo,chamado,data,oc,apv,obs,st]=oi.map(i=>row[i]);
    id=pgV2Norm_(id);chamado=ocToken(chamado);oc=ocToken(oc);
    if(pgV2Norm_(envio)!=='V2/27'||pgV2Norm_(tipo)!=='PRINCIPAL'||!id||!chamado||!/^\d+$/.test(oc))return;
    var k=JSON.stringify([id,chamado,oc]);
    var d=pgV2Norm_(apv)==='APROVADA'&&/^CONCLUID[AO]$/.test(pgV2Norm_(st))&&!vetada(obs)?dataReal(data):'';
    if(!ocs.has(k))ocs.set(k,new Set());ocs.get(k).add(d);
  });
  matrizCustos.slice(2).forEach(row=>{
    var [id,tipo,ciclo,marca,sku,cd,q,grafica,status,data,obs,chamado,oc,apv1,apv2]=ci.map(i=>row[i]);
    id=pgV2Norm_(id);
    if(pgV2Norm_(tipo)!=='PRINCIPAL'||pgV2Norm_(ciclo)!=='V2-27'||!id)return;
    var k=key(marca,grafica,sku,cd);q=pgV2Numero_(q);
    if(!k||!Number.isInteger(q)||q<=0)return;
    var veto=vetada(obs)||vetada(apv1)||vetada(apv2);
    if(veto)audit.validacoesVetadas++;
    var d=!veto&&/^CONCLUID[AO]$/.test(pgV2Norm_(status))?dataReal(data):'';
    var ns=ocToken(oc),reg=ocs.get(JSON.stringify([id,ocToken(chamado),ns]));
    var doc=!veto&&reg&&reg.size===1?[...reg][0]:'';
    if(!grupos.has(k))grupos.set(k,[]);
    grupos.get(k).push({q:q,d:d,doc:doc});
  });
  linhas.forEach(l=>{
    if(l.ENVIO!=='V2'||String(l.CICLO)!=='2027'||/REENTRADA|CHAMADO/.test(pgV2Norm_(l['CARACTERÍSTICA DA SOLICITAÇÃO'])))return;
    if(!Number.isInteger(l.TIRAGEM)||l.TIRAGEM<=0)return;
    if(l._SOURCE==='ACABADORA'){
      var origem=l['GRÁFICA DE ORIGEM'],entrada=key(l.MARCA_FINAL,origem,l.SKU_REAL,l.GRAFICA_FINAL);
      var saida=key(l.MARCA_FINAL,origem,l.SKU_REAL,l.CD_FINAL);
      if(entrada&&saida&&entrada!==saida){
        if(!pernas.has(entrada))pernas.set(entrada,[]);
        pernas.get(entrada).push({saida:saida,q:l.TIRAGEM});
      }
      return;
    }
    if(l._SOURCE!=='PCP')return;
    var k=key(l.MARCA_FINAL,l.GRAFICA_FINAL,l.SKU_REAL,l.CD_FINAL);
    if(!k)return;
    if(!pcp.has(k))pcp.set(k,[]);
    pcp.get(k).push(l);
  });
  pcp.forEach((alvos,k)=>{
    var fontes=grupos.get(k);
    // Só ligar via acabadora se o PCP Acabadoras provar rota única e mesma tiragem
    // no mesmo SKU/marca/origem. Não equiparar destinos por semelhança de nome.
    var perna=pernas.get(k);
    if(!fontes&&alvos.length===1&&perna&&perna.length===1&&perna[0].q===alvos[0].TIRAGEM&&!pcp.has(perna[0].saida))
      fontes=grupos.get(perna[0].saida);
    if(!fontes)return;
    // Um registro de validação não pode confirmar várias linhas do PCP.
    var qmap=new Map();
    alvos.forEach(l=>{if(!qmap.has(l.TIRAGEM))qmap.set(l.TIRAGEM,[]);qmap.get(l.TIRAGEM).push(l);});
    qmap.forEach((atual,q)=>{
      var candidatos=fontes.filter(f=>f.q===q);
      if(atual.length!==1||candidatos.length!==1){audit.semVinculoSeguro+=atual.length;return;}
      var l=atual[0],f=candidatos[0];
      if(f.d){l['Validação de Custo Final Real']=f.d;audit.custosConfirmados++;}
      // A data registrada é a do envio da OC, apenas quando a OC está concluída e aprovada.
      if(f.doc){l['OC Final Real']=f.doc;audit.ocsConfirmadas++;}
    });
  });
  return audit;
}
function pgV2LerCustosPrincipal_() {
  var id='1lXG3CJkBSvuIO-Yv1jS5jVoYD5wVUAnZO1z4iph_YZ8', destino='1eUPQMyCEO5pPTjfMQKgop1-OA7jEh-2xJikosM552lQ';
  var grade=pgValoresComRetentativa_(id,"'Consolidado'!C3:D",false).values||[];
  var blocos=[];
  grade.forEach((r,i)=>{
    if(pgV2Norm_(r[0])!=='PRINCIPAL'||pgV2Norm_(r[1])!=='V2-27')return;
    var n=i+3,b=blocos[blocos.length-1];
    if(b&&n-b.fim<=10&&n-b.inicio<299)b.fim=n;else blocos.push({inicio:n,fim:n});
  });
  var custos=pgValoresComRetentativa_(id,"'Consolidado'!A1:AH2",false).values||[];
  for(var j=0;j<blocos.length;j+=10){
    var rs=blocos.slice(j,j+10).map(b=>"'Consolidado'!A"+b.inicio+":AH"+b.fim);
    var l=Sheets.Spreadsheets.Values.batchGet(id,{ranges:rs,valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges||[];
    if(l.length!==rs.length)throw Error('Principal V2: leitura parcial da validação de custos.');
    l.forEach(r=>(r.values||[]).forEach(row=>custos.push(row)));
  }
  var esperado=grade.filter(r=>pgV2Norm_(r[0])==='PRINCIPAL'&&pgV2Norm_(r[1])==='V2-27').length;
  if(custos.slice(2).filter(r=>pgV2Norm_(r[2])==='PRINCIPAL'&&pgV2Norm_(r[3])==='V2-27').length!==esperado)
    throw Error('Principal V2: validação de custos mudou durante a leitura.');
  return {custos:custos,oc:pgValoresComRetentativa_(destino,"'BD OC'!A1:T",false).values||[]};
}

var pgV2CargaDiretaMemo_ = null;
function pgV2CargaDireta_(){
 if(pgV2CargaDiretaMemo_)return pgV2CargaDiretaMemo_;
 var p=PG_V2_FONTES_DIRETAS_.pcp,a=PG_V2_FONTES_DIRETAS_.acab,m=PG_V2_FONTES_DIRETAS_.mapa;
 var pcp=pgV2AdaptarPCP_(pgV2LerDireto_(p.id,p.aba,p.largura),false,p.cabecalho);
 var acab=pgV2AdaptarPCP_(pgV2LerDireto_(a.id,a.aba,a.largura),true,a.cabecalho);
 var linhas=pcp.linhas.concat(acab.linhas);
 var hoje=Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
 var fontesCustos=pgV2LerCustosPrincipal_();
 var custos=pgV2VincularCustosPrincipal_(linhas,fontesCustos.custos,fontesCustos.oc,hoje);
 var transportes=pgV2IndexarTransportes_(pgChLerTransportes_(true).rows,hoje);
 var app=pgV2EventosApp_(pgV2LerDireto_(m.id,m.aba,m.largura),linhas,transportes);
 pgV2CargaDiretaMemo_={linhas:linhas,eventos:app.eventos,auditoria:{pcp:pcp.auditoria,acab:acab.auditoria,app:app.auditoria,custosPrincipal:custos,geradoEm:new Date().toISOString()}};
 return pgV2CargaDiretaMemo_;
}
function diagnosticarV2FontesDiretas(){var x=pgV2CargaDireta_();console.log(JSON.stringify(x.auditoria));return x.auditoria;}
// Preparação independente: gera JSONs reais no Drive, sem substituir o dashboard publicado.
// A promoção ao dashboard somente depois de validar os dados e o roteamento.
function gerarJSONsV2Diretos(){
 var x=pgV2CargaDireta_(),pcp=x.linhas.filter(function(l){return l._SOURCE==='PCP';}),acab=x.linhas.filter(function(l){return l._SOURCE==='ACABADORA';});
 var arquivos={'cache_v2_pcp_direto.json':pcp,'cache_v2_acabadoras_direto.json':acab,'cache_v2_mapa_app.json':x.eventos,'cache_v2_internalizacao.json':{status:'NAO_APURADO',motivo:'Sem fonte de internalizacao V2 2027 validada; nao assumir saldo V1 como V2.',registros:[]},'cache_v2_auditoria.json':x.auditoria};
 Object.keys(arquivos).forEach(function(nome){if(!salvarJSONNoDrive(nome,arquivos[nome]))throw Error('V2: falha gravando '+nome);});
 return x.auditoria;
}
