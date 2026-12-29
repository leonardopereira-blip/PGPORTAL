const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const base=path.join(__dirname,'..');
const c=vm.createContext({pgCanonFornecedorTratto_:x=>x, window:{}, document:{addEventListener(){}}, console});
vm.runInContext(fs.readFileSync(path.join(base,'Code.js'),'utf8'),c);
for (const [, script] of fs.readFileSync(path.join(base,'Scripts_Eventos_TP.html'),'utf8').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))
  vm.runInContext(script,c);
const h=['INFO_MAPA_CODE','1. ID_Código SKU','2. INF_Marca','QTD_SCAN','OUT_ENVIO',
  'OUT_CODIGO_GRAFICA','DESTINO_OUT','OUT_IS_CANCELADO','OUT_STATUS','INFO_SCAN_ID','DATA_COLETA','OUT_DATA_CHEGADA_CD',
  'IS_REENTRADA','IS_REENTRADA_ITEM','OUT_NUMERO_OP','CHAMADO_TICKET','OUT_CICLO'];
function r(map,sku,q,scan,cd='CJUN',status='',op='12345') {
  return [map,sku,'SAS',q,'V2','GRAF',cd,false,status,scan,'2026-12-01','2026-12-02','Não','Não',op,'',''];
}
function pcp(sku,carga,cd='CD JDI',op='12345') {
  return {_PG_V2_FONTE_DIRETA:true, _SOURCE:'PCP', MARCA_FINAL:'SAS', GRAFICA_FINAL:'GRAF', SKU:sku, CD_MAPA:cd,TIRAGEM:carga, ENVIO:'V2',CICLO:'2027',OP:op,'CARACTERÍSTICA DA SOLICITAÇÃO':'SEM QUEBRA'};
}
const today='2026-12-09';

test('Transportes C/G/Z: última data válida, coleta/entrega no mesmo dia, sem usar datas futuras', ()=>{
 const tp=c.pgV2IndexarTransportes_([
   {map:' mp – 1 ',pick:'06/12/2026',delivery:'06/12/2026'},
   {map:'MP-1',pick:'08/12/2026',delivery:'08/12/2026'},
   {map:'MP-1',pick:'10/12/2026',delivery:'10/12/2026'},
   {map:'MP-2',delivery:'08/12/2026'},
   {map:'MP-3',pick:'08/12/2026',delivery:'07/12/2026'},
   {map:'MP-4',pick:'09/12/2026',confirmacaoColeta:'NÃO'},
 ],today);
 assert.deepEqual(JSON.parse(JSON.stringify(tp)),{
  'MP-1':{coleta:'2026-12-08',entrega:'2026-12-08'},
  'MP-2':{coleta:'',entrega:'2026-12-08'},
  'MP-3':{coleta:'2026-12-08',entrega:''},
  'MP-4':{coleta:'',entrega:''}
 });
});

test('Pedido de mapa independe de TP, APP não prova data, e parcelas não duplicam lotes nem destinos', ()=>{
 const a=pcp('S',60),b=pcp('S',40,'CD JDI','12346'),semColeta=pcp('ENT',40),semTransportes=pcp('NT',10);
 const tp=c.pgV2IndexarTransportes_([
  {map:'MP-A',pick:'07/12/2026',delivery:'08/12/2026'},
  {map:'MP-B',pick:'09/12/2026'}, {map:'MP-E',delivery:'09/12/2026'}
 ],today);
 const m=c.pgV2EventosApp_([h,
  r('MP-A','S',60,'scan'),r('MP-A','S',60,'scan'),r('MP-A','S',20,'scan-b','CJUN','','12346'),r('MP-B','S',20,'scan2','CJUN','','12346'),
  r('MP-A','S',500,'outro CD','CITA'),r('MP-E','ENT',35,'s3'),
  r('MP-N','NT',10,''),r('MP-N','NT',600,'cancelado','CJUN','CANCELADO')
 ],[a,b,semColeta,semTransportes],tp);
 assert.equal(m.auditoria.volumeSolicitado,645);
 assert.equal(m.auditoria.volumeVinculado,145);
 assert.equal(m.auditoria.volumeSemCorrespondencia,500);
 assert.equal(m.auditoria.cancelados,1);
 assert.equal(m.auditoria.duplicados,1);
 assert.equal(a['TIRAGEM COLETADA'],60);
 assert.equal(b['TIRAGEM COLETADA'],40);
 assert.equal(semTransportes['TIRAGEM AGENDADA'],10);
 assert.equal(semTransportes['TIRAGEM COLETADA'],0);
 assert.equal(semColeta.Coleta_TP,'');
 assert.equal(semColeta.Entrega_TP,'2026-12-09');
 assert.equal(c.window.pgEventosTPLinha(b,'coleta',today,999,'2026-12-01').map(e=>e.volume).join(','),'20,20');
 assert.equal(c.window.pgEventosTPLinha(b,'entrega',today,999,'2026-12-01').map(e=>e.volume).join(','),'20');
 assert.equal(c.window.pgEventosTPLinha(semColeta,'entrega',today,0,'').map(e=>e.volume).join(','),'35');
 assert.equal(c.window.pgEventosTPLinha(semTransportes,'coleta',today,999,'2026-12-01').length,0);
});

test('De-para de gráfica e acabadora preserva todo o solicitado, inclusive acima da tiragem PCP', ()=>{
 const p={...pcp('SAE-COMP',10,'ATHOS'),GRAFICA_FINAL:'MAXI'};
 const item=r('MP-EXTRA','SAE-COMP',35,'scan','Acabadora - ATHOS OSASCO');
 item[5]='MAXIGRAFICA';
 const result=c.pgV2EventosApp_([h,item],[p],c.pgV2IndexarTransportes_([],today));
 assert.equal(result.auditoria.volumeSolicitado,35);
 assert.equal(result.auditoria.volumeVinculado,35);
 assert.equal(result.auditoria.volumeAcimaPCP,25);
 assert.equal(p['TIRAGEM AGENDADA'],35);
 assert.equal(p['TIRAGEM COLETADA'],0);
});

test('V2 não herda reentrada nem outro ciclo e não depende de OP', ()=>{
 const linhas=[pcp('X',500),pcp('Y',100),pcp('Y',100)];
 const a=r('MP-RE','X',100,'s1');a[h.indexOf('IS_REENTRADA_ITEM')]='SIM';
 const b=r('MP-RE','X',100,'s2');
 const d=r('MP-CICLO','X',100,'s3');d[h.indexOf('OUT_CICLO')]='2026';
 const e=r('MP-TICKET','X',100,'s4');e[h.indexOf('CHAMADO_TICKET')]='123';
 const f=r('MP-TIPO','X',100,'s9');f[h.indexOf('IS_REENTRADA')]='';
 const m=c.pgV2EventosApp_([h,a,b,d,e,f,r('MP-VAZIO','X',100,'s5','CJUN','',''),
   r('MP-OP-ERRADA','X',100,'s6','CJUN','','54321'),r('MP-AMBIGUA','Y',100,'s7'),r('MP-BOA','X',10,'s8')], linhas,
   {'MP-RE': {coleta:'2026-12-08',entrega:'2026-12-09'}});
 assert.equal(m.auditoria.naoValidados,5);
 assert.equal(m.auditoria.volumeNaoValidado,500);
 assert.equal(m.auditoria.volumeVinculado,310);
 assert.equal(m.eventos.filter(e=>e._PG_V2_MAPA_VINCULO_VALIDADO).map(e=>e.codigoMapa).join(),'MP-VAZIO,MP-OP-ERRADA,MP-AMBIGUA,MP-BOA');
 assert.equal(linhas[0]['TIRAGEM AGENDADA'],210);
 assert.equal(linhas[0]['TIRAGEM COLETADA'],0);
 assert.equal(linhas[0].Entrega_TP,'');
});
test('Cache de mapas antigo: V1 preservada, V2 sem vínculo validado bloqueada inclusive em linhas físicas', ()=>{
 const v1={envio:'V1'}, v2={envio:'V2'}, valido={_PG_V2_APP:true,_PG_V2_MAPA_VINCULO_VALIDADO:true};
 const x=c.window.pgFiltrarMapaV2Validado({abc:[v1,v2,valido],__linhasFisicas:[v2,v1],__agendaTPCompleta:true});
 assert.equal(x.abc.length,2);
 assert.equal(x.abc[0],v1);
 assert.equal(x.abc[1],valido);
 assert.equal(x.__linhasFisicas.length,1);
 assert.equal(x.__agendaTPCompleta,true);
});
test('Dashboard antigo: zera V2 não auditada, preserva V1 e V2 com vínculo', ()=>{
 const html=fs.readFileSync(path.join(base,'Main.html'),'utf8');
 const a=html.indexOf('const pgDashboardEhV2');
 const b=html.indexOf('async function pgCarregarGrupoDashboard',a);
 vm.runInContext(html.slice(a,b),c);
 const v1={ENVIO:'V1','TIRAGEM COLETADA':12};
 const antiga={ENVIO:'V2','TIRAGEM COLETADA':12,'TIRAGEM AGENDADA':8,Coleta_TP:'2026-12-08'};
 const validada={...antiga,_PG_V2_MAPA_VINCULO_VALIDADO:true};
 const linhas=c.pgV2BlindarCacheDashboard([v1,antiga,validada]);
 assert.equal(linhas[0],v1);
 assert.equal(linhas[1]['TIRAGEM COLETADA'],0);
 assert.equal(linhas[1]['TIRAGEM AGENDADA'],0);
 assert.equal(linhas[1].Coleta_TP,'');
 assert.equal(linhas[2],validada);
});

test('Ricargraf: avulso com vários kits, sem OP, destino Athos com hífen e TP confirmado', ()=>{
 const sku='SAE27AFASD21202BRPDR00';
 const volumes=[81,199,18742,127,30,66,347,102,51,20,214,97];
 const linhas=volumes.map((q,i)=>({...pcp(sku,q,'ATHOS',''),MARCA_FINAL:'SAE',GRAFICA_FINAL:'RICARGRAF',KIT:'K'+i,'CARACTERÍSTICA DA SOLICITAÇÃO':'MATERIAL ACABADORA'}));
 const outro={...pcp(sku,325,'CD JDI',''),MARCA_FINAL:'SAE',GRAFICA_FINAL:'LOGPRINT'};
 const item=r('MP-298307-SAE-V2-RICARGRAF',sku,19585,'scan','Acabadora - ATHOS - OSASCO','completed','');
 item[2]='SAE';item[5]='RICARGRAF';
 const m=c.pgV2EventosApp_([h,item,item],[...linhas,outro],{'MP-298307-SAE-V2-RICARGRAF':{coleta:'2026-12-15',entrega:'2026-12-16'}});
 assert.equal(m.auditoria.volumeVinculado,19585);
 assert.equal(m.auditoria.duplicados,1);
 assert.equal(linhas.reduce((a,l)=>a+l['TIRAGEM COLETADA'],0),19585);
 assert.equal(linhas.reduce((a,l)=>a+l.TIRAGEM,0)-19585,491);
 assert.equal(outro['TIRAGEM COLETADA'],0);
});

test('PCP Star 7: recupera datas de pré-produção omitidas sem concluir o boneco nem misturar kits ou CDs',()=>{
 const headers=["ID","VERSÃO DE PPG","GRÁFICA","UNIDADE","CICLO","ENVIO","CARACTERÍSTICA DA SOLICITAÇÃO","KIT","SKU","SEGMENTO","SÉRIE","TIPO","DESCRIÇÃO","PAGINAÇÃO","ACABAMENTO","TIRAGEM","ENV ARQUIVO PLAN","ENV ARQUIVO REAL","REC BONECO PLAN","REC BONECO REAL","APV BONECO PLAN","APV BONECO REAL","CD DESTINO","META DE ENTREGA NO CD","DATA LIMITE DE COLETA","OP","Impressão Inicio (re) plan","Impressão Inicio Real","Impressão Final (re) plan","Impressão Final Real.","IMPRESSÃO FIM BASELINE","Acbto Inicio (re) plan","Acbto Inicio Real","Acbto Final (re) plan","Acbto Final Real","ACABAMENTO FIM BASELINE","Formação de kit/Encaixotamento início (re) plan","Formação de kit/Encaixotamento Início Real","Formação de kit/Encaixotamento Final (re) plan","Formação de kit/Encaixotamento Final Real","FORM DE KIT/ENCAIXOTAMENTO FIM BASELINE","Coleta/Internalização de estoque inicial (re) plan","Coleta/Internalização de estoque inicial Real","Coleta/Internalização de estoque final (re) plan","Coleta/Internalização de estoque Final Real","COLETA/INTERNALIZAÇÃO FIM BASELINE","Atraso impressão (dias)","Atraso acabamento (dias)","Atraso form de kit/encaixotamento (dias)","Atraso coleta/internalização de estoque (dias)","Maior atraso atual (dias)","Status da produção","Sobras produtivas","Total Geral","Validação de custo","Ultima data validada"];
 const fonte=[[226,1,"STAR7","SAE",2027,"V2","SEM QUEBRA","SAE27AFASD25202BRDOM00","SAE27AFASD25202BRDOM00","ENSINO FUNDAMENTAL 1","5 ANO","ALUNO","SAE A 27 EF1 5O ANO FC DOM 02",136,"LOMBADA_QUADRADA_PUR",10,46363,46363,46365,46364,46367,"","CD FOR",46407,46399,46346,46378,46377,46379,"",46375,46379,"",46401,"",46394,46401,"",46402,"",46396,46403,"",46403,"",46399,-1,"","",-21,-1,"PENDENTE - NO PRAZO","","","",46373],[227,1,"STAR7","SAE",2027,"V2","SEM QUEBRA","SAE27AFASD25202BRDOM00","SAE27AFASD25202BRDOM00","ENSINO FUNDAMENTAL 1","5 ANO","ALUNO","SAE A 27 EF1 5O ANO FC DOM 02",136,"LOMBADA_QUADRADA_PUR",20,46363,46363,46365,46364,46367,"","CD JDI",46401,46399,46346,46378,46377,46379,"",46375,46379,"",46401,"",46394,46401,"",46402,"",46396,46403,"",46403,"",46399,-1,"","",-21,-1,"PENDENTE - NO PRAZO","","","",46373]];
 const dados=[[],headers,...fonte.map(r=>r.map((v,i)=>i>=16&&i<=21?'':v))];
 c.pgColunaCache_=n=>String.fromCharCode(64+n);
 c.Sheets={Spreadsheets:{Values:{batchGet:(id,p)=>({valueRanges:[{values:fonte.map(r=>r.slice(0,23))}]})}}};
 c.pgV2ConferirPreProducao_('pcp',"'CONSOLIDADO'!",headers,dados,[{inicio:3,fim:4}],5);
 const result=c.pgV2AdaptarPCP_(dados,false,2).linhas;
 assert.equal(result.length,2);
 assert.equal(result.reduce((s,r)=>s+r.TIRAGEM,0),30);
 assert.equal(result[0].CD_FINAL,'CD FOR');
 assert.equal(result[1].CD_FINAL,'CD JDI');
 for(const r of result){
  assert.equal(r['ENV ARQUIVO REAL'],'2026-12-07');
  assert.equal(r['REC BONECO REAL'],'2026-12-08');
  assert.equal(r['APV BONECO PLAN'],'2026-12-11');
  assert.equal(r['APV BONECO REAL'],undefined);
  assert.equal(r['Impressão Inicio Real'],'2026-12-21');
 }
 const mudou=fonte.map(r=>[...r]);mudou[0][7]='OUTRO KIT';
 c.Sheets.Spreadsheets.Values.batchGet=()=>({valueRanges:[{values:mudou}]});
 assert.throws(()=>c.pgV2ConferirPreProducao_('pcp',"'CONSOLIDADO'!",headers,dados,[{inicio:3,fim:4}],5),/identidade mudou/);
 delete c.Sheets;
});

// Ricargraf: uma saída de dois componentes aparece quatro vezes por incidência em kits.
const hp=[...h,'1. ID_Código Kit','1. ID_Descrição Kit','OUT_ID','OUT_ITEM_COUNT','OUT_TOTAL_QUANTITY','NF_ITEM'];
const ricSKU=['SAE27AFPSD21202BRPDR00','SAE27LSPIN21202BRPDR00'];
const ricMps=['MP-875696-SAE-V2-RICARGRAF','MP-686455-SAE-V2-RICARGRAF'];
const ricRow=(map,sku,q,scan,cd,kit,count,total,nf)=>{
 const a=r(map,sku,q,scan,cd,'completed','');a[2]='SAE';a[5]='RICARGRAF';
 return [...a,kit,kit,map,count,total,nf];
};
const ricPcp=(sku,q,cd,kit)=>({...pcp(sku,q,cd,''),MARCA_FINAL:'SAE',GRAFICA_FINAL:'RICARGRAF',KIT:kit});
test('Ricargraf: os dois mapas de professor têm exatamente 3.450 livros, sem duplicação DOM/PDR',()=>{
 const [j,f]=ricMps, linhas=ricSKU.flatMap(s=>[ricPcp(s,135,'CD JDI','DOM'),ricPcp(s,735,'CD JDI','DOM'),ricPcp(s,30,'CD FOR','PDR'),ricPcp(s,825,'CD FOR','PDR')]);
 const dados=ricSKU.flatMap(s=>['DOM','PDR'].flatMap(k=>[
  ricRow(j,s,870,'scanJ','Jundiaí - SP',k,2,1740,48389),ricRow(f,s,855,'scanF','Itaitinga - CE',k,2,1710,48390)
 ]));
 const a=c.pgV2EventosApp_([hp,...dados],linhas,{[j]:{coleta:'2026-12-21',entrega:'2026-12-21'},[f]:{coleta:'2026-12-21'}});
 assert.equal(a.auditoria.duplicados,4);assert.equal(a.auditoria.volumeVinculado,3450);assert.equal(a.auditoria.volumeAcimaPCP,0);
 for(const l of linhas){assert.equal(l['TIRAGEM COLETADA'],l.TIRAGEM);assert.equal(l['STATUS COLETA'],'Coleta OK');assert.equal(l.Entrega_TP,l.CD_MAPA==='CD JDI'?'2026-12-21':'');}
});
test('Ricargraf: coleta parcial de 30 preserva saldo 70; scans distintos permanecem 60',()=>{
 const [map]=ricMps, sku=ricSKU[0],tp={[map]:{coleta:'2026-12-21'}};
 for(const [scan2,nf2,count,total,esperado] of [['A',1,1,30,30],['B',1,2,60,60],['A',2,2,60,60],['A',1,2,60,60],['A',1,'','',60]]){
  const l=ricPcp(sku,100,'CD JDI','DOM');
  c.pgV2EventosApp_([hp,ricRow(map,sku,30,'A','CJUN','DOM',count,total,1),ricRow(map,sku,30,scan2,'CJUN','PDR',count,total,nf2)],[l],tp);
  assert.equal(l['TIRAGEM COLETADA'],esperado);assert.equal(l['STATUS COLETA'],'Coletado a menos');
 }
});
test('Giro V2 usa parcelas TP validadas; V1 mantém volume escalar e não altera filtros',()=>{
 const code=fs.readFileSync(path.join(base,'Scripts_Globais_2.html'),'utf8');
 const ini=code.indexOf('window.pgEstadoColetaMapa = function(l)');const fim=code.indexOf('const pgCacheNormalizarDataColeta',ini);
 const w={pgCampoColeta:(l,k)=>l[k]};const x=vm.createContext({window:w,dtHojeISO:'2026-12-29'});vm.runInContext(code.slice(ini,fim),x);
 const src={ENVIO:'V2',_PG_V2_FONTE_DIRETA:true,_PG_V2_MAPA_VINCULO_VALIDADO:true,'TIRAGEM TOTAL':870,GIRO_COLETADA_AZ:0,GIRO_STATUS_AY:'PENDENTE',_PG_V2_EVENTOS_TP:{coleta:[{linhaMapa:2000001,data:'2026-12-21',volume:135}]}};
 assert.equal(w.pgEstadoColetaMapa(src).coletada,135);assert.equal(w.pgEstadoColetaMapa(src).saldo,735);assert.equal(w.pgEstadoColetaMapa(src).parcial,true);
 assert.equal(w.pgEstadoColetaMapa({...src,_PG_V2_MAPA_VINCULO_VALIDADO:false}).coletada,0);
 assert.equal(w.pgEstadoColetaMapa({...src,_PG_V2_EVENTOS_TP:{coleta:[{linhaMapa:2000001,data:'2026-12-30',volume:870}]}}).coletada,0);
 assert.equal(w.pgEstadoColetaMapa({...src,_PG_V2_EVENTOS_TP:{coleta:[{linhaMapa:2000001,data:'2026-12-21',volume:870}]}}).concluida,true);
 assert.equal(w.pgEstadoColetaMapa({...src,ENVIO:'V1',GIRO_COLETADA_AZ:22}).coletada,22);
});


test('Ricargraf COC 8º ano: as quatro saídas confirmadas para Tratto Barueri vinculam por SKU, sem exigir kit PCP',()=>{
 const sku1='CCP27AP28210204',sku2='CCP27AP28210205',kit='CCKPO0127L28202';
 const p=(sku,cd,grafica='RICARGRAF',envio='V2')=>({...pcp(sku,17503,cd,''),MARCA_FINAL:'COC',GRAFICA_FINAL:grafica,ENVIO:envio,KIT:kit,'CARACTERÍSTICA DA SOLICITAÇÃO':'MATERIAL ACABADORA'});
 const l1=p(sku1,'TRATTO'),l2=p(sku2,'TRATTO'),outroCD=p(sku1,'CD JDI'),outraGrafica=p(sku1,'TRATTO','OUTRA'),v1=p(sku1,'TRATTO','RICARGRAF','V1');
 const rows=[
  ricRow('MP-437093-COC-V2-RICARGRAF',sku1,17503,'a','Acabadora - TRATTO BARUERI',sku1,1,17503,'48362'),
  ricRow('MP-697556-COC-V2-RICARGRAF',sku2,5603,'b','Acabadora - TRATTO BARUERI',sku2,1,5603,'48363'),
  ricRow('MP-551345-COC-V2-RICARGRAF',sku2,11900,'c','Acabadora - TRATTO BARUERI',sku2,1,11900,'48363'),
  ricRow('MP-642440-COC-V2-RICARGRAF',sku2,1232,'d','Acabadora - TRATTO - BARUERI',sku2,1,1232,'48363')
 ];
 rows.forEach(r=>r[2]='COC');
 const tp=Object.fromEntries(rows.map((r,i)=>[r[0],{coleta:i===3?'2026-12-15':'2026-12-14',entrega:'2026-12-15'}]));
 const result=c.pgV2EventosApp_([hp,...rows,rows[0]],[l1,l2,outroCD,outraGrafica,v1],tp);
 assert.equal(result.auditoria.volumeVinculado,36238);
 assert.equal(result.auditoria.volumeAcimaPCP,1232);
 assert.equal(result.auditoria.duplicados,1);
 assert.equal(result.eventos.filter(e=>e._PG_V2_MAPA_VINCULO_VALIDADO).length,4);
 assert.equal(l1['TIRAGEM COLETADA'],17503);
 assert.equal(l2['TIRAGEM COLETADA'],18735);
 assert.equal(l1['STATUS COLETA'],'Coleta OK');
 assert.equal(l2['STATUS COLETA'],'Coleta OK');
 assert.equal([l1,l2].reduce((s,l)=>s+Math.min(l.TIRAGEM,l['TIRAGEM COLETADA']),0),35006);
 assert.equal(l1._PG_V2_EVENTOS_TP.coleta[0].codigoMapa,rows[0][0]);
 assert.equal(l2._PG_V2_EVENTOS_TP.coleta.length,3);
 assert.equal(outroCD['TIRAGEM COLETADA'],0);
 assert.equal(outraGrafica['TIRAGEM COLETADA'],0);
 assert.equal(v1['TIRAGEM COLETADA'],undefined);
});

test('Aliases V2 inequívocos de acabadoras: Tratto Barueri, Trato, HR Acabamentos; nunca cidade isolada ou destino genérico',()=>{
 for(const d of ['TRATTO','Acabadora - TRATTO','Acabadora - TRATTO BARUERI','Acabadora - TRATTO - BARUERI','Acabadora - Trato','Acabadora - TRATTO / FELK','Acabadora - FELK','FELC','FELK MANUSEIO LTDA','FELK Prestação de Serviços de Manuseio em Embalagens','TRATTO MANUSEIO LTDA','FELK / TRATTO BARUERI'])
   assert.equal(c.pgV2Destino_(d),'TRATTO',d);
 for(const d of ['HR','HR ACABAMENTOS','Acabadora - HR ACABAMENTOS'])
   assert.equal(c.pgV2Destino_(d),'HR',d);
 for(const d of ['Barueri','Barueri - SP','Acabadora','Acabadora - TRATTO OUTRA CIDADE','Acabadora - OUTRA HR ACABAMENTOS','Gráfica - TRIAPACK','CD FOR'])
   assert.ok(!['TRATTO','HR'].includes(c.pgV2Destino_(d)),d);
 // A normalização legada V1 não é alterada.
 assert.equal(c.pgCanonFornecedorTratto_('Acabadora - TRATTO BARUERI'),'Acabadora - TRATTO BARUERI');
});

test('V2 acabadora: TP não confirmado continua zero; parcial é rateada por rota sem duplicar kits',()=>{
 const p=(kit,q,cd='TRATTO')=>({...pcp('S',q,cd,''),GRAFICA_FINAL:'RICARGRAF',MARCA_FINAL:'COC',KIT:kit,'CARACTERÍSTICA DA SOLICITAÇÃO':'MATERIAL ACABADORA'});
 const l1=p('K1',50),l2=p('K2',50),outro=p('K1',50,'CD JDI');
 const row=(map,q,scan,d)=>{const v=ricRow(map,'S',q,scan,d,'S',1,q,'1');v[2]='COC';return v;};
 const rows=[row('MP-A',70,'a','Acabadora - TRATTO BARUERI'),row('MP-B',30,'b','Acabadora - Trato'),row('MP-ERRADO',999,'c','Acabadora')];
 const tp=c.pgV2IndexarTransportes_([{map:'MP-A',pick:'08/12/2026',delivery:'09/12/2026',confirmacaoColeta:'SIM'},{map:'MP-B',pick:'08/12/2026',confirmacaoColeta:'NÃO'},{map:'MP-ERRADO',pick:'08/12/2026',confirmacaoColeta:'SIM'}],today);
 const a=c.pgV2EventosApp_([hp,...rows],[l1,l2,outro],tp);
 assert.equal(a.auditoria.volumeVinculado,100);
 assert.equal(a.auditoria.volumeSemCorrespondencia,999);
 assert.equal(l1['TIRAGEM COLETADA'],50);
 assert.equal(l2['TIRAGEM COLETADA'],20);
 assert.equal(l2['STATUS COLETA'],'Coletado a menos');
 assert.equal(l2['TIRAGEM AGENDADA'],30);
 assert.equal(outro['TIRAGEM COLETADA'],0);
});


test('Normalização de gráficas na V2 converge grafias e nomes de cadastro sem trocar empresas',()=>{
 const aliases={
  'SAO FRANCISCO':['São Francisco','SÃO FRANCISCO','  sao   francisco ','SÃO FRANCISCO GRÁFICA'],
  'TRATTO':['FELK','FELC','Tratto','Trato','TRATTO MANUSEIO LTDA','FELK MANUSEIO LTDA','TRATTO BARUERI','FELK / TRATTO BARUERI'],
  'HR':['HR','HR ACABAMENTOS'],
  'ATHOS':['ATHOS','ATHOS OSASCO','ATHOS - OSASCO'],
  'LOGPRINT':['Logprint','LOG PRINT','LOGPRINT VINHEDO'],
  'MAXI':['MAXI','MAXI GRÁFICA','MAXIGRAFICA'],
  'PIFFER':['Piffer','PIFFERPRINT','PITFER'],
  'STAR 7':['STAR7','STAR 7','STAR-7'],
  'CASA DA GRAFICA':['CASA DA GRÁFICA','CASADAGRAFICA','CDG'],
  'ANTILHAS':['ANTIHAS','ANTILHAS'],
  'EMBALARTE':['EMBALART','EMBALARTE']
 };
 for(const [canon,nomes] of Object.entries(aliases))for(const nome of nomes)
  assert.equal(c.pgV2Grafica_(nome),canon,nome);
 for(const nome of ['SAO FRANCISCO OUTRA','RICARGRAF','MARGRAF','LOGPRINT OUTRA','TRATTO OUTRA','BARUERI','ACABADORA','Gráfica - TRATTO'])
  assert.ok(!Object.keys(aliases).includes(c.pgV2Grafica_(nome)),nome);
 const p={...pcp('X',50,'TRATTO',''),GRAFICA_FINAL:'SÃO FRANCISCO',MARCA_FINAL:'SAS'};
 const item=r('MP-SF','X',40,'SF','Acabadora - FELK');item[5]='SAO FRANCISCO GRAFICA';
 c.pgV2EventosApp_([h,item],[p],{'MP-SF':{coleta:'2026-12-08'}});
 assert.equal(p['TIRAGEM COLETADA'],40);
 assert.equal(p['STATUS COLETA'],'Coletado a menos');
 // HR e São Francisco são empresas distintas mesmo em triangulação.
 assert.notEqual(c.pgV2Grafica_('HR ACABAMENTOS'),c.pgV2Grafica_('São Francisco'));
});
