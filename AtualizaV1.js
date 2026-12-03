// Atualização independente do envio V1. A PGBM continua sendo a fonte V1
// enquanto o ciclo estiver aberto; a V2 publicada não é recalculada aqui.
function pgV1EhRegistro_(l) {
  return !!l && pgV2Norm_(l.ENVIO || l.Envio)==='V1';
}
function pgV1EhEvento_(e) {
  if (!e || e._PG_V2_APP) return false;
  var envio=pgV2Norm_(e.envio || e.envioRaw);
  return /^V1(?:$|[\/.-](?:20)?\d{2}$)/.test(envio);
}
function pgV1MesclarDashboard_(anterior,novos) {
  if (!Array.isArray(anterior)||!Array.isArray(novos)) throw Error('V1: dashboard inválido.');
  var v1=novos.filter(pgV1EhRegistro_);
  if (!v1.length) throw Error('V1: fontes originais não retornaram registros. Cache anterior preservado.');
  var antigos=anterior.filter(pgV1EhRegistro_);
  ['PCP','ACABADORA'].forEach(function(fonte){
    if(antigos.some(function(l){return l._SOURCE===fonte;})&&!v1.some(function(l){return l._SOURCE===fonte;}))
      throw Error('V1: fonte '+fonte+' sem registros. Cache anterior preservado.');
  });
  return anterior.filter(function(l){return !pgV1EhRegistro_(l);}).concat(v1);
}
function pgV1ValidarMapa_(mapa) {
  if(!mapa||Array.isArray(mapa)||mapa._ERRO_CRITICO||!mapa.__agendaTPCompleta||
     !Array.isArray(mapa.__linhasFisicas)||!mapa.__forecastTP||!mapa.__forecastTP.conferido)
    throw Error('V1: mapa/agenda/forecast incompleto. Cache anterior preservado.');
}
function pgV1MesclarMapa_(anterior,novo) {
  pgV1ValidarMapa_(anterior);pgV1ValidarMapa_(novo);
  if(!novo.__linhasFisicas.some(pgV1EhEvento_))
    throw Error('V1: nenhum evento na leitura do mapa original. Cache anterior preservado.');
  var saida=Object.assign({},anterior),chaves=Object.create(null);
  Object.keys(anterior).concat(Object.keys(novo)).forEach(function(k){chaves[k]=true;});
  Object.keys(chaves).forEach(function(k){
    if(!Array.isArray(anterior[k])&&!Array.isArray(novo[k]))return;
    var preservar=Array.isArray(anterior[k])?anterior[k].filter(function(e){return !pgV1EhEvento_(e);}):[];
    var atualizar=Array.isArray(novo[k])?novo[k].filter(pgV1EhEvento_):[];
    if(preservar.length||atualizar.length||k.indexOf('__')===0)saida[k]=preservar.concat(atualizar);
    else delete saida[k];
  });
  // Forecast da PGBM é compartilhado, não tem ciclo em seu layout atual.
  // Mantemos o forecast publicado (não altera V2). Atualizamos as parcelas,
  // datas e volumes V1 inclusive os sem AP, adicionais e linhas físicas.
  saida.__agendaTPGeradoEm=new Date().toISOString();
  return saida;
}
function pgV1LerPublicado_(indiceRaw) {
  var indice=JSON.parse(indiceRaw);
  if(!indice||!Array.isArray(indice.meses)||!indice.meses.length||!(indice.registros>0))
    throw Error('V1: índice publicado do dashboard inválido.');
  var dados=[],vistos=Object.create(null);
  indice.meses.forEach(function(m){
    var nome=m.arquivo||pgArquivoMesDashboard_(m.mes);
    if(vistos[nome]||nome!==pgArquivoMesDashboard_(m.mes))throw Error('V1: fatia inválida.');
    vistos[nome]=true;
    var parte=JSON.parse(lerJSONDoDrive(nome,true));
    if(!Array.isArray(parte)||parte.length!==m.registros)throw Error('V1: fatia incompleta '+nome);
    parte.forEach(function(l){dados.push(l);});
  });
  if(dados.length!==indice.registros)throw Error('V1: quantidade publicada diverge do índice.');
  return dados;
}
function pgV1GravarPartesNovas_(linhas) {
  if(!linhas.length||linhas.some(pgV2EhEnvioAtual_))throw Error('V1: backup legado inválido.');
  var geracao=Utilities.getUuid(),partes=pgV1BackupPartes_(linhas);
  var indice={versao:1,geradoEm:new Date().toISOString(),registros:linhas.length,partes:[]};
  partes.forEach(function(parte,i){
    var arquivo='cache_v1_dashboard_backup_'+geracao+'_parte_'+(i+1)+'.json';
    if(!salvarJSONNoDrive(arquivo,parte))throw Error('V1: falha ao preparar '+arquivo);
    indice.partes.push({arquivo:arquivo,registros:parte.length});
  });
  return indice;
}
function pgV1SalvarObrigatorio_(nome,obj) {
  if(!salvarJSONNoDrive(nome,obj))throw Error('V1: falha ao gravar '+nome);
}
// Executável manual no Apps Script. Não muda a flag padrão de ciclo, não
// reexecuta liberarV2, não recalcula fontes diretas V2 nem reentradas.
function atualizarCacheV1() {
  var token=pgReservarCachePorCopia_();
  try {
    console.log('[V1] Lendo PCP e PCP_ACABADORAS originais (V2 permanece publicada)');
    var novos=_processarDadosDashboardBruto(true);
    if(!Array.isArray(novos)||!novos.some(pgV1EhRegistro_))throw Error('V1: PCP sem registros V1.');
    console.log('[V1] Lendo mapa original');
    var mapaNovo=getDadosMapaSaida(true);
    pgV1ValidarMapa_(mapaNovo);
    var ativo=pgV2DiretoAtivo_();
    var indiceRaw=lerJSONDoDrive(CACHE_DASHBOARD_INDICE,true);
    var anteriores=pgV1LerPublicado_(indiceRaw);
    var mapaRaw=lerJSONDoDrive('cache_mapa.json',true),mapaAnterior=JSON.parse(mapaRaw);
    var dados=pgV1MesclarDashboard_(anteriores,novos);
    var mapa=pgV1MesclarMapa_(mapaAnterior,mapaNovo);
    var legadoAnterior,legadoNovo,legadoMapaAnterior,legadoMapaNovo,manifestoAnterior,manifestoNovo;
    var nomeMapaLegado='cache_v1_mapa_backup.json';
    if(ativo){
      legadoAnterior=pgV1LerBackupDashboard_();
      if(!legadoAnterior)throw Error('V1: backup anterior não localizado.');
      manifestoAnterior=lerJSONDoDrive(PG_V1_BACKUP_MANIFESTO_,true);
      legadoMapaAnterior=pgV2LerArquivoObrigatorio_(nomeMapaLegado);
      legadoNovo=pgV1MesclarDashboard_(legadoAnterior,novos);
      legadoMapaNovo=pgV1MesclarMapa_(legadoMapaAnterior,mapaNovo);
      manifestoNovo=pgV1GravarPartesNovas_(legadoNovo);
    }
    // Se uma atualização geral publicou enquanto a V1 estava sendo preparada,
    // não sobrescrever a V2 recém-publicada com uma cópia anterior.
    if(lerJSONDoDrive(CACHE_DASHBOARD_INDICE,true)!==indiceRaw||lerJSONDoDrive('cache_mapa.json',true)!==mapaRaw)
      throw Error('V1: outro cache foi publicado durante a preparação. Execute novamente.');
    if(ativo&&lerJSONDoDrive(PG_V1_BACKUP_MANIFESTO_,true)!==manifestoAnterior)
      throw Error('V1: backup mudou durante a preparação. Execute novamente.');
    var mapaAlterado=false,dashboardTentado=false,backupMapaAlterado=false,backupManifestoAlterado=false;
    try {
      console.log('[V1] Publicando dashboard e mapa, mantendo demais envios');
      mapaAlterado=true;pgV1SalvarObrigatorio_('cache_mapa.json',mapa);
      dashboardTentado=true;
      var r=atualizarCacheDashboard(dados);
      if(!r||r.registros!==dados.length)throw Error('V1: dashboard não confirmado.');
      if(ativo){
        backupMapaAlterado=true;pgV1SalvarObrigatorio_(nomeMapaLegado,legadoMapaNovo);
        backupManifestoAlterado=true;pgV1SalvarObrigatorio_(PG_V1_BACKUP_MANIFESTO_,manifestoNovo);
      }
    }catch(e){
      var falhas=[];
      function tentar(nome,fn){try{fn();}catch(err){falhas.push(nome+': '+err.message);}}
      if(backupManifestoAlterado)tentar('manifesto V1',function(){pgV1SalvarObrigatorio_(PG_V1_BACKUP_MANIFESTO_,JSON.parse(manifestoAnterior));});
      if(backupMapaAlterado)tentar('mapa legado',function(){pgV1SalvarObrigatorio_(nomeMapaLegado,legadoMapaAnterior);});
      if(dashboardTentado)tentar('dashboard',function(){atualizarCacheDashboard(anteriores);});
      if(mapaAlterado)tentar('mapa',function(){pgV1SalvarObrigatorio_('cache_mapa.json',mapaAnterior);});
      throw Error(e.message+(falhas.length?' | Falhas na restauração: '+falhas.join(' | '):' | Cache anterior restaurado.'));
    }
    var auditoria={atualizado:true,registrosV1:dados.filter(pgV1EhRegistro_).length,registrosV2Preservados:anteriores.filter(pgV2EhEnvioAtual_).length,
      eventosV1:mapa.__linhasFisicas.filter(pgV1EhEvento_).length,backupV1Atualizado:ativo};
    console.log('[V1] '+JSON.stringify(auditoria));
    // Relatório derivado do mapa deve refletir a V1 publicada.
    if(typeof atualizarAcompanhamentoMapa==='function')try{atualizarAcompanhamentoMapa();}catch(e){auditoria.avisoAcompanhamentoMapa=e.message;console.warn('[V1] Acompanhamento mapa: '+e.message);}
    return auditoria;
  }finally{pgLiberarCachePorCopia_(token);}
}
