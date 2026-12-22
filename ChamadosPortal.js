const PG_CH_CALCULATION_VERSION = 21;
const PG_CH_TRATATIVAS = ['Em análise','Em tratativa','Aguardando retorno','Resolvido'];
const PG_CH_ABA_EDICAO = 'Chamados_Tratativas';

function pgChFonte_(key) {
  const def=PG_CH_FONTES[key], props=PropertiesService.getScriptProperties(), prop='PG_CH_FONTE_'+key;
  let id=props.getProperty(prop);
  if (!id) {
    const arquivos=DriveApp.getFilesByName(def.file), candidatos=[], encontrados=[];
    while(arquivos.hasNext()) {
      const file=arquivos.next();
      if(file.isTrashed() || file.getMimeType()!==MimeType.GOOGLE_SHEETS) continue;
      candidatos.push(file.getId());
    }
    // O serviço DriveApp pode omitir arquivos de drives compartilhados.
    if(!candidatos.length){
      const q="trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and name = '"+def.file.replace(/'/g,"\\'")+"'";
      let token='';
      do{
        const url='https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,files(id)&q='+encodeURIComponent(q)+(token?'&pageToken='+encodeURIComponent(token):'');
        const res=JSON.parse(UrlFetchApp.fetch(url,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}}).getContentText());
        (res.files||[]).forEach(f=>candidatos.push(f.id));token=res.nextPageToken||'';
      }while(token);
    }
    candidatos.forEach(candidate=>{
      const meta=Sheets.Spreadsheets.get(candidate,{fields:'sheets(properties(sheetId,title))'});
      if(meta.sheets.some(s=>s.properties.sheetId===def.gid && s.properties.title===def.sheet)) encontrados.push(candidate);
    });
    if(encontrados.length!==1) throw new Error('Não foi possível identificar a fonte '+def.file+' / '+def.sheet+'.');
    id=encontrados[0];props.setProperty(prop,id);
  }
  return id;
}
function pgChLetra_(n) {
  let s='';
  for(;n>0;n=Math.floor((n-1)/26)) s=String.fromCharCode(65+(n-1)%26)+s;
  return s;
}
function pgChLerTransportes_(incluirConfirmacao) {
  const id='1fue7_H6-vWdDuV4oI0Lu1dL9atOumjSM_8mkipNC11E', gid=1102000840;
  const columns=[['C','MAPA'],['G','DATA DA COLETA'],['Z','ENTREGUE']];
  if(incluirConfirmacao===true)columns.push(['AK','COLETADA']);
  const ranges=columns.map(([c])=>"'Base Fechada'!"+c+'1:'+c);
  const result=Sheets.Spreadsheets.Values.batchGet(id,{ranges,majorDimension:'COLUMNS',valueRenderOption:'FORMATTED_VALUE'});
  const [maps,picks,deliveries,confirmacoes]=columns.map(([,header],i)=>{
    const values=result.valueRanges[i].values?.[0]||[];
    if(pgChTexto_(values[0])!==header)throw new Error('Coluna de Transportes inválida: '+header);
    return values;
  });
  const rows=[];
  for(let i=1;i<maps.length;i++){
    if(pgChTexto_(maps[i]))rows.push({map:maps[i],pick:picks[i],delivery:deliveries[i],row:i+1,
      ...(confirmacoes ? {confirmacaoColeta:confirmacoes[i]} : {})});
  }
  return {rows,url:'https://docs.google.com/spreadsheets/d/'+id+'/edit#gid='+gid};
}
// Captura SPG e Painel em linhas inteiras, sem reconstruir registros por colunas.
function pgChLerCadastroPorLinha_(id,tab,def,key){
 const file=DriveApp.getFileById(id);
 let reason='';
 for(let attempt=0;attempt<3;attempt++){
  const before=file.getLastUpdated().getTime();
  // Linha inicial até o fim da aba. A resposta contém os limites reais com dados.
  const result=Sheets.Spreadsheets.Values.get(id,tab+'A'+def.header+':'+(key==='spg'?'BS':'DD'),
    {majorDimension:'ROWS',valueRenderOption:'FORMATTED_VALUE'});
  const data=result.values||[],head=data[0]||[],after=file.getLastUpdated().getTime();
  if(before!==after){reason='versão da fonte mudou durante a leitura';continue;}
  const cols=Object.entries(def.fields).map(([field,label])=>{
   const i=head.indexOf(label);
   if(i<0)throw Error('Coluna ausente em '+def.sheet+' — '+label);
   return [field,i];
  });
  if(key==='spg'&&head[1]!==def.fields.cat)throw Error('A coluna B dos chamados mudou.');
  const rows=[];
  for(let i=1;i<data.length;i++){
   const raw=data[i]||[];
   const row=Object.fromEntries(cols.map(([key,col])=>[key,pgChTexto_(raw[col])]));
   if(!/^\d+$/.test(pgChNumero_(row.n)))continue;
   rows.push({...row,row:def.header+i});
  }
  if(!rows.length){reason='nenhum chamado lido';continue;}
  if(key==='spg'&&rows.some(r=>!r.cat||!r.id)){reason='chamado sem identificador ou categoria';continue;}
  return rows;
 }
 throw pgChCargaParcial_(def.sheet+': '+reason+'.');
}
function pgChLerFonte_(key) {
  const def=PG_CH_FONTES[key], id=pgChFonte_(key), tab="'"+def.sheet.replace(/'/g,"''")+"'!";
  if(key==='spg'||key==='panel')return {rows:pgChLerCadastroPorLinha_(id,tab,def,key),
    url:'https://docs.google.com/spreadsheets/d/'+id+'/edit#gid='+def.gid};
  const out=Sheets.Spreadsheets.Values.get(id,tab+def.header+':'+def.header), headers=(out.values||[])[0]||[];
  const cols=Object.entries(def.fields).map(([field,h])=>{
    const i=headers.indexOf(h);
    if(i<0) throw new Error('Coluna ausente em '+def.sheet+' — '+h);
    return {field,i,h};
  }).sort((a,b)=>a.i-b.i);
  if(key==='spg' && headers[1]!==def.fields.cat) throw new Error('A coluna B dos chamados mudou. Confira a categoria no SPG.');
  const groups=[];
  cols.forEach(c=>{
    const last=groups[groups.length-1];
    if(last && c.i===last[last.length-1].i+1) last.push(c); else groups.push([c]);
  });
  const ranges=groups.map(g=>tab+pgChLetra_(g[0].i+1)+def.header+':'+pgChLetra_(g[g.length-1].i+1));
  const resp=Sheets.Spreadsheets.Values.batchGet(id,{ranges,majorDimension:'COLUMNS',valueRenderOption:'FORMATTED_VALUE'});
  const rows=[];
  groups.forEach((g,k)=>{
    const values=resp.valueRanges[k].values||[];
    g.forEach((c,j)=>{
      const col=values[j]||[];
      if(col[0]!==c.h) throw new Error('A fonte '+def.sheet+' mudou durante a leitura. Atualize a tela.');
      for(let n=1;n<col.length;n++){
        if(!rows[n-1]) rows[n-1]={row:def.header+n};
        rows[n-1][c.field]=pgChTexto_(col[n]);
      }
    });
  });
  return {rows,url:'https://docs.google.com/spreadsheets/d/'+id+'/edit#gid='+def.gid};
}
// A propriedade contém apenas ponteiros para gerações completas no Drive.
const PG_CH_JSON_PTR='PG_CH_JSON_GENERATIONS_V2';
const PG_CH_JSON_LEASE='PG_CH_JSON_LEASE_V2';
function pgChJsonRefs_(){
  return JSON.parse(PropertiesService.getScriptProperties().getProperty(PG_CH_JSON_PTR)||'[]');
}
function pgChJsonRead_(id){
  return JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8'));
}
function pgChCarteiraV1Ativa_(s){
 return new Set((s?.rows||[]).filter(t=>pgChNormal_(t.cat)==='REENTRADA'&&pgChNormal_(t.shipment)==='V1'&&
   !/CANCEL/.test(pgChNormal_(t.status))&&!t.canceled).map(t=>pgChNumero_(t.n)).filter(Boolean));
}
function pgChBaixaSemEvidencia_(previous,current){
 if(!previous||!current)return [];
 const retained=pgChCarteiraV1Ativa_(current),accounted=new Set((current.rows||[]).filter(t=>
   /CANCEL/.test(pgChNormal_(t.status))||t.canceled||
   (pgChNormal_(t.cat)&&pgChNormal_(t.cat)!=='SEM CATEGORIA'&&pgChNormal_(t.shipment)&&
    (pgChNormal_(t.cat)!=='REENTRADA'||pgChNormal_(t.shipment)!=='V1'))
 ).map(t=>pgChNumero_(t.n)));
 return [...pgChCarteiraV1Ativa_(previous)].filter(n=>!retained.has(n)&&!accounted.has(n));
}
function pgChQuedaFonte_(previous,current){
 return !!(previous?.counts?.spg&&current?.counts?.spg<previous.counts.spg*0.97);
}
function pgChEscolherSnapshot_(latest,candidates){
 let chosen=latest,winner=0;
 for(const other of candidates||[]){
  if(other.calculationVersion!==latest.calculationVersion)continue;
  const missing=pgChBaixaSemEvidencia_(other,latest).length;
  if(!missing||(!pgChQuedaFonte_(other,latest)&&missing<3))continue;
  if(missing>winner){winner=missing;chosen=other;}
 }
 return chosen;
}
function pgChCargaParcial_(detail){
 const e=new Error('Leitura parcial da carteira. Última carga íntegra preservada. '+detail);
 e.pgSpgRetry=true;return e;
}
function pgChSnapshot_(){
  const start=Date.now(), refs=pgChJsonRefs_();
  if(!refs.length)throw new Error('A Central ainda não tem JSON publicado. Execute a primeira carga no Apps Script.');
  let s=null, first=-1;
  for(let i=0;i<Math.min(refs.length,4);i++){
    try{
      const candidate=pgChJsonRead_(refs[i].summary);
      if(candidate.gen===refs[i].gen&&Array.isArray(candidate.rows)){s=candidate;first=i;break;}
    }catch(e){console.warn('[CH JSON] geração não acessível: '+String(e.message||e));}
  }
  if(!s)throw new Error('Nenhuma carga da Central disponível.');
  const recent=[];
  for(const ref of refs.slice(first+1,first+2)){
    if(Date.parse(s.now)-Date.parse(ref.now)>4*60*60*1000)continue;
    try{const alt=pgChJsonRead_(ref.summary);if(alt.gen===ref.gen&&Array.isArray(alt.rows))recent.push(alt);}
    catch(e){console.warn('[CH JSON] Carga anterior indisponível: '+String(e.message||e));}
  }
  const chosen=pgChEscolherSnapshot_(s,recent);
  console.log('[CH JSON] leitura resumo ms='+ (Date.now()-start));
  if(chosen!==s)console.warn('[CH JSON] Carga incompleta; exibindo a última carga íntegra.');
  return chosen;
}
// O Apps Script tem limite de seis minutos por execução. Reserva de sete
// minutos dá margem ao encerramento abrupto sem repetir a espera de 15 min.
const PG_CH_LEASE_MS=7*60*1000, PG_CH_OLD_LEASE_MS=15*60*1000;
const PG_CH_BUDGET_MS=5*60*1000+20*1000;
function pgChJsonLease_(props){
  const raw=props.getProperty(PG_CH_JSON_LEASE);if(!raw)return null;
  const lease=JSON.parse(raw);
  if(!lease||typeof lease.token!=='string'||!Number.isFinite(lease.until))throw new Error('Reserva dos chamados inválida.');
  const started=Number.isFinite(lease.started)?lease.started:lease.until-PG_CH_OLD_LEASE_MS;
  return {...lease,started,until:Math.min(lease.until,started+PG_CH_LEASE_MS)};
}
function pgChJsonReserve_(){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return {pending:true,reason:'BLOQUEIO_TEMPORARIO',retryAfterSeconds:5};
  try{
    const props=PropertiesService.getScriptProperties(),now=Date.now(),old=pgChJsonLease_(props);
    if(old&&old.until>now)return {pending:true,reason:'GERACAO_EM_ANDAMENTO',retryAfterSeconds:Math.ceil((old.until-now)/1000)};
    const token=Utilities.getUuid();
    props.setProperty(PG_CH_JSON_LEASE,JSON.stringify({token,started:now,until:now+PG_CH_LEASE_MS}));
    return token;
  }finally{lock.releaseLock();}
}
function pgChJsonRelease_(token){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(5000)){console.warn('[CH JSON] reserva expira automaticamente; bloqueio ocupado na limpeza.');return;}
  try{
    const props=PropertiesService.getScriptProperties(),lease=pgChJsonLease_(props);
    if(lease&&lease.token===token)props.deleteProperty(PG_CH_JSON_LEASE);
  }catch(e){console.warn('[CH JSON] não foi possível limpar a reserva; '+String(e.message||e));}
  finally{lock.releaseLock();}
}
// Não derruba uma geração potencialmente viva, nem altera o JSON publicado.
function liberarTravaChamadosPortal(){
  pgChJsonAdmin_();
  const lock=LockService.getScriptLock();lock.waitLock(5000);
  try{
    const props=PropertiesService.getScriptProperties(),lease=pgChJsonLease_(props);
    if(!lease){const r={liberada:false,mensagem:'Nenhuma reserva de chamados ativa.'};console.log(JSON.stringify(r));return r;}
    if(lease.until>Date.now()){const r={liberada:false,mensagem:'A reserva ainda pode estar ativa. Nenhum dado foi alterado.',retryAfterSeconds:Math.ceil((lease.until-Date.now())/1000)};console.log(JSON.stringify(r));return r;}
    props.deleteProperty(PG_CH_JSON_LEASE);
    const r={liberada:true,mensagem:'Reserva expirada removida; dados publicados preservados.'};console.log(JSON.stringify(r));return r;
  }finally{lock.releaseLock();}
}
function pgChJsonTempo_(start,etapa){
  if(Date.now()-start>=PG_CH_BUDGET_MS){
    const e=new Error('Tempo de segurança atingido em '+etapa+'. Último JSON preservado.');e.pgChBudget=true;throw e;
  }
}
// Lotes maiores reduzem escritas no Drive sem fazer a ficha baixar
// um arquivo ilimitado. A chave e o índice continuam iguais.
function* pgChJsonLotes_(entries){
  let lote=[],bytes=0;
  for(const row of entries){
    const peso=(row[0].length+JSON.stringify(row[1]).length+4)*3;
    if(lote.length&&(lote.length>=24||bytes+peso>2*1024*1024)){yield lote;lote=[];bytes=0;}
    lote.push(row);bytes+=peso;
  }
  if(lote.length)yield lote;
}
// Referência da primeira carga: 16.923 registros com INFO_MAPA_CODE
// conferidos na fonte em 18/11/2026, não o tamanho da grade.
const PG_CH_MAPA_BOOTSTRAP_ROWS=16923;
function pgChMapaValido_(first,second,previous){
  const keyRows=rows=>rows.filter(r=>r&&pgChTexto_(r.map));
  const a=keyRows(first),b=keyRows(second);
  const ref=Number(previous)||PG_CH_MAPA_BOOTSTRAP_ROWS;
  const min=Math.ceil(ref*0.95);
  if(a.length<min||b.length<min)
    throw new Error('Mapa em reposição ou redução de volume: '+a.length+' / '+b.length+' registros válidos; mínimo de segurança '+min+' (referência '+ref+'). Nenhum JSON foi substituído.');
  // Detecta repovoamento, troca das linhas e das informações efetivamente
  // utilizadas pela Central, inclusive quando as contagens são iguais.
  if(JSON.stringify(a)!==JSON.stringify(b))
    throw new Error('Mapa mudou durante a leitura ('+a.length+' / '+b.length+' registros). Nenhum JSON foi substituído; execute novamente.');
  return b;
}
const PG_CH_MAP_STORE='PG_CH_MAP_SOURCE_V1';
function pgChMapaFonte_(previous){
 const props=PropertiesService.getScriptProperties(),saved=JSON.parse(props.getProperty(PG_CH_MAP_STORE)||'null');let lastError;
 for(let attempt=0;attempt<3;attempt++){
  try{const first=pgChLerFonte_('map');Utilities.sleep(3000);const last=pgChLerFonte_('map'),rows=pgChMapaValido_(first.rows,last.rows,saved?.count||previous);
   const data={rows,url:last.url,at:new Date().toISOString()},file=pgChJsonWrite_(DriveApp.getFolderById(PASTA_CACHE_ID),'PG_CH_MAP_'+Utilities.getUuid()+'.json',data);
   props.setProperty(PG_CH_MAP_STORE,JSON.stringify({id:file.id,count:rows.length,at:data.at}));
   if(saved?.id)try{DriveApp.getFileById(saved.id).setTrashed(true);}catch(e){console.warn('[CH MAP] limpeza '+e);}
   return {...data,stale:false};
  }catch(e){lastError=e;console.warn('[CH MAP] tentativa '+(attempt+1)+': '+String(e.message||e));if(attempt<2)Utilities.sleep(5000);}
 }
 if(saved?.id)return {...pgChJsonRead_(saved.id),stale:true};
 const err=new Error('Mapa temporariamente indisponível. Atualização automática pendente. '+String(lastError?.message||lastError));err.pgMapRetry=true;throw err;
}
function pgChAgendarRetryMapa_(){
 const handler='repetirCacheChamadosPortal';if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()===handler))ScriptApp.newTrigger(handler).timeBased().after(2*60*1000).create();
}
function pgChAgendarRetryEmail_(){
 const handler='repetirCacheChamadosPortal';if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()===handler))ScriptApp.newTrigger(handler).timeBased().after(5*60*1000).create();
}
function repetirCacheChamadosPortal(e){
 const handler='repetirCacheChamadosPortal',trigger=e?.triggerUid;
 ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()===handler&&(!trigger||t.getUniqueId()===trigger)).forEach(t=>ScriptApp.deleteTrigger(t));
 return pgChAtualizarCache_(true);
}
function pgChJsonBuild_(before,check=()=>{}){
 const datasets={},links={},counts={};
 const read=k=>{check('leitura '+k);const src=pgChLerFonte_(k);datasets[k]=src.rows;links[k]=src.url;counts[k]=src.rows.length;};
 // SPG primeiro. Não relê mapas/PCP/financeiro durante a recuperação
 // de uma fila de e-mails ainda incompleta.
 read('spg');
 if(!counts.spg||pgChQuedaFonte_(before,{counts}))read('spg');
 if(!counts.spg||pgChQuedaFonte_(before,{counts}))throw pgChCargaParcial_('SPG: '+counts.spg+' linhas; referência: '+(before?.counts?.spg||0)+'.');
 let mail;
 try{mail=pgChLerAcordos_(datasets.spg);}
 catch(e){console.warn('[CH email] '+String(e.message||e));const err=new Error('Cronogramas indisponíveis; JSON anterior preservado.');err.pgMailRetry=true;throw err;}
 if(!mail?.stats||mail.stats.error||mail.stats.partial||mail.stats.ocrErrors||mail.stats.decodeErrors||mail.stats.historyComplete!==true){
   const err=new Error('Cronogramas incompletos; JSON anterior preservado.');err.pgMailRetry=true;throw err;
 }
 datasets.agreements=mail.agreements;counts.emailAcordos=mail.stats.matched;
 Object.keys(PG_CH_FONTES).filter(k=>k!=='map'&&k!=='spg').forEach(read);
 check('mapas');
 const map=pgChMapaFonte_(before&&before.counts.map);
 if(map.stale){const err=new Error('Mapa sem leitura íntegra atual; JSON anterior preservado.');err.pgMapRetry=true;throw err;}
 datasets.map=map.rows;links.map=map.url;counts.map=map.rows.length;datasets.sla=getMatrizSLAPortal();
 const tp=pgChLerTransportes_();datasets.tp=tp.rows;links.tp=tp.url;counts.tp=tp.rows.length;
 check('consolidação');
 const model=pgChModelo_(datasets),gen=Utilities.getUuid(),now=new Date().toISOString(),result={gen,now,links,counts,mapPartial:false,mapStale:false,mapAt:map.at,calculationVersion:PG_CH_CALCULATION_VERSION,rows:model.summaries,phases:PG_CH_ETAPAS,emailAgreements:mail.stats};
 if(!model.summaries.length)throw new Error('Nenhum chamado encontrado; geração não publicada.');
 const ausentes=pgChBaixaSemEvidencia_(before,result);
 if(ausentes.length>=3)throw pgChCargaParcial_('Chamados V1 ausentes sem baixa confirmada: '+ausentes.join(', '));
 let custosV127=null;
 check('custos de reentradas');
 try{custosV127=pgR27Preparar_(datasets,model.tickets);}
 catch(e){console.warn('[REENTRADA V1-27] consolidado anterior preservado: '+String(e.message||e));}
 return {result,tickets:model.tickets,custosV127};
}
function pgChJsonWrite_(folder,name,obj){
  const raw=JSON.stringify(obj);
  const blob=Utilities.newBlob(raw,'application/json',name);
  return {id:folder.createFile(blob).getId(),bytes:blob.getBytes().length};
}
// Esta função não é chamada por getChamadosPortal nem pela abertura do portal.
function atualizarCacheChamadosPortal(){return pgChAtualizarCache_(false);}
function pgChAtualizarCache_(retry){
  pgChJsonAdmin_();
  const start=Date.now(), token=pgChJsonReserve_(),check=etapa=>pgChJsonTempo_(start,etapa);
  if(typeof token!=='string'){
    console.log('[CH JSON] execução não iniciou: '+JSON.stringify(token));
    return token;
  }
  let folder=null,published=false;
  try{
    const refs=pgChJsonRefs_(),before=refs.length?pgChSnapshot_():null;
    let built;try{built=pgChJsonBuild_(before,check);}catch(e){if(e.pgMapRetry||e.pgMailRetry||e.pgSpgRetry){if(e.pgMailRetry)pgChAgendarRetryEmail_();else if(!e.pgSpgRetry||!retry)pgChAgendarRetryMapa_();console.warn(e.message);return {pending:true,reason:e.pgSpgRetry?'CARTEIRA_INCOMPLETA':e.pgMailRetry?'EMAIL_INCOMPLETO':'MAPA_EM_ATUALIZACAO'};}throw e;}
    const {result,tickets,custosV127}=built;
    // Última barreira antes de criar arquivos e trocar o ponteiro publicado.
    if(result.mapStale||result.mapPartial||result.emailAgreements?.partial||result.emailAgreements?.error||result.emailAgreements?.ocrErrors||result.emailAgreements?.decodeErrors){
      if(result.mapStale||result.mapPartial)pgChAgendarRetryMapa_();else pgChAgendarRetryEmail_();
      return {pending:true,reason:'FONTES_INCOMPLETAS'};
    }
    // Os custos já reconciliados não dependem da publicação volumosa dos detalhes.
    check('gravação de custos');
    if(custosV127)try{pgR27Salvar_(result,custosV127,token);}
    catch(e){console.warn('[REENTRADA V1-27] cache financeiro anterior preservado: '+String(e.message||e));}
    if(custosV127)try{pgR27UiPublish_(custosV127.values,result.gen,result.now);}
    catch(e){console.warn('[REENTRADA V1-27] JSON financeiro anterior preservado: '+String(e.message||e));}
    folder=DriveApp.getFolderById(PASTA_CACHE_ID).createFolder('PG_CH_JSON_'+result.gen);
    const index={};let lotes=0;
    for(const batch of pgChJsonLotes_(tickets.entries())){
      check('gravação dos detalhes');
      const file=pgChJsonWrite_(folder,'detalhe_'+lotes+'.json',Object.fromEntries(batch));
      lotes++;batch.forEach(([id])=>index[id]=file.id);
    }
    check('gravação do índice');
    const details=pgChJsonWrite_(folder,'indice_detalhes.json',index);
    check('gravação do resumo');
    const summary=pgChJsonWrite_(folder,'resumo.json',result);
    check('publicação do ponteiro');
    // Confirma o ponteiro somente depois que todos os arquivos existem.
    const lock=LockService.getScriptLock();lock.waitLock(5000);
    let removed=[];
    try{
      const props=PropertiesService.getScriptProperties();
      const lease=pgChJsonLease_(props);
      if(!lease || lease.token!==token || lease.until<=Date.now())throw new Error('Reserva expirada; publicação interrompida.');
      const all=[{gen:result.gen,summary:summary.id,details:details.id,folder:folder.getId(),now:result.now},...pgChJsonRefs_()];
      // Mantém a geração atual, a anterior, e as recentes para fichas ainda abertas.
      const lastFinance=all.find(r=>r.r27);
      const keep=all.filter((r,i)=>i<2 || r===lastFinance || Date.now()-Date.parse(r.now)<24*60*60*1000);
      removed=all.filter(r=>!keep.includes(r));
      props.setProperty(PG_CH_JSON_PTR,JSON.stringify(keep));published=true;
    }finally{lock.releaseLock();}
    removed.forEach(r=>{try{DriveApp.getFolderById(r.folder).setTrashed(true);}catch(e){console.warn('[CH JSON] limpeza: '+e);}});
    removed.filter(r=>r.r27).forEach(r=>{try{DriveApp.getFileById(r.r27).setTrashed(true);}catch(e){console.warn('[REENTRADA V1-27] limpeza: '+e);}});
    const info={gen:result.gen,now:result.now,chamados:result.rows.length,bytes:summary.bytes,lotes,ms:Date.now()-start};
    console.log('[CH JSON] publicado '+JSON.stringify(info));return info;
  }catch(e){
    if(!e.pgChBudget)throw e;
    console.warn('[CH JSON] '+e.message);
    if(!retry)try{pgChAgendarRetryMapa_();}catch(err){console.warn('[CH JSON] nova tentativa não agendada: '+String(err.message||err));}
    return {pending:true,reason:'ORCAMENTO_DE_TEMPO',preserved:true};
  }finally{
    // Se a confirmação do ponteiro foi incerta, prefira manter a pasta a
    // correr o risco de descartar uma geração que já ficou visível.
    if(folder&&!published)try{if(!pgChJsonRefs_().some(r=>r.folder===folder.getId()))folder.setTrashed(true);}
    catch(e){console.warn('[CH JSON] descarte adiado: '+e);}
    pgChJsonRelease_(token);
  }
}
function pgChJsonAdmin_(){
  const active=String(Session.getActiveUser().getEmail()||'').toLowerCase();
  const effective=String(Session.getEffectiveUser().getEmail()||'').toLowerCase();
  if((active||effective)!=='leonardo.pereira@arcoeducacao.com.br')throw new Error('A geração do JSON é administrada pelo responsável do portal.');
}
function instalarAtualizacaoCacheChamadosPortal(){
  pgChJsonAdmin_();
  const handler='atualizarCacheChamadosPortal';
  const existing=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()===handler);
  if(existing.length===1)return {ok:true,existing:true};
  existing.forEach(t=>ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger(handler).timeBased().everyHours(1).create();
  return {ok:true,period:'1 hora'};
}
function conferirCacheChamadosPortal(){
  pgChJsonAdmin_();
  const s=pgChSnapshot_();
  const info={gen:s.gen,now:s.now,chamados:s.rows.length,counts:s.counts};
  console.log(JSON.stringify(info));return info;
}
function pgChEventos_(id) {
  const sheet=pgArquivoObservacoesGiro_().getSheetByName(PG_CH_ABA_EDICAO);
  if(!sheet || sheet.getLastRow()<2)return [];
  return sheet.getRange(2,1,sheet.getLastRow()-1,7).getDisplayValues()
    .filter(r=>!id || r[0]===id).map(r=>({ticket:r[0],event:r[1],at:r[2],user:r[3],state:r[4],note:r[5],base:r[6]}));
}
// Um total concluído no SPG pertence ao chamado inteiro, não a cada destino.
function pgChCustosTotaisConfirmados_(rows){
  const out=new Map(), grouped=new Map(), owners=new Map();
  try{
    if(!rows)rows=pgChLerFonte_('spg').rows;
    for(const r of rows){
      const n=pgR27OperationalId_(r.n),id=String(r.id||'').trim().toLowerCase();
      if(!n||pgChData_(r.canceled)||/CANCEL/.test(pgR27Norm_(r.status)))continue;
      const refs=[...new Set(String(r.oc||'').match(/\b\d{4,}\b/g)||[])].sort();
      for(const ref of refs){
        if(!owners.has(ref))owners.set(ref,new Set());
        owners.get(ref).add(n+'|'+id+'|'+pgR27Norm_(r.edition)+'|'+pgR27Norm_(r.cat));
      }
      if(!grouped.has(n))grouped.set(n,[]);
      grouped.get(n).push({id,refs,cents:pgChOCCentavos_(r.ocValue),status:pgR27Norm_(r.ocStatus),
        edition:pgR27Norm_(r.edition),cat:pgR27Norm_(r.cat),shipment:pgR27Norm_(r.shipment)});
    }
    for(const [n,entries] of grouped){
      const first=entries[0],{id,refs,edition,cat,shipment}=first,signature=refs.join('|');
      if(!id||!cat||!edition||!refs.length||refs.some(ref=>owners.get(ref).size!==1))continue;
      if(entries.some(r=>r.id!==id||r.edition!==edition||r.cat!==cat||r.shipment!==shipment||
        !/^CONCLUID[OA]$/.test(r.status)||r.refs.join('|')!==signature))continue;
      const amounts=new Set(entries.map(r=>r.cents).filter(v=>v>0));
      if(amounts.size===1)out.set(id,{n,refs,cents:[...amounts][0],cat,shipment});
    }
  }catch(e){console.warn('[CH CUSTO] confirmação SPG indisponível: '+String(e.message||e));}
  return out;
}
function pgChAplicarCustoTotalConfirmado_(t,values){
  const v=values.get(String(t.id||'').toLowerCase());
  if(!v||v.n!==pgR27OperationalId_(t.n)||t.legacy||pgR27Norm_(t.cat)!==v.cat||
    pgR27Norm_(t.shipment)!==v.shipment||/CANCEL/.test(pgR27Norm_(t.status))||!Array.isArray(t.ocValues))return;
  if(t.ocValues.some(o=>!o.estimated&&o.centavos>0)&&!t.ocValues.some(o=>o.estimated))return;
  t.ocValues=[{key:'SPG-TOTAL|'+t.id,oc:'',ocRefs:v.refs,centavos:v.cents,
    priority:3,source:'OC concluída do SPG · total do chamado',estimated:false,wholeTicket:true}];
}
function pgChSpgParaLeitura_(){
  try{return pgChLerFonte_('spg').rows||[];}
  catch(e){console.warn('[CH SPG] atualização da leitura indisponível: '+String(e.message||e));return [];}
}
function getChamadosPortal(atualizar) {
  const start=Date.now(),s=pgChSnapshot_(), latest={};
  try{pgChEventos_().forEach(e=>{latest[e.ticket]=e.state;});}
  catch(e){console.warn('[CH JSON] tratativas indisponíveis para leitura: '+String(e.message||e));}
  console.log('[CH JSON] resumo + tratativas ms='+(Date.now()-start));
  try{pgChAplicarColetasResumo_(s,pgChColetasManuais_());}
  catch(e){console.warn('[CH JSON] coletas manuais indisponíveis para leitura: '+String(e.message||e));}
  // Corrige também JSONs já publicados, sem exigir nova geração.
  const spg=pgChSpgParaLeitura_(),confirmed=pgChCustosTotaisConfirmados_(spg),identidades=pgChIdentidadeSPG_(spg);
  let graficas=new Map();
  if((s.rows||[]).some(t=>(t.groups||[]).some(g=>!g.printer)&&!t.graficasPainel)){
    try{graficas=pgChIndiceGraficasPainel_(pgChLerFonte_('panel').rows);}
    catch(e){console.warn('[CH GRAFICAS] Painel indisponível: '+String(e.message||e));}
  }
  for(const t of s.rows||[]){
    pgChCompletarGraficasPainel_(t,graficas);
    pgChCompletarIdentidadePainel_(t,identidades);
    pgChAplicarCustoTotalConfirmado_(t,confirmed);
    if(typeof pgChSlaRecuperarSnapshot_==='function')pgChSlaRecuperarSnapshot_(t);
    const groups=t.groups||[];
    for(const g of groups)if(g.target&&g.qty>0&&g.coverage?.[10]>=g.qty)g.target=pgChProximaEtapa_(g.target,g.qty,g.coverage);
    if(groups.length&&groups.some(g=>g.target))t.target=pgChPrazoResumo_(groups);
    else if(t.target&&t.totals?.coverage?.[10]>=t.totals.qty)t.target=pgChProximaEtapa_(t.target,t.totals.qty,t.totals.coverage);
  }
  return Object.assign({},s,{requiredCalculationVersion:PG_CH_CALCULATION_VERSION,manual:latest,states:PG_CH_TRATATIVAS});
}
function pgChValidaId_(id) {
  if(typeof id!=='string' || !/^(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|(?:SPG|PAINEL)-\d+)$/.test(id)) throw new Error('Chamado inválido.');
}
// OBS de chamados usa o gravador auditado do Giro, com namespace e aba próprios.
function pgChObsChave_(id,cd){
  return pgGiroNormalizarChave_('CHAMADO',String(id)+'|'+String(cd||''));
}
function salvarObsChamadoPortal(chave,obs,evento){
  try{
    if(!Session.getActiveUser().getEmail())throw new Error('Entre com sua conta para registrar a observação.');
    if(typeof chave!=='string'||chave.length>240||chave.split('|').length!==2||!evento)throw new Error('Observação inválida.');
    const [id,cd]=chave.split('|'), ticketId=/^(SPG|PAINEL)-/i.test(id)?id.toUpperCase():id.toLowerCase();
    pgChValidaId_(ticketId);pgGiroEventoId_(evento);
    const ticket=pgChSnapshot_().rows.find(t=>t.id===ticketId);
    if(!ticket)throw new Error('Chamado não localizado.');
    const destinos=ticket.groups?.length?ticket.groups.map(g=>g.cd||''):[''];
    const destino=destinos.find(d=>pgChObsChave_(ticketId,d)===pgChObsChave_(ticketId,cd));
    if(destino===undefined)throw new Error('Destino não vinculado a este chamado.');
    return pgSalvarObsGiroPortal_('CHAMADO',pgChObsChave_(ticketId,destino),obs,{chamado:ticket.n,cd:destino},evento,PG_CH_OBS_ESCOPO);
  }catch(e){return {success:false,error:String(e.message||e)};}
}
function buscarObsChamadosPortal(revisao){
  if(!Session.getActiveUser().getEmail())return {success:false,error:'Entre com sua conta para acessar as observações.'};
  const id=pgGiroRevisao_(PG_CH_OBS_REVISAO), agora=Date.now();
  const parcial=revisao&&Number.isFinite(revisao.conferidoEm)&&agora-revisao.conferidoEm<60000;
  if(parcial&&id===revisao.id)return {success:true,alterado:false,revisao};
  const sheet=pgArquivoObservacoesGiro_().getSheetByName(PG_CH_OBS_ABA);
  const ultima=sheet?sheet.getLastRow():0;
  const desde=parcial&&Number.isInteger(revisao.ultima)&&revisao.ultima>=0&&revisao.ultima<=ultima?revisao.ultima:0;
  const leitura=pgGiroLerAba_(sheet,'CHAMADO',desde);
  return {success:true,alterado:true,historico:leitura.historico,revisao:{id,ultima:leitura.ultima,conferidoEm:desde?revisao.conferidoEm:agora}};
}
function getDetalheChamadoPortal(id,gen) {
  pgChValidaId_(id);
  if(typeof gen!=='string' || !/^[a-f0-9-]{36}$/.test(gen))throw new Error('Atualize a lista de chamados.');
  const start=Date.now(),ref=pgChJsonRefs_().find(r=>r.gen===gen);
  if(!ref)throw new Error('A geração da lista expirou. Atualize a lista.');
  const index=pgChJsonRead_(ref.details),file=index[id];
  if(!file)throw new Error('Chamado não localizado nesta geração.');
  const t=pgChJsonRead_(file)[id];
  if(!t || t.id!==id)throw new Error('Detalhe inválido. Atualize a lista.');
  try{pgChAplicarColetasDetalhe_(t,pgChColetasManuais_());}
  catch(e){console.warn('[CH JSON] coletas manuais do detalhe indisponíveis: '+String(e.message||e));}
  if(typeof pgChSlaArquivo_==='function')for(const it of t.items||[]){
    const d=pgChSlaArquivo_(it.stages,pgChData_(t.evidenceStart||t.created));
    if(d){it.stages[0].slaPartial=d;it.stages[0].slaSource=PG_CH_SLA_ARQUIVO;}
  }
  for(const it of t.items||[])if(it.target&&it.qty>0&&it.coverage?.[10]>=it.qty)it.target=pgChProximaEtapa_(it.target,it.qty,it.coverage);
  if((t.items||[]).some(it=>it.target))t.target=pgChPrazoResumo_(t.items);
  const cached=Array.isArray(t.ocValues)&&(!t.ocValues.some(o=>!o.estimated&&o.centavos>0)||t.ocValues.some(o=>o.estimated));
  if(t.legacy&&(!t.brand||!t.shipment||!t.cat||t.cat==='SEM CATEGORIA'))pgChCompletarIdentidadePainel_(t,pgChIdentidadeSPG_(pgChSpgParaLeitura_()));
  if(cached&&!t.legacy)pgChAplicarCustoTotalConfirmado_(t,pgChCustosTotaisConfirmados_());
  if(!t.graficasPainel&&t.panel?.length)pgChCompletarGraficasPainel_(t,pgChIndiceGraficasPainel_(t.panel.map(r=>({...r,n:t.n}))));
  let history=[];
  try{history=pgChEventos_(id);}
  catch(e){console.warn('[CH JSON] histórico do detalhe indisponível: '+String(e.message||e));}
  console.log('[CH JSON] detalhe ms='+(Date.now()-start));
  return {ticket:t,history};
}
function salvarTratativaChamadoPortal(id,state,note,base,event) {
  pgChValidaId_(id);
  if(!PG_CH_TRATATIVAS.includes(state) || typeof note!=='string' || note.length>1500) throw new Error('Confira o status e a observação (até 1.500 caracteres).');
  event=pgGiroEventoId_(event);base=pgChTexto_(base);note=note.trim();
  const user=Session.getActiveUser().getEmail();
  if(!user)throw new Error('Entre com sua conta para registrar a alteração.');
  const s=pgChSnapshot_();
  if(!s.rows.some(t=>t.id===id))throw new Error('Chamado não localizado no SPG.');
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const history=pgChEventos_(id), duplicate=history.find(x=>x.event===event);
    if(duplicate){
      if(duplicate.user!==user || duplicate.state!==state || duplicate.note!==note || duplicate.base!==base) throw new Error('Evento incompatível com o registro anterior.');
      return {ok:true,history};
    }
    const last=history[history.length-1];
    if((last?last.event:'')!==base)return {ok:false,conflict:true,history};
    const ss=pgArquivoObservacoesGiro_();
    let sheet=ss.getSheetByName(PG_CH_ABA_EDICAO);
    if(!sheet){sheet=ss.insertSheet(PG_CH_ABA_EDICAO);sheet.getRange(1,1,1,7).setValues([['ID Chamado','Evento','Registrado em','Usuário','Status da tratativa','Observação','Revisão anterior']]);sheet.setFrozenRows(1);SpreadsheetApp.flush();}
    const at=new Date().toISOString();
    Sheets.Spreadsheets.Values.append({values:[[id,event,at,user,state,note,base]]},ss.getId(),"'"+PG_CH_ABA_EDICAO+"'!A:G",{valueInputOption:'RAW',insertDataOption:'INSERT_ROWS'});
    return {ok:true,history:history.concat([{ticket:id,event,at,user,state,note,base}])};
  }finally{lock.releaseLock();}
}

const PG_CH_ABA_COLETA='Chamados_Coletas_Manuais';
function pgChColetasManuais_(){
 const sheet=pgArquivoObservacoesGiro_().getSheetByName(PG_CH_ABA_COLETA),out=new Map();
 if(!sheet||sheet.getLastRow()<2)return out;
 sheet.getRange(2,1,sheet.getLastRow()-1,6).getDisplayValues().forEach(r=>{const date=pgChData_(r[2]);if(date)out.set(JSON.stringify([r[0],pgChCDNome_(r[1])]),{date,user:r[3],at:r[4]});});return out;
}
function salvarColetaManualChamadoPortal(id,cd,date){
 pgChValidaId_(id);cd=pgChCDNome_(cd);const d=pgChData_(date),today=Utilities.formatDate(new Date(),'America/Sao_Paulo','yyyy-MM-dd'),user=Session.getActiveUser().getEmail();
 if(!user||!cd||!d||d>today)throw new Error('Informe uma data válida, não futura, e entre com sua conta.');
 const s=pgChSnapshot_(),t=s.rows.find(r=>r.id===id);
 if(!t||/CANCEL/i.test(t.status)||!(t.evidenceStart||t.created)||d<(t.evidenceStart||t.created))throw new Error('Chamado cancelado, inexistente ou data anterior ao início válido do chamado.');
 const routes=(t.okrRoutes||[]).filter(r=>pgChCDNome_(r.cd)===cd&&r.qty>0);
 if(!routes.length)throw new Error('Destino não localizado neste chamado.');
 if(routes.some(r=>r.delivery&&d>r.delivery))throw new Error('A coleta não pode ser posterior à entrega.');
 if(routes.every(r=>r.pick))throw new Error('O destino já tem coleta integral registrada.');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const old=pgChColetasManuais_().get(JSON.stringify([id,cd]));if(old)throw new Error('Este destino já possui uma coleta manual registrada.');
  const ss=pgArquivoObservacoesGiro_();let sheet=ss.getSheetByName(PG_CH_ABA_COLETA);
  if(!sheet){sheet=ss.insertSheet(PG_CH_ABA_COLETA);sheet.getRange(1,1,1,6).setValues([['ID Chamado','CD','Data de coleta','Usuário','Registrado em','Evento']]);sheet.setFrozenRows(1);SpreadsheetApp.flush();}
  Sheets.Spreadsheets.Values.append({values:[[id,cd,d,user,new Date().toISOString(),Utilities.getUuid()]]},ss.getId(),"'"+PG_CH_ABA_COLETA+"'!A:F",{valueInputOption:'RAW',insertDataOption:'INSERT_ROWS'});
  return {ok:true};
 }finally{lock.releaseLock();}
}
function pgChComplementoManual_(collection,qty,manual){
 if(!manual||!collection||!(qty>0)||pgChDataIntegral_(collection.events||[],qty,'date','qty'))return false;
 const events=collection.events||[],remaining=Math.max(0,qty-events.reduce((n,e)=>n+e.qty,0));if(!remaining)return false;
 const known=new Map();events.forEach(e=>{if(e.kit)known.set(e.kit,(known.get(e.kit)||0)+e.qty);});
 let left=remaining;
 for(const part of collection.parts||[]){const covered=Math.min(part.qty,known.get(part.kit)||0);known.set(part.kit,Math.max(0,(known.get(part.kit)||0)-covered));const q=Math.min(left,part.qty-covered);if(q>0){events.push({date:manual.date,qty:q,kit:part.kit||'',map:'',source:'Manual'});left-=q;}}
 if(left)events.push({date:manual.date,qty:left,kit:'',map:'',source:'Manual'});
 collection.events=events;collection.source=pgChUnicos_(events.map(e=>e.source)).join(' + ');collection.date=pgChDataIntegral_(events,qty,'date','qty');collection.picked=qty;return true;
}
function pgChAplicarColetasResumo_(s,manual){
 for(const t of s.rows||[]){
  let changed=false;
  for(const r of t.okrRoutes||[]){
   const edit=manual.get(JSON.stringify([t.id,pgChCDNome_(r.cd)]));if(!edit||!pgChDataRealChamado_(edit.date,t.evidenceStart||t.created)||r.delivery&&edit.date>r.delivery||!pgChComplementoManual_(r.collection,r.qty,edit))continue;
   changed=true;r.pick=r.collection.date;const prev=r.coverage||[];
   const {specRows,...dims}=r.dimensions||{},g=(t.groups||[]).find(g=>Object.keys(dims).every(k=>JSON.stringify(g[k])===JSON.stringify(dims[k])));
   const delta=Math.max(0,r.qty-(r.picked||0));t.totals.picked+=delta;if(g)g.picked+=delta;r.picked=r.qty;
   for(const k of [0,1,2,3,4,5,6,10]){const diff=Math.max(0,r.qty-(prev[k]||0));t.totals.coverage[k]+=diff;if(g)g.coverage[k]+=diff;prev[k]=r.qty;}
   const label=r.delivery?'Entregue integralmente':'Em trânsito';
   for(const list of [t.production,g&&g.production])if(list&&r.productionStatus!==label){const old=list.find(x=>x.label===r.productionStatus);if(old)old.qty=Math.max(0,old.qty-r.qty);let next=list.find(x=>x.label===label);if(!next){next={label,qty:0};list.push(next);}next.qty+=r.qty;}
   r.productionStatus=label;
  }
  if(changed){t.pickDone=pgChMarcoItens_(t.okrRoutes,'pick');t.pickSource=pgChUnicos_(t.okrRoutes.map(r=>r.collection.source)).join(' + ');t.production=(t.production||[]).filter(x=>x.qty>0);(t.groups||[]).forEach(g=>g.production=(g.production||[]).filter(x=>x.qty>0));}
 }
}
function pgChAplicarColetasDetalhe_(t,manual){
 for(const it of t.items||[]){const edit=manual.get(JSON.stringify([t.id,pgChCDNome_(it.cd)])),delivery=it.deliveryEvidence?.date||it.stages?.[11]?.r||pgChDataIntegral_(it.maps||[],it.qty,'delivery','delivered');if(!edit||!pgChDataRealChamado_(edit.date,t.evidenceStart||t.created)||delivery&&edit.date>delivery||!pgChComplementoManual_(it.collection,it.qty,edit))continue;
  const delta=Math.max(0,it.qty-Math.min(it.qty,it.picked));t.totals.picked+=delta;it.picked=it.qty;
  for(const k of [0,1,2,3,4,5,6,10]){const diff=Math.max(0,it.qty-(it.coverage[k]||0));t.totals.coverage[k]+=diff;it.coverage[k]=it.qty;it.stages[k].units=it.qty;}
  it.stages[10].r=it.collection.date;it.stages[10].f=it.collection.source;it.productionStatus={label:it.delivered>=it.qty?'Entregue integralmente':'Em trânsito',source:'Manual'};
 }
}


// Exporta exatamente a base por destino exibida no OKR. Valores RAW impedem
// que dados textuais sejam interpretados como fórmulas na planilha criada.
function exportarOKRChamadosSheets(payload){
 const email=String(Session.getActiveUser().getEmail()||'').trim().toLowerCase();
 if(!email||!/^([^@\s]+)@arcoeducacao\.com\.br$/.test(email))throw new Error('Entre com sua conta corporativa para exportar a base.');
 const headers=['Chamado','Categoria','Marca','Série','Envio','Gráfica','CD','Tiragem','OC','Custo','Abertura','Prazo','Realizado','Dias de atraso','Aging','Status','Situação do prazo'];
 const clean=row=>{
   if(!Array.isArray(row)||row.length!==headers.length)throw new Error('Colunas da exportação inválidas.');
   return row.map(v=>{if(v===null||v===undefined)return '';if(typeof v==='number'&&Number.isFinite(v))return v;if(typeof v==='string'&&v.length<=4000)return v;throw new Error('Valor inválido na exportação.');});
 };
 if(!payload||!Array.isArray(payload.rows)||payload.rows.length>20000)throw new Error('Base de exportação inválida.');
 const values=[headers,clean(payload.total),...payload.rows.map(clean)];
 const txt=v=>typeof v==='string'?v.slice(0,300):'';
 const numeric=v=>typeof v==='number'&&Number.isFinite(v)?v:'';
 const metadata=[['Critério',txt(payload.criteria)],['Apuração',txt(payload.unit)],['Período por',txt(payload.basis)],['Início',txt(payload.start)],['Fim',txt(payload.end)],['Observado até',txt(payload.asof)],['Numerador',numeric(payload.num)],['Denominador',numeric(payload.den)],['Custo',payload.partial?'Total inclui custos identificados e estimativas; referências insuficientes são sinalizadas.':'Custos sem duplicação; inclui estimativas identificadas.']];
 let ss=null;
 try{
   const stamp=Utilities.formatDate(new Date(),'America/Sao_Paulo','dd-MM-yyyy HH-mm-ss');
   ss=SpreadsheetApp.create('OKR de reentradas - '+stamp,Math.max(2,values.length),headers.length);
   ss.setSpreadsheetLocale('pt_BR');ss.setSpreadsheetTimeZone('America/Sao_Paulo');
   const sheet=ss.getSheets()[0];sheet.setName('Base de apuração');
   const info=ss.insertSheet('Recorte');
   SpreadsheetApp.flush();
   Sheets.Spreadsheets.Values.update({values},ss.getId(),"'Base de apuração'!A1",{valueInputOption:'RAW'});
   Sheets.Spreadsheets.Values.update({values:metadata},ss.getId(),"'Recorte'!A1",{valueInputOption:'RAW'});
   sheet.setFrozenRows(2);sheet.getRange(1,1,values.length,headers.length).setFontFamily('Arial').setFontSize(10).setVerticalAlignment('middle');
   sheet.getRange(1,1,1,headers.length).setBackground('#0c2340').setFontColor('#ffffff').setFontWeight('bold').setWrap(true);
   sheet.getRange(2,1,1,headers.length).setBackground('#eaf0f8').setFontWeight('bold');
   sheet.getRange(2,8,values.length-1,1).setNumberFormat('#,##0');
   sheet.getRange(2,10,values.length-1,1).setNumberFormat('"R$" #,##0.00');
   sheet.getRange(2,11,values.length-1,3).setNumberFormat('dd/mm/yyyy');
   sheet.getRange(2,14,values.length-1,2).setNumberFormat('0');
   if(payload.partial)sheet.getRange(2,10).setNote('Custo identificado e estimado; referências insuficientes sinalizadas.');
   [95,105,90,145,70,145,105,100,150,135,105,105,105,95,80,120,145].forEach((w,i)=>sheet.setColumnWidth(i+1,w));
   sheet.getRange(2,9,values.length-1,1).setWrap(true);sheet.getRange(2,6,values.length-1,2).setWrap(true);
   info.setColumnWidth(1,160);info.setColumnWidth(2,440);info.getRange(1,1,metadata.length,1).setFontWeight('bold');
   ss.setActiveSheet(sheet);SpreadsheetApp.flush();
   const effective=String(Session.getEffectiveUser().getEmail()||'').toLowerCase();
   if(email!==effective)DriveApp.getFileById(ss.getId()).addEditor(email);
   return {url:ss.getUrl()};
 }catch(e){if(ss)try{DriveApp.getFileById(ss.getId()).setTrashed(true);}catch(ignore){}throw e;}
}
