// O portal envia a fotografia exata do quadro. Este RPC não lê nem amplia fontes
// de dados; cria a planilha privada somente para a conta da sessão autenticada.
var PG_RA_META_BASE_COLS_ = ['Grupo','Analista','Time','Tiragem total CD','Dentro da meta','Fora da meta',
  'Sem previsão','Realizado (Entrega TP)','SKU','Kit','Descrição','Gráfica','Marca','Série','CD destino',
  'Tipo de material','Ciclo','Envio','Meta original','Meta aplicada','Fim da coleta usado','SLA (dias corridos)',
  'Entrega prevista (fim)','Última entrega TP','Realizado dentro da meta','Previsão dentro da meta',
  'Origem da previsão','Fonte','Linhas de origem','Entregas TP (data · quantidade · mapa)'];

function pgRAChecarExportacaoMeta_(dados) {
  var p=dados||{}, linhas=p.linhas, grupos=p.grupos, total=p.total;
  function vol(v){return Number.isSafeInteger(v);}
  function igual(a,b){return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(function(v,i){return v===b[i];});}
  function zero(){return [0,0,0,0,0];}
  if(!Array.isArray(linhas)||!linhas.length||linhas.length>50000||
    !Array.isArray(grupos)||!grupos.length||grupos.length>100||
    !Array.isArray(p.filtros)||p.filtros.length>100||!Array.isArray(total)||total.length!==5||
    ['Total V1 no recorte','Total selecionado'].indexOf(p.rotulo)<0)
    throw Error('Recorte inválido.');
  if(JSON.stringify(linhas).length>12000000)throw Error('Recorte acima do limite de exportação.');
  var porGrupo=grupos.map(zero), contagem=grupos.map(function(){return 0;}), soma=zero(), chaves=new Set();
  grupos.forEach(function(g){
    if(!Array.isArray(g)||g.length!==7||g.slice(0,2).some(function(v){return typeof v!=='string'||!v||v.length>160;})||
      !g.slice(2).every(vol))throw Error('Resumo inválido.');
    var chave=JSON.stringify(g.slice(0,2));
    if(chaves.has(chave))throw Error('Grupo repetido no resumo.');
    chaves.add(chave);
  });
  linhas.forEach(function(l){
    if(!Array.isArray(l)||l.length!==PG_RA_META_BASE_COLS_.length||
      !Number.isSafeInteger(l[0])||!grupos[l[0]-1]||
      l[17]!=='V1'||l[1]!==grupos[l[0]-1][0]||l[2]!==grupos[l[0]-1][1]||
      !l.slice(3,8).every(vol)||l[3]!==l[4]+l[5]+l[6]||
      l.some(function(v){return !(typeof v==='string'&&v.length<=45000)&&!(typeof v==='number'&&Number.isFinite(v));}))
      throw Error('Linha incompatível com o quadro V1.');
    contagem[l[0]-1]++;
    for(var j=0;j<5;j++){
      porGrupo[l[0]-1][j]+=l[j+3];soma[j]+=l[j+3];
    }
  });
  if(!igual(soma,total)||grupos.some(function(g,i){return !contagem[i]||!igual(g.slice(2),porGrupo[i]);}))
    throw Error('A base não fecha com o quadro exibido.');
  if(p.filtros.some(function(f){return !Array.isArray(f)||f.length!==2||f.some(function(v){return typeof v!=='string'||v.length>45000;});}))
    throw Error('Filtros inválidos.');
  return p;
}

function pgRAFormulasMeta_(linhas,grupos,sep) {
  var fim=linhas+1, colunas=['D','E','F','G','H'];
  return Array.from({length:grupos+1},function(_,i){
    var r=i+2;
    var formulas=colunas.map(function(c){
      var intervalo="'Base analítica'!"+c+'$2:'+c+'$'+fim;
      return i===grupos?'=SUM('+intervalo+')':
        '=SUMIFS('+intervalo+sep+"'Base analítica'!"+'$A$2:$A$'+fim+sep+(i+1)+')';
    });
    return formulas.concat('=IFERROR(D'+r+'/C'+r+')');
  });
}

function pgRAGerarMetaArmazemSheets(payload) {
  var email=pgAudEmail_(), p=pgRAChecarExportacaoMeta_(payload), ss=null, pronto=false;
  var nome='Meta Armazém V1 por analista - '+Utilities.formatDate(new Date(),'America/Sao_Paulo','dd-MM-yyyy HHmm');
  try{
    ss=SpreadsheetApp.create(nome);var id=ss.getId();
    ss.setSpreadsheetLocale('pt_BR');ss.setSpreadsheetTimeZone('America/Sao_Paulo');
    pgAudPermissoes_(id,email); // valida que o arquivo recém-criado não tem acesso amplo
    var resumo=ss.getSheets()[0].setName('Resumo');
    var base=ss.insertSheet('Base analítica');
    var univ=ss.insertSheet('Recorte');
    function preparar(sheet,h,larguras,congelar){
      if(sheet.getMaxColumns()<h.length)sheet.insertColumnsAfter(sheet.getMaxColumns(),h.length-sheet.getMaxColumns());
      sheet.getRange(1,1,1,h.length).setValues([h]).setBackground('#0d233f').setFontColor('#ffffff').setFontWeight('bold');
      sheet.setFrozenRows(1);sheet.setRowHeight(1,30);
      if(congelar)sheet.setFrozenColumns(congelar);
      larguras.forEach(function(x,i){sheet.setColumnWidth(i+1,x);});
    }
    preparar(resumo,['Analista','Time'].concat(PG_RA_META_BASE_COLS_.slice(3,8),['% dentro da meta']),
      [216,145,145,145,145,145,184,155],2);
    preparar(base,PG_RA_META_BASE_COLS_,[65,164,110,132,130,124,120,176,160,160,310,148,120,120,125,145,72,74,
      130,130,155,140,155,138,160,160,185,130,250,280],3);
    preparar(univ,['Parâmetro','Valor'],[215,565],0);
    var ultimaBase=p.linhas.length+1, ultimaResumo=p.grupos.length+2;
    if(base.getMaxRows()<ultimaBase)base.insertRowsAfter(base.getMaxRows(),ultimaBase-base.getMaxRows());
    base.getRange(2,4,p.linhas.length,5).setNumberFormat('#,##0');
    base.getRange(2,25,p.linhas.length,2).setNumberFormat('#,##0');
    base.getRange(1,1,ultimaBase,PG_RA_META_BASE_COLS_.length).createFilter();
    resumo.getRange(2,3,ultimaResumo-1,5).setNumberFormat('#,##0');
    resumo.getRange(2,8,ultimaResumo-1,1).setNumberFormat('0.0%');
    resumo.getRange(ultimaResumo,1,1,8).setBackground('#e4eefb').setFontWeight('bold');
    var filtros=p.filtros.concat([['Linhas da base',p.linhas.length],
      ['Regra do percentual','Dentro da meta ÷ tiragem total CD. A coluna Dentro da meta inclui realizado e previsão.'],
      ['Unidade da base','Uma linha por registro conciliado da tela, sem duplicar volumes por mapa ou linha de origem.'],
      ['Como reconstruir','Somar as cinco colunas de volume por grupo (analista + time) e recalcular o percentual. Não somar percentuais.']]);
    SpreadsheetApp.flush();
    function escrever(range,valores){
      Sheets.Spreadsheets.Values.update({values:valores},id,range,{valueInputOption:'RAW'});
    }
    escrever("'Resumo'!A2",p.grupos.map(function(g){return g.slice(0,2);}).concat([[p.rotulo,'']]));
    escrever("'Recorte'!A2",filtros);
    for(var i=0;i<p.linhas.length;i+=500)escrever("'Base analítica'!A"+(i+2),p.linhas.slice(i,i+500));
    function calcular(separador){
      resumo.getRange(2,3,p.grupos.length+1,6).setFormulas(pgRAFormulasMeta_(p.linhas.length,p.grupos.length,separador));
      SpreadsheetApp.flush();
      var res=resumo.getRange(2,3,p.grupos.length+1,6).getValues();
      return p.grupos.map(function(g){return g.slice(2);}).concat([p.total]).every(function(t,j){
        return t.every(function(v,c){return res[j][c]===v;})&&
          (t[0]?Math.abs(res[j][5]-t[1]/t[0])<1e-12:res[j][5]==='');
      });
    }
    var confere=false;
    try{confere=calcular(';');}catch(e){/* O separador aceito depende da configuração do Sheets. */}
    if(!confere&&!calcular(','))throw Error('O resultado calculado no Sheets diverge da tela.');
    if(!pgAudPermissoes_(id,email)){
      // Não compartilha em domínio, nem envia notificação.
      Drive.Permissions.create({type:'user',role:'writer',emailAddress:email},id,{sendNotificationEmail:false});
      if(!pgAudPermissoes_(id,email))throw Error('Acesso privado não confirmado.');
    }
    ss.setActiveSheet(resumo);
    pronto=true;
    return {url:ss.getUrl(),linhas:p.linhas.length};
  }finally{
    if(ss&&!pronto){try{DriveApp.getFileById(ss.getId()).setTrashed(true);}catch(e){console.error(e);}}
  }
}
