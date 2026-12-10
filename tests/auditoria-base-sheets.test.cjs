const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const root=path.join(__dirname,'..');
const srv=fs.readFileSync(path.join(root,'SalvaJson.js'),'utf8').split('// Auditoria nativa:')[1];
const backendJs='// Auditoria nativa:'+srv;
const ui=fs.readFileSync(path.join(root,'AuditoriaPortalSheets.html'),'utf8');
const iso='2026-12-09T17:01:00.000Z';
const normalize=v=>String(v||'').toUpperCase();
const parseXml=xml=>{
  const asJson=execFileSync('python3',['-c',[
    'import sys,json,xml.etree.ElementTree as E',
    'def tree(e): return [e.tag,e.attrib,e.text or "",[tree(x) for x in e]]',
    'print(json.dumps(tree(E.fromstring(sys.stdin.read()))))'
  ].join('\n')],{input:xml,encoding:'utf8'});
  return {getRootElement:()=>node(JSON.parse(asJson))};
};
const node=(r)=>({
  getNamespace:()=>({getURI:()=>r[0].split('}')[0].slice(1)}),
  getName:()=>r[0].split('}').at(-1),
  getAttribute:n=>r[1][n]===undefined?null:{getValue:()=>r[1][n]},
  getChildren:(k,n)=>r[3].filter(x=>x[0]==='{'+n+'}'+k).map(node),
  getChild:(k,n)=>{const x=r[3].find(x=>x[0]==='{'+n+'}'+k);return x?node(x):null;},
  getChildText:(k,n)=>r[3].find(x=>x[0]==='{'+n+'}'+k)?.[2]||''
});
const nfe=(nf=414141,opts={})=>{
  const cnpj='66079609000106';
  const base='352607'+cnpj+'55006'+String(nf).padStart(9,'0')+'126939755';
  const m=[...base].reverse().reduce((s,n,i)=>s+Number(n)*(i%8+2),0);
  let d=11-m%11;d=d>=10?0:d;
  const k=base+d;
  const p=(id,c,desc,q)=>'<det nItem="'+id+'"><prod><cProd>'+c+'</cProd><xProd>'+desc+'</xProd><qCom>'+q+'</qCom></prod></det>';
  const dados='<NFe><infNFe Id="NFe'+k+'"><ide><nNF>'+nf+'</nNF><finNFe>'+(opts.fin||1)+'</finNFe><tpNF>1</tpNF></ide>'+
    '<emit><CNPJ>'+cnpj+'</CNPJ></emit><dest><enderDest><xMun>'+(opts.destino||'Jundiaí')+'</xMun></enderDest></dest>'+
    p(1,'INTERNO','LIVRO SKU-27',25)+p(2,'SKU-28','OUTRO',99)+'</infNFe></NFe>';
  return {k,xml:'<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe">'+dados+
    '<protNFe><infProt><chNFe>'+k+'</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>'};
};
const app=()=>{
  const props=new Map(), requests=[], grants=[], sheetCreates=[];
  const user={email:'leonardo.pereira@arcoeducacao.com.br'}, owner='editor@arcoeducacao.com.br';
  const perm=[{type:'user',role:'owner',emailAddress:owner}];
  const propsService={getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v)};
  const noop={tryLock:()=>true,releaseLock:()=>{}};
  const vals={batchGet(id,q){return {valueRanges:q.ranges.map(x=>({values:[['DATA ATUALIZAÇÃO','ENV ARQUIVO PLAN','Coleta_TP']]}))};}};
  const c=vm.createContext({
    console,TextEncoder,setTimeout,clearTimeout,XmlService:{parse:parseXml,getNamespace:s=>s},
    Utilities:{formatDate:()=> '2026-12-09 1700',getUuid:()=> 'private-token',
      DigestAlgorithm:{SHA_256:'SHA-256'},computeDigest:(_,s)=>crypto.createHash('sha256').update(s).digest(),base64EncodeWebSafe:b=>b.toString('base64url')},
    Session:{getActiveUser:()=>({getEmail:()=>user.email})},
    LockService:{getUserLock:()=>noop}, PropertiesService:{getScriptProperties:()=>propsService},
    PG_V2_FONTES_DIRETAS_:{pcp:{id:'p',aba:'CONSOLIDADO',cabecalho:2},acab:{id:'a',aba:'Consolidado',cabecalho:1}},
    PG_ARQUIVO_PCPS:'v1',pgV2Grafica_:normalize,getDadosDashboardIndice:()=>JSON.stringify({geradoEm:iso,registros:13859}),
    Sheets:{Spreadsheets:{Values:vals,create:s=>{sheetCreates.push(s);return {spreadsheetId:'ID_PRIVADO'};},get:()=>({sheets:[{data:[{startRow:14000,rowData:[{values:[{note:'SKU: TESTE'}]}]}]}]}),batchUpdate:(x,id)=>requests.push([x,id])}},
    Drive:{Permissions:{
      list:()=>({permissions:[...perm]}),create:(p,id,o)=>{grants.push([p,id,o]);perm.push(p);}
    }},
    window:{}
  });
  vm.runInContext(backendJs,c);
  for(const [,s] of ui.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))vm.runInContext(s,c);
  return {c,requests,grants,sheetCreates,perm,user,vals};
};
const plain=x=>JSON.parse(JSON.stringify(x));

test('NF-e usa qCom do próprio det, SKU exato em cProd ou final de xProd e CD correto',()=>{
  const {c}=app(), n=nfe(), doc=c.pgAudLerXml_(n.xml);
  assert.equal(doc.chave,n.k);
  const find=(sku,destino='JUNDIAI')=>plain(c.pgAudNotaMapeada_({nf:'414141',sku,destino},[doc,doc],new Set()));
  assert.deepEqual(find('SKU-27'),[[n.k,'1',25]]);
  assert.deepEqual(find('SKU-28'),[[n.k,'2',99]]);
  assert.deepEqual(find('KU-27'),[]);
  assert.equal(c.pgAudItemXmlConfere_({cProd:'COMPONENTE',descricao:'LIVRO -NUMERO DO KIT:KIT-27'},'KIT-27'),false);
  assert.deepEqual(find('SKU-27','ITAITINGA'),[]);
  assert.deepEqual(plain(c.pgAudNotaMapeada_({nf:'414141',sku:'SKU-27',destino:'JUNDIAI'},[doc],new Set([n.k]))),[]);
  assert.equal(c.pgAudLerXml_(nfe(414141,{fin:4}).xml),null);
  assert.equal(c.pgAudLerXml_('<!DOCTYPE ent [<!ENTITY x SYSTEM "test">]>'+n.xml),null);
});
test('lê S pelo mapa em D, rejeita JSON truncado, não retorna XML nem chave fiscal',()=>{
  const {c,vals}=app(), doc=nfe();
  const dado=Array(16).fill('');dado[0]='MP-123';dado[3]='LOGPRINT';dado[15]=JSON.stringify([{numero:'414141',xmlNF:doc.xml}]);
  vals.batchGet=(id,q)=>{
    if(q.ranges[0].includes('D1:D'))return {valueRanges:[{values:[['mapa_code'],['MP-123'],['MP-FALHA']]},{values:[['nfs']]}]};
    const x=[...dado];x[0]='MP-FALHA';x[15]='[{"xmlNF":"INCOMPLETO';
    return {valueRanges:[{values:[dado]},{values:[x]}]};
  };
  const retorno=plain(c.pgAudFiscalPortal(iso,[['MP-123','414141','SKU-27','CD JDI','LOGPRINT'],['MP-FALHA','','SKU-27','CD JDI','LOGPRINT']]));
  assert.equal(retorno[0].notas[0].itens[0][1],25);
  assert.ok(!JSON.stringify(retorno).includes(doc.k));
  assert.deepEqual(retorno[1],{notas:[],incerta:true});
});

function configure(c){
 const w=c.window;
 w.pgIdentidadeOperacionalTPLinha=l=>({partes:[l.MARCA_FINAL,l.GRAFICA_FINAL,l.SKU,l.CD_MAPA],envio:l.ENVIO,acabadora:false,fonte:'PCP'});
 w.pgEhDestinoAcabadora=l=>l.CD_MAPA==='KN';
 w.pgValorFiltroProducao=(l,c)=>c==='Gráfica'?l.GRAFICA_FINAL:l.CD_MAPA;
 w.pgVolumesColetaUnificadosV37=()=>({});
 return w.pgAuditoriaBaseMotor;
}
const pcp=(v={})=>({SKU:'SKU-27',KIT:'KIT-27',MARCA_FINAL:'SAS',GRAFICA_FINAL:'LOGPRINT',CD_MAPA:'CD JDI',
 ENVIO:'V1',TIRAGEM:25,_PG_TP_LINHA:105,'ENV ARQUIVO PLAN':'2026-10-03',...v});
const evt=(v={})=>({codigoMapa:'MP-123',linhaMapa:301,marca:'SAS',grafica:'LOGPRINT',sku:'SKU-27',
 destino:'CD JDI',kit:'KIT-27',envio:'V1',nfVenda:'414141',volumeSolicitado:25,volumeColetado:0,...v});
const hoje='2026-12-09';

test('status por qCom, não pelo mapa: mais/menos/OK, previsão não vira coleta e sem NF tem célula vazia',()=>{
 const {c}=app(), m=configure(c), headers=['ENV ARQUIVO PLAN','APV BONECO REAL'];
 for(const [q,col,status] of [[25,false,'Mapa ok'],[24,false,'Mapa solicitado a menos'],[26,false,'Mapa solicitado a mais'],
   [25,true,'Coleta ok'],[24,true,'Coletado a menos'],[26,true,'Coletado a mais']]){
   const r=m.agrupar([pcp()],{__linhasFisicas:[evt(col?{coletaTP:hoje,volumeColetado:25}:{coletaTP:'2026-12-10'})]},hoje,headers);
   const k=m.lotesFiscais(r)[0];
   m.conferirTransportes(r,['MP-123'],[[col?hoje:'','']]);
   m.preencherLote(k,[{notas:[{nf:'414141',itens:[['hash',q]]}]}]);
   const x=m.finalizarLinhas(r).rows[0];
   assert.equal(x[8],q);assert.equal(x[9],status);assert.equal(x[10],col?m.serial(hoje):'');
   assert.equal(x[4],m.serial('2026-10-03'));assert.equal(x[5],'');
 }
 const r=m.agrupar([pcp()],{__linhasFisicas:[evt({nfVenda:''})]},hoje,headers);
 m.preencherLote(m.lotesFiscais(r)[0],[{notas:[],incerta:false}]);
 const n=m.finalizarLinhas(r).rows[0];
 assert.equal(n[7],''); assert.equal(n[8],''); assert.equal(n[9],'Mapa sem NF');
});
test('NF legítima encontrada por XML mesmo se mapa não carregou NF; sem coleta total não infere volume',()=>{
 const {c}=app(), m=configure(c), r=m.agrupar([pcp()],{__linhasFisicas:[evt({nfVenda:'',coletaTP:hoje,volumeColetado:8})]},hoje,[]);
 m.conferirTransportes(r,['MP-123'],[[hoje,'']]);
 m.preencherLote(m.lotesFiscais(r)[0],[{notas:[{nf:'414141',itens:[['A',25]]}],incerta:true}]);
 assert.deepEqual(plain(m.finalizarLinhas(r).rows[0].slice(4,8)),['MP-123','414141',25,'']);
});
test('não mistura destino, lote ambíguo, V2 sem OP ou mesmo det de NF em dois mapas',()=>{
 const {c}=app(), m=configure(c);
 const v2=pcp({ENVIO:'V2',_PG_V2_MAPA_VINCULO_VALIDADO:false});
 const r=m.agrupar([pcp(),pcp({_PG_TP_LINHA:106}),v2],{__linhasFisicas:[evt(),evt({codigoMapa:'MP-V2',envio:'V2',_PG_V2_APP:true}),evt({destino:'CD FOR'})]},hoje,[]);
 assert.equal(m.lotesFiscais(r).length,0);
 assert.equal(m.finalizarLinhas(r).rows.every(x=>!x[4]),true);
 const r2=m.agrupar([pcp()],{__linhasFisicas:[evt(),evt({codigoMapa:'MP-567',linhaMapa:302})]},hoje,[]);
 m.preencherLote(m.lotesFiscais(r2)[0],[{notas:[{nf:'414141',itens:[['A',25]]}]},{notas:[{nf:'414141',itens:[['A',25]]}]}]);
 assert.equal(m.finalizarLinhas(r2).rows.every(x=>x[6]===''&&x[7]===''),true);
});
test('14 mil registros em lotes idempotentes, só libera após fechar, acesso apenas à conta solicitante',()=>{
  const {c,requests,grants,sheetCreates,user}=app();
  const datas=['DATA ATUALIZAÇÃO','ENV ARQUIVO PLAN','ENV ARQUIVO REAL','REC BONECO PLAN','REC BONECO REAL',
    'APV BONECO PLAN','APV BONECO REAL','Impressão Inicio (re) plan','Impressão Final Real.',
    'COLETA/INTERNALIZAÇÃO FIM BASELINE','META DE ENTREGA NO CD','Recebimento de material final real',
    'OC FIM BASELINE','Validação de Custo Final Real'];
  const j=c.pgAudIniciarSheets(iso,13859,'abcdefghijklmnop',datas,14000,13830);
  const cols=4+datas.length+6;
  const row=Array(cols+1).fill('');row[0]='=HYPERLINK("unsafe")';row[cols]='SKU: TESTE';
  assert.throws(()=>c.pgAudFinalizarSheets(j.token),/não terminou/);
  assert.equal(grants.length,0);
  let lote=Array(250).fill(row);
  assert.equal(c.pgAudEscreverSheets(j.token,0,lote),250);
  assert.equal(c.pgAudEscreverSheets(j.token,0,lote),250);
  assert.throws(()=>c.pgAudEscreverSheets(j.token,1000,lote),/Ordem/);
  assert.equal(requests[1][0].requests[0].updateCells.rows[0].values[0].userEnteredValue.stringValue,row[0]);
  assert.equal(requests[1][0].requests[0].updateCells.rows[0].values[0].userEnteredValue.formulaValue,undefined);
  user.email='outro@arcoeducacao.com.br';
  assert.throws(()=>c.pgAudEscreverSheets(j.token,250,lote),/não pertence/);
  user.email='leonardo.pereira@arcoeducacao.com.br';
  for(let i=250;i<14000;i+=250)assert.equal(c.pgAudEscreverSheets(j.token,i,lote),i+250);
  assert.equal(requests.length,57);
  assert.equal(c.pgAudFinalizarSheets(j.token).linhas,14000);
  assert.equal(c.pgAudFinalizarSheets(j.token).linhas,14000);
  assert.equal(grants.length,1);assert.equal(grants[0][2].sendNotificationEmail,false);
  assert.equal(grants[0][0].emailAddress,user.email);
  assert.equal(sheetCreates[0].sheets[0].properties.gridProperties.columnCount,cols);
});
test('o botão global gera Sheets, as demais funções XLSX não são substituídas',()=>{
 const index=fs.readFileSync(path.join(root,'Index.html'),'utf8');
 assert.match(index,/onclick="pgGerarAuditoriaPortalSheets\(this\)"/);
 assert.match(index,/id="pgAuditoriaSheetsStatus"/);
 assert.doesNotMatch(index,/Baixar auditoria XLSX/);
});

test('não consulta XML para centenas de mapas que só têm referência',()=>{
  const {c}=app(),m=configure(c);
  const r=m.agrupar([pcp()],{__linhasFisicas:[evt({nfVenda:''})]},hoje,[]);
  assert.equal(m.lotesFiscais(r,new Map([['MP-123',false]])).length,0);
  const x=m.finalizarLinhas(r).rows[0];assert.equal(x[6],'');assert.equal(x[7],'');
});

test('cancelamento registrado em outro bloqueio fiscal não vira quantidade',()=>{
  const {c}=app(),m=configure(c), r=m.agrupar([pcp()],{__linhasFisicas:[evt()]},hoje,[]);
  m.preencherLote(m.lotesFiscais(r)[0],[{notas:[{nf:'414141',itens:[['item',25,'nota']] }]}],new Set(['nota']));
  assert.equal(m.finalizarLinhas(r).rows[0][6],'');
});

test('inventário lê apenas até o último mapa, cobre todas as linhas uma vez e preserva cancelamento fora da exportação',()=>{
 const {c,vals}=app(), m=configure(c), doc=nfe();
 const scan=m.particoesInventario(19203);
 assert.equal(scan.length,26);
 assert.deepEqual(plain(scan[0]),[2,769]);
 assert.equal(scan.at(-1)[1],19203);
 for(let i=1;i<scan.length;i++)assert.equal(scan[i][0],scan[i-1][1]+1);
 let acessos=0;
 vals.batchGet=(id,q)=>{
   acessos++;
   if(q.ranges[0].endsWith('D1:D'))return {valueRanges:[{values:[['mapa_code'],['MP-123'],[],['MP-FORA']]},{values:[['nfs']]}]};
   assert.deepEqual(plain(q.ranges),["'output_records'!D2:D4","'output_records'!S2:S4"]);
   return {valueRanges:[{values:[['MP-123'],[],['MP-FORA']]},{values:[[],[],[JSON.stringify([{status:'CANCELADA',xmlNF:doc.xml}])]]}]};
 };
 assert.equal(c.pgAudPlanoInventario(iso),4);
 const result=plain(c.pgAudInventarioFiscal(iso,2,4));
 assert.deepEqual(result.mapas,[['MP-FORA',true]]);
 assert.equal(result.canceladas[0],c.pgAudHash_(doc.k));
 assert.equal(result.fim,4);
 assert.equal(acessos,2);
 assert.throws(()=>c.pgAudInventarioFiscal(iso,2,770),/Posição/);
});
test('gravação em lotes dimensionados reduz chamadas sem descartar linhas ou exceder bytes',()=>{
 const {c}=app(), m=configure(c);
 const rows=Array.from({length:14000},(_,i)=>['LOGPRINT','SAS','JDI','CD',46372,'',25,'SKU: TESTE-'+i]);
 let i=0,calls=0;
 while(i<rows.length){
   const chunk=m.loteGravacao(rows,i);
   assert.equal(chunk[0],rows[i]);assert.equal(chunk.at(-1),rows[i+chunk.length-1]);
   assert.ok(Buffer.byteLength(JSON.stringify(chunk))<=720000);
   i+=chunk.length;calls++;
 }
 assert.equal(calls,10);
 const heavy=Array.from({length:1500},()=>['á'.repeat(900)]);
 const block=m.loteGravacao(heavy,0);
 assert.ok(block.length<600&&block.length>1);
 assert.ok(Buffer.byteLength(JSON.stringify(block))<=720000);
});
test('servidor grava 1.500 linhas por chamada e mantém reenvio idempotente',()=>{
 const {c,requests}=app();
 const datas=Array.from({length:14},(_,i)=>'DATA Etapa '+i);
 const job=c.pgAudIniciarSheets(iso,13859,'abcdefghijklmnop',datas,14000,13830);
 const rows=Array(1500).fill([...Array(24).fill(''),'SKU: TESTE']);
 assert.equal(c.pgAudEscreverSheets(job.token,0,rows),1500);
 assert.equal(c.pgAudEscreverSheets(job.token,0,rows),1500);
 assert.equal(requests.length,2);
 assert.equal(requests[1][0].requests[0].updateCells.rows.length,1500);
 assert.throws(()=>c.pgAudEscreverSheets(job.token,1500,[...rows,rows[0]]),/fora do limite/);
});

test('clique completo agenda leituras em paralelo, grava 14 mil linhas em dez lotes e só então abre o link',async()=>{
 const {c}=app();configure(c);const w=c.window;
 c.dtHojeISO=hoje;
 w.PG_DASHBOARD_INDICE={geradoEm:iso,registros:14000}; w.PG_DASHBOARD_TOTAL_COMPLETO=true;
 w.dadosGlobais=Array.from({length:14000},(_,i)=>pcp({_PG_TP_LINHA:i+3,SKU:i===0?'SKU-27':'SKU-'+(i+100)}));
 w.dadosTotalCanonico=w.dadosGlobais.slice();
 w.pgCarregarMapaTPCache=async()=>({__linhasFisicas:[evt()]});
 w.pgStatusMapaTP=()=>({disponivel:true});
 let lendo=0,pico=0,leu=0,gravou=0,escritas=0;const aviso={appendChild(v){this.link=v;}};
 c.document={getElementById:()=>aviso,createElement:()=>({})};
 const f={
   pgAudCabecalhoPortal:()=>['ENV ARQUIVO PLAN'],
   pgAudTransportesPortal:(_,codigos)=>codigos.map(()=>['','']),
   pgAudPlanoInventario:()=>19203,
   pgAudInventarioFiscal:async(_,inicio,fim)=>{
     lendo++;pico=Math.max(pico,lendo);await new Promise(r=>setTimeout(r,1));lendo--;leu++;
     return {inicio,fim,mapas:[],canceladas:[]};
   },
   pgAudIniciarSheets:(_g,_t,_n,_d,n,_p)=>{assert.equal(n,14000);return {token:'job',proximo:0};},
   pgAudEscreverSheets:(_t,pos,rows)=>{assert.equal(pos,gravou);escritas++;gravou+=rows.length;return gravou;},
   pgAudFinalizarSheets:()=>{assert.equal(gravou,14000);return {url:'https://docs.google.com/spreadsheets/d/AUDIT_TEST/edit',linhas:gravou};}
 };
 c.google={script:{run:{withSuccessHandler(ok){return {withFailureHandler(bad){return new Proxy({},{
   get:(_o,k)=>(...args)=>Promise.resolve().then(()=>f[k](...args)).then(ok,bad)
 });}};}}}};
 const botao={disabled:false,textContent:'Gerar base no Sheets'};
 await w.pgGerarAuditoriaPortalSheets(botao);
 assert.equal(leu,26);assert.equal(pico,4);assert.equal(escritas,10);
 assert.equal(aviso.link?.href,'https://docs.google.com/spreadsheets/d/AUDIT_TEST/edit');
 assert.equal(botao.disabled,false);
});

test('exportação segue o recorte canônico na ordem da tela, omite V2 e demais excluídos e não exporta recorte vazio',async()=>{
 const {c}=app();configure(c);const w=c.window;
 c.dtHojeISO=hoje;
 const v2=pcp({SKU:'FORA-V2',ENVIO:'V2',GRAFICA_FINAL:'GRAFICA V2'});
 const outroCD=pcp({SKU:'FORA-CD',CD_MAPA:'CD FOR'});
 const outraMarca=pcp({SKU:'FORA-MARCA',MARCA_FINAL:'SAE'});
 const outraGrafica=pcp({SKU:'FORA-GRAFICA',GRAFICA_FINAL:'OUTRA'});
 const v1a=pcp({SKU:'FICA-A'}), v1b=pcp({SKU:'FICA-B'});
 w.dadosGlobais=[v1a,v2,outroCD,outraMarca,outraGrafica,v1b];
 w.dadosTotalCanonico=[v1b,v1a];
 w.PG_DASHBOARD_INDICE={geradoEm:iso,registros:6};w.PG_DASHBOARD_TOTAL_COMPLETO=true;
 w.pgCarregarMapaTPCache=async()=>({__linhasFisicas:[]});w.pgStatusMapaTP=()=>({disponivel:true});
 let escrevi=[],criacoes=0;const aviso={appendChild(v){this.link=v;}};
 c.document={getElementById:()=>aviso,createElement:()=>({})};
 const f={
   pgAudCabecalhoPortal:()=>['ENV ARQUIVO PLAN'],
   pgAudIniciarSheets:(_g,total,_n,_d,n,p)=>{criacoes++;assert.equal(total,6);assert.equal(n,2);assert.equal(p,2);return {token:'id',proximo:0};},
   pgAudEscreverSheets:(_j,pos,rows)=>{assert.equal(pos,0);escrevi=rows;return 2;},
   pgAudFinalizarSheets:()=>({url:'https://docs.google.com/spreadsheets/d/AUDIT_TEST/edit',linhas:2})
 };
 c.google={script:{run:{withSuccessHandler(ok){return {withFailureHandler(bad){return new Proxy({},{
   get:(_o,k)=>(...args)=>Promise.resolve().then(()=>f[k](...args)).then(ok,bad)
 });}};}}}};
 const botao={disabled:false,textContent:'Gerar base no Sheets'};
 await w.pgGerarAuditoriaPortalSheets(botao);
 assert.ok(escrevi[0].at(-1).includes('SKU: FICA-B'));assert.ok(escrevi[1].at(-1).includes('SKU: FICA-A'));
 assert.ok(escrevi.every(l=>!l.at(-1).includes('FORA-')));
 w.dadosTotalCanonico=[];
 await w.pgGerarAuditoriaPortalSheets(botao);
 assert.match(aviso.textContent,/Nenhuma linha corresponde/);assert.equal(criacoes,1);
 delete w.dadosTotalCanonico;
 await w.pgGerarAuditoriaPortalSheets(botao);
 assert.match(aviso.textContent,/aplicar os filtros gerais/);assert.equal(criacoes,1);
});
test('planilha de auditoria não congela linhas, colunas nem insere filtro diferente do portal',()=>{
 const {c,sheetCreates,requests}=app();
 c.pgAudIniciarSheets(iso,13859,'abcdefghijklmnop',Array.from({length:14},(_,i)=>'DATA Etapa '+i),2,2);
 assert.deepEqual(plain(sheetCreates[0].sheets[0].properties.gridProperties),{rowCount:3,columnCount:24});
 assert.ok(!requests[0][0].requests.some(r=>r.setBasicFilter));
});
test('filtro de saída não revalida indevidamente um item fiscal ambíguo que ficou oculto',()=>{
 const {c}=app(),m=configure(c);
 const g=m.agrupar([pcp(),pcp({_PG_TP_LINHA:999,SKU:'SKU-28'})],
   {__linhasFisicas:[evt(),evt({linhaMapa:302,codigoMapa:'MP-124',sku:'SKU-28'})]},hoje,['ENV ARQUIVO PLAN']);
 const lotes=m.lotesFiscais(g);
 m.preencherLote(lotes[0],[{notas:[{nf:'414141',itens:[['DETMESMA',25]]}]},{notas:[{nf:'414141',itens:[['DETMESMA',25]]}]}]);
 const exportado=m.finalizarLinhas(g,[g[0]]);
 assert.equal(exportado.rows.length,1);assert.equal(exportado.rows[0][7],'');assert.equal(exportado.comQuantidade,0);
});
