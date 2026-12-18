const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname,'..');
const BASELINE = 'COLETA/INTERNALIZAÇÃO FIM BASELINE';
const REPLAN = 'Coleta/Internalização de estoque final (re) plan';
const plain = value => JSON.parse(JSON.stringify(value));
const row = (id,extra={}) => ({_SOURCE:'PCP',_ROW_ID:'PCP:'+id,_PG_TP_LINHA:id,ID:id,
  MARCA_FINAL:'COC',UNIDADE:'COC',GRAFICA_FINAL:'LOGPRINT','GRÁFICA':'LOGPRINT',
  SKU_REAL:'SKU-1',SKU:'SKU-1',ENVIO:'V1',CD_MAPA:'CD JDI',CD_FINAL:'CD JDI','CD DESTINO':'CD JDI',
  KIT:'',TIPO:'ALUNO','SÉRIE':'1º ANO',serie_corrigida:'1º ANO',TIRAGEM:200,'TIRAGEM COLETADA':120,
  Coleta_TP:'2026-10-08',Entrega_TP:'2026-10-16',[BASELINE]:'2026-10-09',[REPLAN]:'2026-10-14',...extra});
const movement = (id,volume,extra={}) => ({eventoTPVersao:1,marca:'COC',grafica:'LOGPRINT',
  sku:'SKU-1',destino:'CD JDI',envio:'V1',linhaMapa:id,codigoMapa:'MP-'+id,chaveMapa:'MAPA-'+id,kit:'',
  volumeColetado:volume,coletaTP:'2026-10-08',entregaTP:'2026-10-10',...extra});

// Os motores, cadastro de responsáveis, SLA, conciliação e apuração são reais.
// Apenas DOM, carregamento assíncrono e relógio do ambiente são simulados.
function portal(rows,events,{today='2026-10-20',sla=2}={}) {
  const element=()=>({value:'',style:{},classList:{add(){},remove(){},toggle(){}},
    appendChild(){},remove(){},addEventListener(){},setAttribute(){},querySelector(){return null;},querySelectorAll(){return [];}});
  const controls={filtroReferencia:{value:'replan'},pgFiltroOrigem:{value:'TODOS'},pgFiltroDestino:{value:'CD'}};
  const w={dadosGlobais:rows,MAPA_SAIDA_CACHE:{__agendaTPCompleta:true,__forecastTP:{conferido:true},key:events},
    PG_MAPA_TP_CARGA_CONCLUIDA:true,PG_MATRIZ_SLA:[['FORNECEDOR','CD JDI'],['LOGPRINT',sla]],
    console:{info(){},warn(){},error(){}},arredondar:v=>Math.round(Number(v)||0),formatarBR:String,
    setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){},performance:{now:()=>0},
    addEventListener(){},dispatchEvent(){},Event:class{},localStorage:{getItem(){return null;},setItem(){}}};
  w.document={getElementById:id=>controls[id]||null,querySelector:()=>null,querySelectorAll:()=>[],
    addEventListener(){},createElement:element,body:element(),head:element()};
  w.window=w;vm.createContext(w);
  for(const name of ['Scripts_Eventos_TP.html','Scripts_Globais_2.html','Scripts_Meta_Armazem_Realizado.html',
    'abaMetaArmazem.html','Scripts_Resultados_Analistas.html']) {
    const html=fs.readFileSync(path.join(root,name),'utf8');
    for(const [,script] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))
      vm.runInContext(script,w,{filename:name});
  }
  vm.runInContext(`dtHojeISO='${today}';dtHoje=new Date('${today}T12:00:00');`,w);
  return {w,apurar(referencia='armazem',corte=today){
    const itens=w.pgMAObterItens({corte,cenario:'com'});
    return {itens,resultado:plain(w.pgRAApurar(itens,{referencia,corte}))};
  }};
}

test('parcelas reais da Meta Armazém alimentam os três prazos e o cadastro compartilhado',()=>{
  const rows=[row(101)],before=plain(rows),app=portal(rows,[movement(2,40),
    movement(3,50,{coletaTP:'2026-10-14'}),movement(4,30,{coletaTP:'2026-10-16'})]);
  const armazem=app.apurar(),baseline=app.apurar('baseline'),replan=app.apurar('replan');
  assert.equal(armazem.itens.length,1);assert.equal(armazem.itens[0].eventosColeta.length,3);
  assert.equal(armazem.resultado.detalhes[0].prazo,'2026-10-15');
  assert.equal(baseline.resultado.detalhes[0].prazo,'2026-10-09','coleta compara direto ao baseline');
  assert.equal(replan.resultado.detalhes[0].prazo,'2026-10-14');
  assert.equal(armazem.resultado.resumo.noPrazo,90);assert.equal(armazem.resultado.resumo.aderencia,45);
  assert.equal(baseline.resultado.resumo.noPrazo,40);assert.equal(baseline.resultado.resumo.aderencia,20);
  assert.equal(replan.resultado.resumo.noPrazo,90);assert.equal(replan.resultado.resumo.aderencia,45);
  for(const {resultado} of [armazem,baseline,replan]) {
    assert.equal(resultado.resumo.total,200);assert.equal(resultado.resumo.entregue,120);
    assert.equal(resultado.resumo.pendente,80);assert.equal(resultado.resumo.analistas,1);
    assert.equal(resultado.analistas[0].analista,'Amanda Costa');assert.equal(resultado.analistas[0].time,'CAMILA');
  }
  assert.deepEqual(rows,before,'Motores não modificam a fonte usada na avaliação');
});

test('corte histórico recorta as mesmas parcelas sem transformar previsão da meta futura em realizado',()=>{
  const app=portal([row(101,{[REPLAN]:'2026-10-12'})],[movement(2,40),movement(3,50,{coletaTP:'2026-10-14'}),
    movement(4,30,{coletaTP:'2026-10-16'})]);
  const historico=app.apurar('armazem','2026-10-13');
  assert.equal(historico.resultado.detalhes[0].parcelasColeta.length,1);
  assert.equal(historico.resultado.detalhes[0].parcelasColeta[0].volume,40);
  assert.equal(historico.resultado.resumo.entregue,40);assert.equal(historico.resultado.resumo.noPrazo,40);
  assert.equal(historico.resultado.resumo.aVencer,160);assert.equal(historico.resultado.resumo.metaVencida,0);
  assert.equal(historico.resultado.resumo.aderencia,null);
  const encerrado=app.apurar('armazem','2026-10-15').resultado;
  assert.equal(encerrado.resumo.entregue,90);assert.equal(encerrado.resumo.aderencia,45);
  assert.equal(encerrado.resumo.vencido,110);
  const baseline=app.apurar('baseline','2026-10-13').resultado;
  assert.equal(baseline.resumo.metaVencida,200);assert.equal(baseline.resumo.aderencia,20);
});

test('diagnóstico real de identidade incompleta é excluído da nota pessoal, com item saudável preservado',()=>{
  const rows=[row(101,{TIRAGEM:300,ENVIO:'','TIRAGEM COLETADA':200}),
    row(102,{SKU_REAL:'SKU-SAUDAVEL',SKU:'SKU-SAUDAVEL',TIRAGEM:100,'TIRAGEM COLETADA':40,Entrega_TP:'2026-10-13'})];
  const app=portal(rows,[movement(2,150)]),{itens,resultado}=app.apurar();
  const problema=itens.find(i=>i.linha.SKU==='SKU-1');
  assert.equal(problema.realizado,0);assert(problema.conciliacao.diagnosticos.some(d=>d.startsWith('coleta:')));
  assert.equal(resultado.resumo.total,400);assert.equal(resultado.resumo.entregue,40);
  assert.equal(resultado.resumo.naoApurado,300);assert.equal(resultado.resumo.metaVencida,100);
  assert.equal(resultado.resumo.aderencia,40);assert.equal(resultado.analistas[0].aderencia,40);
  const detalhe=resultado.detalhes.find(i=>i.sku==='SKU-1');
  assert.match(detalhe.motivo,/Coleta não conferida/);assert.equal(detalhe.vencido,0);
});

test('conciliação real sem KIT preserva volume do grupo e sinaliza divergência de baseline/replan',()=>{
  const rows=[row(101,{TIRAGEM:100,'TIRAGEM COLETADA':250}),
    row(102,{TIRAGEM:200,'TIRAGEM COLETADA':0,[BASELINE]:'2026-10-20',[REPLAN]:'2026-10-20'})];
  const app=portal(rows,[movement(2,250,{coletaTP:'2026-10-13'})]);
  const {itens,resultado}=app.apurar();
  assert.equal(itens.length,1);assert.equal(itens[0].conciliacao.agrupado,true);
  assert.equal(itens[0].conciliacao.linhas.length,2);assert.equal(itens[0].total,300);
  assert.equal(itens[0].linha[BASELINE],'2026-10-20','Agrupamento operacional usa maior data');
  assert.equal(resultado.resumo.entregue,250);assert.equal(resultado.resumo.pendente,50);
  assert.equal(resultado.resumo.noPrazo,250);assert.equal(resultado.resumo.aderencia,250/300*100);
  for(const referencia of ['baseline','replan']) {
    const r=app.apurar(referencia).resultado;
    assert.equal(r.resumo.total,300);assert.equal(r.resumo.entregue,250);
    assert.equal(r.detalhes[0].prazo,null);assert.match(r.detalhes[0].motivo,/Prazos divergentes/);
    assert.equal(r.resumo.semPrazo,300);assert.equal(r.resumo.metaVencida,0);assert.equal(r.resumo.aderencia,null);
  }
});


test('Meta Armazém por analista tem exatamente os mesmos volumes da visão de entregas V1',()=>{
  const v1=[row(501,{TIRAGEM:125,SKU:'S501',SKU_REAL:'S501'}),
    row(502,{TIRAGEM:75,SKU:'S502',SKU_REAL:'S502',GRAFICA_FINAL:'SEM CADASTRO','GRÁFICA':'SEM CADASTRO'})];
  const v2=row(503,{TIRAGEM:500,SKU:'S503',SKU_REAL:'S503',ENVIO:'V2'});
  const {w}=portal(v1.concat(v2),[]);
  w.pgRAEscopoUsuario=()=>({tipo:"TODOS"});
  const base=w.pgMAObterVisaoV1();
  assert.equal(base.total.total,200);
  assert(base.itens.every(i=>i.linha.ENVIO==='V1'));
  const r=w.pgRAAgruparMetaArmazemV1(base);
  for(const k of ['total','previsto','pos','semData','realCD']){
    assert.equal(r.total[k],base.total[k]);
    assert.equal(r.analistas.reduce((s,a)=>s+a[k],0),base.total[k]);
  }
  const a=r.analistas.find(x=>x.analista!=='Sem responsável');
  assert(a);
  assert.equal(w.pgRAAgruparMetaArmazemV1(base,{analista:a.analista}).total.total,125);
  assert.equal(r.analistas.find(x=>x.analista==='Sem responsável').total,75);
  w.pgRAEscopoUsuario=()=>({tipo:'PROPRIO',analista:a.analista,time:a.time});
  const proprio=w.pgRAAgruparMetaArmazemV1(base);
  assert.equal(proprio.analistas.length,1);
  assert.equal(proprio.total.total,125);
  w.pgRAEscopoUsuario=()=>({tipo:'NEGADO'});
  assert.equal(w.pgRAAgruparMetaArmazemV1(base).analistas.length,0);
});

test('Planilha analítica usa as linhas V1 exatas, fecha por analista e não exporta outras carteiras',()=>{
  const {w}=portal([
    row(701,{TIRAGEM:125,SKU:'000123',SKU_REAL:'000123',CICLO:2027}),
    row(702,{TIRAGEM:75,SKU:'S702',SKU_REAL:'S702',GRAFICA_FINAL:'SEM CADASTRO','GRÁFICA':'SEM CADASTRO'}),
    row(703,{TIRAGEM:500,SKU:'S703',SKU_REAL:'S703',ENVIO:'V2'})],[]);
  w.pgRAEscopoUsuario=()=>({tipo:'TODOS'});
  const v=w.pgMAObterVisaoV1(), keys=['total','previsto','pos','semData','realCD'];
  const exportar = filtro => {
    const r=w.pgRAAgruparMetaArmazemV1(v,{...filtro,incluirDetalhes:true});
    const grupos=r.analistas.map(a=>[a.analista,a.time,...keys.map(k=>a[k])]);
    const linhas=r.detalhes.map(({chave,item})=>{
      const i=grupos.findIndex(g=>JSON.stringify(g.slice(0,2))===chave);
      return [i+1,...grupos[i].slice(0,2),...keys.map(k=>item[k]),...w.pgMAIdentificarLinhaV1(item)];
    });
    return plain({grupos,linhas,total:keys.map(k=>r.total[k]),rotulo:'Total V1 no recorte',filtros:[['Envio','V1']]});
  };
  const server=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root,'MetaArmazemAnalistasSheets.gs'),'utf8'),server);
  const p=exportar({});
  assert.equal(p.linhas.length,2);
  assert.equal(p.linhas[0][8],'000123');
  assert.equal(p.total[0],200);
  assert.deepEqual(server.pgRAChecarExportacaoMeta_(p),p);
  const f=plain(server.pgRAFormulasMeta_(2,2,';'));
  assert.equal(f[0][0],"=SUMIFS('Base analítica'!D$2:D$3;'Base analítica'!$A$2:$A$3;1)");
  assert.equal(f[2][0],"=SUM('Base analítica'!D$2:D$3)");
  assert.equal(f[2][5],'=IFERROR(D4/C4)');
  const adulterado=plain(p);adulterado.linhas[0][7]++;
  assert.throws(()=>server.pgRAChecarExportacaoMeta_(adulterado),/não fecha/);
  const a=p.grupos.find(g=>g[0]!=='Sem responsável');
  w.pgRAEscopoUsuario=()=>({tipo:'PROPRIO',analista:a[0],time:a[1]});
  const recorte=exportar({});
  assert.equal(recorte.linhas.length,1);
  assert.equal(recorte.total[0],125);
  assert.deepEqual(server.pgRAChecarExportacaoMeta_(recorte),recorte);
  assert.equal(exportar({time:'OUTRO TIME'}).linhas.length,0);
});

test('Meta Armazém V2 separa SAS PUPV por série sem mudar WAYS ou SAS de V1',()=>{
  const casos=[
    ['SAS','PRE-UNI','V2','2027-01-27','SAS PUPV','PRE-UNI'],
    ['SAS','PRE-UNI; PRE-VEST','V2','2027-01-27','SAS PUPV','PRE-UNI; PRE-VEST'],
    ['SAS','PRE-VEST','V2','2027-01-27','SAS PUPV','PRE-VEST'],
    ['SAS',' Pré-vest | Pré-uni ','V2','2027-01-27','SAS PUPV','PRE-UNI; PRE-VEST'],
    ['SAS','PRE-VEST; 9º ANO','V2','2027-02-22','SAS','VARIOS'],
    ['SAS','3ª SERIE','V2','2027-02-22','SAS','3ª SERIE'],
    ['WAYS','PRE-VEST','V2','2027-03-19','WAYS','PRE-VEST'],
    ['COC','PRE-UNI','V2','2027-02-23','COC','PRE-UNI'],
    ['COC - AVA','2º ANO','V2','2027-02-23','COC - AVA','2º ANO'],
    ['COC','2º ANO','V2','2027-02-22','COC','2º ANO'],
    ['SAS BRADESCO','PRE-UNI','V2','2027-02-22','SAS BRADESCO','PRE-UNI'],
    ['SAS','PRE-VEST','V1','2026-10-15','SAS','PRE-VEST'],
    ['WAYS','1º ANO','V1','2026-11-30','WAYS','1º ANO']];
  const rows=casos.map(([marca,serie,envio],i)=>row(800+i,{
    MARCA_FINAL:marca,UNIDADE:marca,SKU:'META-'+i,SKU_REAL:'META-'+i,
    ENVIO:envio,'SÉRIE':serie,serie_corrigida:serie,AVALIACAO:envio==='V2'&&!(marca==='COC'&&serie==='2º ANO')?'SIM':'NAO',
    TIRAGEM:100,'TIRAGEM COLETADA':0,Entrega_TP:'',[REPLAN]:envio==='V2'?'2027-02-01':'2026-10-22'
  }));
  const {w}=portal(rows,[],{today:'2026-12-16'});
  const itens=w.pgMAObterItens({cenario:'com'});
  const alternativo=w.pgMAObterItens({cenario:'sem'});
  assert.equal(itens.length,casos.length);
  casos.forEach(([, ,envio,prazo,marca,serie],i)=>{
    const item=itens.find(x=>x.linha.SKU==='META-'+i);
    assert.equal(item.metaAplicada,prazo);
    assert.equal(item.marca,marca);
    assert.equal(item.serie,serie);
    assert.equal(w.pgMAMetaAplicadaDaLinha(rows[i]),prazo);
    assert.equal(w.pgValorFiltroProducao(rows[i],'Marca'),marca);
    assert.deepEqual(plain(w.pgMAMetasPossiveisDaLinha(rows[i])),[prazo]);
    if(envio==='V2'){
      const sem=alternativo.find(x=>x.linha.SKU==='META-'+i);
      assert.equal(sem.metaAplicada,prazo);
      assert.equal(item.previsto,marca==='SAS PUPV'?0:100);
    }
  });
  assert.equal(w.pgMAObterVisaoV1().total.total,200);
  assert.equal(rows[0].MARCA_FINAL,'SAS','separação sem editar a fonte');
});
