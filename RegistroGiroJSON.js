// PG_GIRO_PRAZOS_JSON_V41
// Registro append-only, para futura consolidação com outros JSONs.
// O histórico original de observações continua sendo salvo pela função existente.
function pgGiroPastaJSONV41_() {
  // Pasta dedicada às observações, independente da pasta de cache do portal.
  // A conta de execução precisa ter acesso de edição a esta pasta.
  return DriveApp.getFolderById('1BE3_IL2lfsuFfR3JD1a7Bx7PLtc3Oug-');
}

function pgGiroDocumentoJSONV41_(pasta, nome) {
  var arquivos = pasta.getFilesByName(nome);
  var arquivo = arquivos.hasNext() ? arquivos.next() : null;
  if (!arquivo) return { arquivo: null,
    documento: {schema:'pgportal.giro.observacoes.v1', atualizadoEm:'', registros:[]} };
  var parsed = JSON.parse(arquivo.getBlob().getDataAsString('UTF-8') || '{}');
  if (!parsed || !Array.isArray(parsed.registros)) throw new Error('Formato de JSON anterior incompatível.');
  return { arquivo: arquivo, documento: parsed };
}
function salvarObsGiroComJSONV41(tipo, chave, texto, contexto, eventoId) {
  // Primeiro conserva o fluxo já existente e seu histórico.
  var resultado = pgSalvarObsGiroPortal_(tipo, chave, texto, contexto, eventoId);
  if (!resultado || !resultado.success) return resultado;
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    var pasta = pgGiroPastaJSONV41_();
    var nome = 'Giro_Diario_Observacoes.json';
    var atual = pgGiroDocumentoJSONV41_(pasta, nome);
    var d = atual.documento;
    var id = String(resultado.id || eventoId || Utilities.getUuid());
    var registro = {
      id:id, tipo:String(tipo), chave:String(chave),
      contexto:JSON.parse(String(contexto || '{}')),
      texto:String(texto), registradoEm:new Date().toISOString(),
      usuario:String(resultado.user || ''),
      origem:'PGPORTAL / Giro Diario', status:'registrado'
    };
    if (!d.registros.some(function(x) { return x.id === id; })) d.registros.push(registro);
    d.atualizadoEm = new Date().toISOString();
    var conteudo = JSON.stringify(d, null, 2);
    if (atual.arquivo) atual.arquivo.setContent(conteudo);
    else pasta.createFile(nome, conteudo, MimeType.PLAIN_TEXT);
    resultado.jsonSaved = true;
    resultado.jsonEventId = id;
  } catch (e) {
    // Não regravar o histórico original: ele já foi salvo com sucesso.
    console.error('JSON Giro V41:', e);
    resultado.jsonSaved = false;
    resultado.jsonError = String(e.message || e);
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
  return resultado;
}
function obterJSONGiroV41() {
  try {
    var pasta = pgGiroPastaJSONV41_();
    var atual = pgGiroDocumentoJSONV41_(pasta, 'Giro_Diario_Observacoes.json');
    return {success:true, documento:atual.documento};
  } catch(e) {
    return {success:false, error:String(e.message || e)};
  }
}

// PG_REPORT_POS_JSON_V42C

// O histórico permanece append-only na PCPs. Um ID por intenção torna o retry
// seguro e impede que uma resposta atrasada substitua a nota de outra pessoa.
var PG_GIRO_REVISAO_CHAVE = 'PG_GIRO_REVISAO_V2';
function pgGiroRevisao_(chave) {
  chave=chave||PG_GIRO_REVISAO_CHAVE;
  var cache = typeof CacheService !== 'undefined' ? CacheService.getScriptCache() : null;
  var valor = cache ? cache.get(chave) : null;
  if (!valor) {
    valor = typeof PropertiesService !== 'undefined'
      ? PropertiesService.getScriptProperties().getProperty(chave) || '0' : '0';
    if (cache) cache.put(chave, valor, 21600);
  }
  return valor;
}
function pgGiroInvalidarRevisao_(chave) {
  chave=chave||PG_GIRO_REVISAO_CHAVE;
  var valor = new Date().getTime() + ':' + Utilities.getUuid();
  if (typeof PropertiesService !== 'undefined') {
    PropertiesService.getScriptProperties().setProperty(chave, valor);
  }
  if (typeof CacheService !== 'undefined') CacheService.getScriptCache().put(chave, valor, 21600);
  return valor;
}
function pgGiroEventoId_(id) {
  if (id == null || id === '') return Utilities.getUuid();
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(id)) {
    throw new Error('Identificador da observação inválido.');
  }
  return id;
}
function pgGiroContexto_(contexto) {
  var texto = typeof contexto === 'string' ? contexto : JSON.stringify(contexto || {});
  if (texto.length > 40000) throw new Error('Contexto da observação acima do limite.');
  var obj;
  try { obj = JSON.parse(texto || '{}'); } catch (e) { throw new Error('Contexto da observação inválido.'); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Contexto da observação inválido.');
  return {texto: JSON.stringify(obj), objeto: obj};
}
function pgGiroEventoLinha_(row, tipo, indice) {
  var contexto = {};
  try { contexto = JSON.parse(String(row[4] || '{}')); } catch (e) {}
  var data = row[0] instanceof Date
    ? Utilities.formatDate(row[0], 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm:ss') : String(row[0] || '');
  return {id: String(row[5] || ('legado:' + tipo + ':' + indice)), data: data, sequencia: Number(indice),
    user: String(row[1] || ''), chave: pgGiroNormalizarChave_(tipo, row[2]),
    obs: String(row[3] || ''), tipo: tipo, contexto: contexto};
}
function pgGiroLerAba_(sheet, tipo, desde) {
  var mapa = {}, ultima = sheet ? sheet.getLastRow() : 0;
  if (!ultima || desde >= ultima) return {historico: mapa, ultima: ultima};
  var primeira = Math.max(1, Number(desde || 0) + 1);
  var colunas = typeof sheet.getMaxColumns === 'function' ? Math.min(6, sheet.getMaxColumns()) : 6;
  var linhas = sheet.getRange(primeira, 1, ultima - primeira + 1, colunas).getValues();
  var eventos = linhas.map(function(row, i) { return pgGiroEventoLinha_(row, tipo, primeira + i); })
    .filter(function(e) { return e.chave && e.obs.trim() && !/^data(?: e hora)?$/i.test(e.data); });
  // A data, seguida da posição append-only, determina a ordem do legado.
  eventos.reverse().sort(function(a, b) {
    var av = pgGiroMomento_(a.data), bv = pgGiroMomento_(b.data);
    return (isFinite(bv) ? bv : -Infinity) - (isFinite(av) ? av : -Infinity) || b.sequencia - a.sequencia;
  });
  var ids = Object.create(null);
  eventos.forEach(function(e) {
    if (ids[e.id]) return;
    ids[e.id] = true;
    if (!mapa[e.chave]) mapa[e.chave] = [];
    mapa[e.chave].push(e);
  });
  return {historico: mapa, ultima: ultima};
}
function pgBuscarHistoricoObsGiroPortal_() {
  var ss = pgArquivoObservacoesGiro_();
  return {master: pgGiroLerAba_(ss.getSheetByName('Obs_Cockpit'), 'MASTER', 0).historico,
    sku: pgGiroLerAba_(ss.getSheetByName('Obs_Cockpit_sku'), 'SKU', 0).historico};
}
function pgGiroValidarHistoricoObs_(fonte) {
  if (!fonte || typeof fonte !== 'object' || Array.isArray(fonte)) {
    throw new Error('Histórico de observações inválido.');
  }
  ['master','sku'].forEach(function(tipo) {
    var grupos = fonte[tipo];
    if (!grupos || typeof grupos !== 'object' || Array.isArray(grupos)) {
      throw new Error('Histórico de observações sem mapa ' + tipo + '.');
    }
    Object.keys(grupos).forEach(function(chave) {
      if (!chave.trim() || !Array.isArray(grupos[chave]) || grupos[chave].some(function(e) {
        return !e || typeof e !== 'object' || Array.isArray(e) ||
          (typeof e.obs !== 'string' && typeof e.obs !== 'number');
      })) throw new Error('Histórico de observações inválido na chave ' + chave + '.');
    });
  });
  return fonte;
}

// A primeira fonte prevalece em um mesmo evento. Campos adicionais do cache
// continuam preservados; IDs distintos não apagam repetições legítimas.
function pgGiroMesclarHistoricosObs_(fontes) {
  fontes.forEach(pgGiroValidarHistoricoObs_);
  var saida = {master:{}, sku:{}};
  ['master','sku'].forEach(function(tipo) {
    var ids = Object.create(null), assinaturas = Object.create(null);
    fontes.forEach(function(fonte) {
      Object.keys(fonte[tipo]).forEach(function(chave) {
        var normal = pgGiroNormalizarChave_(tipo === 'sku' ? 'SKU' : 'MASTER', chave);
        var destino = saida[tipo][normal] || (saida[tipo][normal] = []);
        fonte[tipo][chave].forEach(function(e) {
          var id = String(e.id || '').trim(), chaveId = normal + '\u0001' + id;
          var assinatura = [normal,e.data || '',e.user || '',e.obs].join('\u0001');
          var mesmo = id ? ids[chaveId] : null;
          if (!mesmo) {
            var candidatos = assinaturas[assinatura] || [];
            mesmo = candidatos.filter(function(x) { return !id || !x.id; })[0];
          }
          if (mesmo) {
            Object.keys(e).forEach(function(campo) {
              if (mesmo[campo] == null || mesmo[campo] === '') {
                mesmo[campo] = e[campo] && typeof e[campo] === 'object'
                  ? JSON.parse(JSON.stringify(e[campo])) : e[campo];
              }
              else if (campo === 'contexto' && e.contexto && typeof e.contexto === 'object' &&
                mesmo.contexto && typeof mesmo.contexto === 'object') {
                Object.keys(e.contexto).forEach(function(k) {
                  if (!Object.prototype.hasOwnProperty.call(mesmo.contexto,k)) mesmo.contexto[k] = e.contexto[k];
                });
              }
            });
          } else {
            mesmo = {};
            Object.keys(e).forEach(function(campo) { mesmo[campo] = e[campo]; });
            if (e.contexto && typeof e.contexto === 'object') {
              mesmo.contexto = JSON.parse(JSON.stringify(e.contexto));
            }
            destino.push(mesmo);
            (assinaturas[assinatura] || (assinaturas[assinatura] = [])).push(mesmo);
          }
          if (id) ids[chaveId] = mesmo;
        });
      });
    });
    Object.keys(saida[tipo]).forEach(function(chave) {
      saida[tipo][chave].sort(function(a,b) {
        var av = pgGiroMomento_(a.data), bv = pgGiroMomento_(b.data);
        return (isFinite(bv) ? bv : -Infinity) - (isFinite(av) ? av : -Infinity) ||
          Number(b.sequencia || 0)-Number(a.sequencia || 0);
      });
    });
  });
  return saida;
}

// Arquivo inexistente permite iniciar o cache. Um arquivo existente vazio,
// corrompido ou com formato inesperado nunca autoriza apagar o histórico.
function pgGiroLerCacheObsSeguro_(pasta) {
  pasta = pasta || DriveApp.getFolderById(PASTA_CACHE_ID);
  var arquivos = pasta.getFilesByName('cache_observacoes.json'), fontes = [];
  while (arquivos.hasNext()) {
    var fonte;
    try { fonte = JSON.parse(arquivos.next().getBlob().getDataAsString('UTF-8')); }
    catch(e) { throw new Error('Cache de observações ilegível: ' + String(e.message || e)); }
    fontes.push(pgGiroValidarHistoricoObs_(fonte));
  }
  return {existe:fontes.length > 0, historico:pgGiroMesclarHistoricosObs_(fontes)};
}

function pgBuscarHistoricoObsGiroCacheSeguro_() {
  var cache = pgGiroLerCacheObsSeguro_();
  return pgGiroMesclarHistoricosObs_([pgBuscarHistoricoObsGiroPortal_(),cache.historico]);
}

// A consulta leve pode usar a outra fonte quando uma falha. As gravações de
// cache usam a leitura estrita acima e preservam todos os campos do histórico.
function buscarHistoricoObsGiroLeve() {
  var fontes = [], origens = [], avisos = [];
  try { fontes.push(pgGiroArquivoPersistido_().dados); origens.push('JSON Giro'); } catch(e){ avisos.push(String(e.message||e)); }
  try {
    fontes.push(pgGiroValidarHistoricoObs_(pgBuscarHistoricoObsGiroPortal_()));
    origens.push('PCPs');
  } catch(e) { avisos.push('PCPs: ' + String(e.message || e)); }
  try {
    var cache = pgGiroLerCacheObsSeguro_();
    if (cache.existe) {
      fontes.push(cache.historico);
      origens.push('cache_observacoes.json');
    }
  } catch(e) { avisos.push('Cache Drive: ' + String(e.message || e)); }
  if (!origens.length) return {success:false,
    error:'Nenhuma fonte de observacoes disponivel. ' + avisos.join(' | ')};
  var completo = pgGiroMesclarHistoricosObs_(fontes), saida = {master:{},sku:{}}, totais = {master:0,sku:0};
  ['master','sku'].forEach(function(tipo) {
    Object.keys(completo[tipo]).forEach(function(chave) {
      var eventos = completo[tipo][chave].filter(function(e) { return String(e.obs).trim(); });
      saida[tipo][chave] = eventos.map(function(e) {
        return {id:String(e.id || ''),data:e.data || '',sequencia:Number(e.sequencia || 0),
          user:e.user || '',obs:String(e.obs),tipo:tipo === 'sku' ? 'SKU' : 'MASTER'};
      });
      totais[tipo] += eventos.length;
    });
  });
  return {success:true,historico:saida,totais:totais,origens:origens,avisos:avisos};
}
const PG_CH_OBS_ABA='Obs_Chamados', PG_CH_OBS_REVISAO='PG_CH_OBS_REVISAO_V1', PG_CH_OBS_ESCOPO=Object.freeze({});
function pgSalvarObsGiroPortal_(tipo, chave, obs, contextoStr, eventoId, escopo) {
  var lock, bloqueado = false;
  try {
    if (tipo !== 'MASTER' && tipo !== 'SKU' && !(tipo === 'CHAMADO' && escopo === PG_CH_OBS_ESCOPO)) throw new Error('Tipo de observação inválido.');
    chave = pgGiroNormalizarChave_(tipo, chave);
    obs = String(obs == null ? '' : obs).trim();
    if (!chave || !obs) throw new Error('Chave e observação são obrigatórias.');
    if (chave.length > 2000 || obs.length > 10000) throw new Error('Observação acima do limite.');
    var id = pgGiroEventoId_(eventoId), contexto = pgGiroContexto_(contextoStr);
    lock = LockService.getScriptLock();
    lock.waitLock(20000); bloqueado = true;
    var ss = pgArquivoObservacoesGiro_();
    var nome = tipo === 'CHAMADO' ? PG_CH_OBS_ABA : tipo === 'SKU' ? 'Obs_Cockpit_sku' : 'Obs_Cockpit';
    var sheet = ss.getSheetByName(nome);
    if (!sheet) {
      sheet = ss.insertSheet(nome);
      sheet.appendRow(['Data e Hora', 'Usuário', 'Chave de Ligação', 'Observação', 'Contexto Físico (JSON)', 'Evento']);
      sheet.getRange(1, 1, 1, 6).setFontWeight('bold').setBackground('#284081').setFontColor('white');
      sheet.setFrozenRows(1);
    }
    if (typeof sheet.getMaxColumns === 'function' && sheet.getMaxColumns() < 6) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), 6 - sheet.getMaxColumns());
    }
    var email = 'Anônimo';
    try { email = String(Session.getActiveUser().getEmail() || '').trim() || 'Anônimo'; } catch (e) {}
    if(tipo==='CHAMADO' && email==='Anônimo')throw new Error('Entre com sua conta para registrar a observação.');
    var ultima = sheet.getLastRow();
    // Procura só a coluna de IDs; não relê centenas de observações a cada tecla.
    if (ultima > 0 && eventoId) {
      var encontrada = sheet.getRange(1, 6, ultima, 1).createTextFinder(id).matchEntireCell(true).findNext();
      if (encontrada) {
        var existente = pgGiroEventoLinha_(sheet.getRange(encontrada.getRow(), 1, 1, 6).getValues()[0], tipo, encontrada.getRow());
        if (existente.chave !== chave || existente.obs !== obs || (tipo==='CHAMADO' && existente.user!==email) || JSON.stringify(existente.contexto) !== contexto.texto) {
          throw new Error('Este identificador já foi usado para outra observação.');
        }
        existente.success = true; existente.duplicate = true;
        return existente;
      }
    }
    var agora = new Date();
    // As cinco primeiras colunas e as chaves antigas continuam compatíveis.
    var proteger = function(texto) { return /^[=+@-]/.test(texto) ? "'" + texto : texto; };
    sheet.appendRow([agora, proteger(email), chave, proteger(obs), contexto.texto, id]);
    SpreadsheetApp.flush();
    var sequencia = sheet.getLastRow();
    pgGiroInvalidarRevisao_(tipo==='CHAMADO'?PG_CH_OBS_REVISAO:undefined);
    return {success: true, duplicate: false, id: id, tipo: tipo, chave: chave, sequencia: sequencia,
      data: Utilities.formatDate(agora, 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm:ss'),
      user: email, obs: obs, contexto: contexto.objeto};
  } catch (e) {
    return {success: false, error: String(e.message || e)};
  } finally { if (bloqueado) lock.releaseLock(); }
}
function salvarObsGiroPortal(tipo, chave, obs, contextoStr, eventoId) {
  if(tipo!=='MASTER'&&tipo!=='SKU')return {success:false,error:'Tipo de observação inválido.'};
  return pgGiroSalvarDiretoJSON_(tipo, chave, obs, contextoStr, eventoId);
}
function buscarAtualizacoesGiroPortal(revisao) {
  // Leitura da revisão antes das linhas: uma gravação concorrente depois deste
  // ponto reaparece no próximo delta, em vez de ficar oculta por um token novo.
  var id = pgGiroRevisao_();
  var agora = new Date().getTime();
  var conferirCompleto = !revisao || !Number.isFinite(revisao.conferidoEm) || agora - revisao.conferidoEm >= 60000;
  if (revisao && revisao.id === id && !conferirCompleto) return {success: true, alterado: false, revisao: revisao};
  var ss;
  try { ss = pgArquivoObservacoesGiro_(); } catch(e) {
    return {success:true,alterado:true,parcial:false,historico:pgGiroHistoricoDisponivel_(),previsoes:{},revisao:{id:id,conferidoEm:agora}};
  }
  var m = ss.getSheetByName('Obs_Cockpit'), s = ss.getSheetByName('Obs_Cockpit_sku');
  var p = ss.getSheetByName(PG_ECD_PREVISOES_ABA);
  var parcial = !!(!conferirCompleto && revisao && Number.isInteger(revisao.master) && Number.isInteger(revisao.sku) && Number.isInteger(revisao.previsoes)
    && revisao.master >= 0 && revisao.sku >= 0 && revisao.previsoes >= 0
    && revisao.master <= (m ? m.getLastRow() : 0) && revisao.sku <= (s ? s.getLastRow() : 0)
    && revisao.previsoes <= (p ? p.getLastRow() : 0));
  var master = pgGiroLerAba_(m, 'MASTER', parcial ? revisao.master : 0);
  var sku = pgGiroLerAba_(s, 'SKU', parcial ? revisao.sku : 0);
  var previsoes = pgECDLerRegistros_(p, parcial ? revisao.previsoes : 0);
  var saida = {};
  Object.keys(previsoes.previsoes).forEach(function(k) { saida[k] = pgECDPublica_(previsoes.previsoes[k]); });
  return {success: true, alterado: true, parcial: parcial,
    historico: pgGiroMesclarHistoricosObs_([pgGiroArquivoPersistido_().dados,{master:master.historico,sku:sku.historico}]), previsoes: saida,
    revisao: {id: id, master: master.ultima, sku: sku.ultima, previsoes: previsoes.ultima,
      conferidoEm: parcial ? revisao.conferidoEm : agora}};
}


function pgGiroArquivoPersistido_() {
  var pasta=DriveApp.getFolderById(PASTA_CACHE_ID);
  var nome='Giro_Observacoes_Persistidas_v1.json', itens=pasta.getFilesByName(nome);
  var arquivo=itens.hasNext()?itens.next():null;
  if(itens.hasNext())throw Error('Há mais de um arquivo de observações do Giro.');
  var dados=arquivo?pgGiroValidarHistoricoObs_(JSON.parse(arquivo.getBlob().getDataAsString('UTF-8'))):{master:{},sku:{}};
  return {pasta:pasta,nome:nome,arquivo:arquivo,dados:dados};
}
function pgGiroHistoricoDisponivel_() {
  var fontes=[], motivos=[];
  try{fontes.push(pgGiroArquivoPersistido_().dados);}catch(e){motivos.push(String(e.message||e));}
  try{fontes.push(pgBuscarHistoricoObsGiroPortal_());}catch(e){motivos.push(String(e.message||e));}
  try{var cache=pgGiroLerCacheObsSeguro_();if(cache.existe)fontes.push(cache.historico);}catch(e){motivos.push(String(e.message||e));}
  if(!fontes.length)throw Error(motivos.join(' | '));
  return pgGiroMesclarHistoricosObs_(fontes);
}
function pgGiroSalvarDiretoJSON_(tipo,chave,obs,contextoStr,eventoId) {
  var lock,bloqueado=false;
  try{
    chave=pgGiroNormalizarChave_(tipo,chave);
    obs=String(obs==null?'':obs).trim();
    if(!chave||!obs||chave.length>2000||obs.length>10000)throw Error('Chave ou observação inválida.');
    var id=pgGiroEventoId_(eventoId),ctx=pgGiroContexto_(contextoStr);
    var user=String(Session.getActiveUser().getEmail()||'').trim().toLowerCase();
    if(!/@arcoeducacao.com.br$/.test(user))throw Error('Entre com sua conta da Arco para registrar a observação.');
    lock=LockService.getScriptLock();lock.waitLock(20000);bloqueado=true;
    var doc=pgGiroArquivoPersistido_(),dados=doc.dados,existente=null;
    if(eventoId)['master','sku'].forEach(function(t){Object.keys(dados[t]).forEach(function(k){
      dados[t][k].forEach(function(e){if(e.id===id)existente=e;});
    });});
    if(existente){
      if(existente.tipo!==tipo||existente.chave!==chave||existente.obs!==obs||existente.user!==user||
        JSON.stringify(existente.contexto)!==ctx.texto)throw Error('Este identificador já foi usado para outra observação.');
      return Object.assign({},existente,{success:true,duplicate:true});
    }
    var agora=new Date(),grupo=dados[tipo==='SKU'?'sku':'master'];
    var novo={id:id,tipo:tipo,chave:chave,obs:obs,user:user,contexto:ctx.objeto,
      data:Utilities.formatDate(agora,'America/Sao_Paulo','dd/MM/yyyy HH:mm:ss'),sequencia:agora.getTime()};
    if(!Object.prototype.hasOwnProperty.call(grupo,chave))Object.defineProperty(grupo,chave,{value:[],enumerable:true,writable:true,configurable:true});
    grupo[chave].unshift(novo);
    var raw=JSON.stringify(dados);
    if(doc.arquivo)doc.arquivo.setContent(raw);else doc.pasta.createFile(doc.nome,raw,MimeType.PLAIN_TEXT);
    pgGiroInvalidarRevisao_();
    return Object.assign({},novo,{success:true,duplicate:false});
  }catch(e){return {success:false,error:String(e.message||e)};}
  finally{if(bloqueado)lock.releaseLock();}
}
