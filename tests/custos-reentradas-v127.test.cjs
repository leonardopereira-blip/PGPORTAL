const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const model=vm.createContext({});
for(const f of ['ChamadosModelo.js','ChamadosFinanceiro.js','ChamadosPortal.js','CustosReentradasV127.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',f),'utf8'),model,{filename:f});
const it={brand:'SAS',printer:'RONA',sku:'SKU1',qty:100};
const seed=[{...it,n:1000,amount:200,origin:'base.xlsx',sourceRow:2}];
const match={...it,n:1001,amount:350,confirmed:true,origin:'nova.xlsx',sourceRow:6};
const t=(n,ext={})=>({n,cat:'REENTRADA',edition:'V1-27-SAS-REENTRADA',shipment:'V1',items:[it],...ext});
const ref=()=>({unitValue:3});
const facts=r=>[r.real,r.estimate,r.total,r.validatedCalls,r.estimatedCalls,r.pendingCalls];
test('classificação e edição inequívocas no chamado',()=>{
 for(const x of [t(1001,{cat:'SPOT'}),t(1001,{legacy:true}),t(1001,{status:'Cancelado'}),t(1001,{edition:'V2-27'}),t(1001,{edition:'V1-2026'}),t(1001,{edition:'V1-270'}),t(1001,{shipment:'V2'})])assert.equal(model.pgR27Scope_(x),false);
 assert.equal(model.pgR27Scope_(t(1001)),true);
});
test('uma validação substitui a estimativa, cópias não somam',()=>{
 const before=model.pgR27Compose_(seed,[],[t(1000),t(1001)],ref);
 assert.deepEqual(facts(before),[20000,30000,50000,1,1,0]);
 const after=model.pgR27Compose_(seed,[match,{...match,origin:'cópia.xlsx'}],[t(1000),t(1001)],ref);
 assert.deepEqual(facts(after),[55000,0,55000,2,0,0]);
});
test('uma divergência de versão ou tiragem fica pendente',()=>{
 for(const arr of [[match,{...match,amount:351}],[{...match,qty:101}]])
   assert.deepEqual(facts(model.pgR27Compose_(seed,arr,[t(1000),t(1001)],ref)),[20000,0,20000,1,0,1]);
});
test('sem custo fechado ou sem referência não recebe zero fictício',()=>{
 const values=model.pgR27Compose_(seed,[],[t(1000),t(1001),t(1002,{steps:{'Validação de custo':{r:'2026-12-03'}}})],()=>null);
 assert.deepEqual(facts(values),[20000,0,20000,1,0,2]);
});
test('validação de outro ciclo ou custo não confirmado nunca vira real',()=>{
 const values=model.pgR27Compose_(seed,[match,{...match,n:1002,confirmed:false}],[t(1001,{edition:'V2-27'}),t(1002)],ref);
 assert.deepEqual(facts(values),[20000,30000,50000,1,1,0]);
});
test('saldo de chamado já validado é sinalizado, não projetado por cima',()=>{
 const values=model.pgR27Compose_(seed,[],[t(1000,{items:[it,{...it,sku:'SKU2'}]})],ref);
 assert.deepEqual(facts(values),[20000,0,20000,1,0,1]);
});
test('exportação exige usuário ativo e geração íntegra',()=>{
 model.Session={getActiveUser:()=>({getEmail:()=>''}),getEffectiveUser:()=>({getEmail:()=> 'administrador@example.test'})};
 assert.equal(model.getResumoReentradasV127().allowed,false);
 assert.throws(()=>model.extrairReentradasV127Xlsx('38b7fbf9-a22b-47e7-b1ca-39c072143af0'),/Acesso negado/);
});
test('se o XLSX não mudou, entrega a versão original byte a byte',()=>{
 const blob={test:true};assert.equal(model.pgR27AppendXlsx_(blob,[]),blob);
});
test('marca vazia do arquivo aprovado não gera segundo custo para o mesmo SKU',()=>{
 const approved=[{...seed[0],brand:undefined}];
 const x=model.pgR27Compose_(approved,[{...match,n:1000}],[t(1000)],ref);
 assert.deepEqual(facts(x),[20000,0,20000,1,0,0]);
});
test('arquivo da pasta só entra quando ciclo, chamado, gráfica, SKU, CD, tiragem e preço fecham com o Controle aprovado',()=>{
 const c=vm.createContext({PASTA_CACHE_ID:'teste',DriveApp:{getFolderById:()=>({getFilesByName:()=>({hasNext:()=>false}),createFile(){}})},MimeType:{PLAIN_TEXT:'text/plain'}});
 for(const f of ['ChamadosModelo.js','ChamadosFinanceiro.js','ChamadosPortal.js','CustosReentradasV127.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',f),'utf8'),c,{filename:f});
 const f={n:'1001',printer:'RONA',id:'arquivo',name:'Chamado 1001.xlsx',modifiedTime:'2026-12-11T00:00:00Z',validado:false};
 c.pgChCalcMetadados_=()=>[f];
 c.pgR27PastaPrivada_=()=>c.DriveApp.getFolderById('teste');
 c.pgR27LerCalc_=()=>[{row:6,brand:'SAS',sku:'SKU1',qty:100,amount:350,cells:{}}];
 const tickets=new Map([['ticket',t(1001,{items:[{...it,cd:'CJUN'}]})]]);
 const valid={lot:'1001',lotId:'teste1001',type:'Reentrada',cycle:'V1-27',brand:'SAS',printer:'RONA',sku:'SKU1',cd:'CJUN',status:'Concluído',end:'2026-12-11',qty:'100',value:'350,00'};
 const run=x=>c.pgR27Validadas_({cost:[x]},tickets,seed);
 assert.equal(run(valid).rows.length,1);
 for(const patch of [{cycle:'V2-27'},{cd:'CITA'},{qty:'90'},{value:'450,00'},{status:'Em validação'}]){
   assert.equal(run({...valid,...patch}).rows.length,0);
 }
});

test('Central mostra a base conferida enquanto as projeções ainda não foram publicadas',async()=>{
 const c=vm.createContext({console});
 for(const f of ['ChamadosModelo.js','ChamadosFinanceiro.js','ChamadosPortal.js','CustosReentradasV127.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',f),'utf8'),c,{filename:f});
 c.Session={getActiveUser:()=>({getEmail:()=> 'leonardo.pereira@arcoeducacao.com.br'}),getEffectiveUser:()=>({getEmail:()=>''})};
 c.pgR27PublicData_=()=>null;c.pgChSnapshot_=()=>({rows:[]});c.pgChLerFonte_=()=>({rows:[{}]});
 const bytes=[1,2,3], initial={getBytes:()=>bytes};
 c.pgR27Modelo_=()=>initial;c.pgR27Basico_=()=>({rows:seed});
 c.Utilities={base64Encode:x=>Buffer.from(x).toString('base64')};
 const summary=c.getResumoReentradasV127();
 assert.deepEqual([summary.real,summary.estimate,summary.total,summary.initial],[20000,0,20000,true]);
 assert.equal(c.extrairReentradasV127Xlsx(summary.gen).data,'AQID');
 const html=fs.readFileSync(path.join(__dirname,'..','abaCentralChamados.html'),'utf8');
 assert.ok(html.indexOf('id="ch-kpis"')<html.indexOf('id="ch-r27-cost-panel"'));
 assert.ok(html.indexOf('id="ch-r27-cost-panel"')<html.indexOf('async function chR27CostCard'));
 const render=html.slice(html.indexOf('function render(){'),html.indexOf('const priorityRows=chPrioritySummary(rows);'));
 assert.ok(render.includes('chR27CostCard(rows,filtered);'));
 const btn={addEventListener(){}},notice={};
 const host={dataset:{},hidden:true,isConnected:true,querySelector:s=>s==='button'?btn:notice,querySelectorAll:()=>[]},legacy={hidden:false};
 Object.assign(c,{el:id=>id==='r27-cost-panel'?host:legacy,state:{data:{gen:'teste',rows:summary.byCall.map(r=>({n:r.n,id:'SPG-'+r.n,cat:'REENTRADA',shipment:'V1'}))}},chOKRMoney:{format:String},
   num:String,esc:String,table:(_h,r)=>JSON.stringify(r),rpc:async()=>summary});
 vm.runInContext(html.slice(html.indexOf('const chR27Money='),html.indexOf('  function renderOKR()')),c);
 await c.chR27CostCard(c.state.data.rows);
 assert.equal(host.hidden,false);
 assert.equal(legacy.hidden,true);
 assert.match(host.innerHTML,/Custos por chamado/);
 await c.chR27CostCard(c.state.data.rows.slice(0,1),true);
 assert.match(host.innerHTML,/Custos por chamado \(1\)/);
 assert.match(host.innerHTML,/Custo real[\s\S]*Estimativa<\/small><b>—<\/b>[\s\S]*Total/);
});
test('abre uma cópia ZIP, preserva bytes do XLSX e aceita prefixo no caminho do XML',()=>{
 const c=vm.createContext({});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'..','CustosReentradasV127.js'),'utf8'),c);
 const bytes=[80,75,3,4], blob={getBytes:()=>bytes}, part={getName:()=>'/xl/workbook.xml',getDataAsString:()=>'<workbook/>'};
 c.Utilities={
   newBlob(data,type,name){assert.equal(data,bytes);assert.equal(type,'application/zip');assert.match(name,/\.zip$/);return {data,type};},
   unzip(x){assert.equal(x.type,'application/zip');return [part];}
 };
 assert.equal(c.pgR27Xml_(c.pgR27Zip_(blob),'xl/workbook.xml'),'<workbook/>');
 assert.deepEqual(blob.getBytes(),bytes);
 c.Utilities.unzip=()=>{throw Error('Invalid argument');};
 assert.throws(()=>c.pgR27Zip_(blob),e=>e.pgR27Code==='BASE_ZIP');
});
test('tenta a busca alternativa, não confia apenas em nome nem abre versão divergente',()=>{
 const c=vm.createContext({});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'..','CustosReentradasV127.js'),'utf8'),c);
 const wanted=vm.runInContext('PG_R27_HASH',c), old={hash:'divergente'}, approved={hash:wanted};
 const file=(id,b)=>({getId:()=>id,isTrashed:()=>false,getSize:()=>1234,getBlob:()=>b});
 c.PropertiesService={getScriptProperties:()=>({getProperty:()=>null})};
 c.pgR27Hash_=b=>b.hash;
 c.DriveApp={getFilesByName:()=>{let has=true;return {hasNext:()=>has,next:()=>{has=false;return file('old',old);}}},getFileById:()=>file('approved',approved)};
 c.Drive={Files:{list:opts=>{assert.ok(opts.includeItemsFromAllDrives);return {files:[{id:'approved'}]};}}};
 assert.equal(c.pgR27Modelo_(),approved);
 c.Drive.Files.list=()=>({files:[]});
 assert.throws(()=>c.pgR27Modelo_(),e=>e.pgR27Code==='BASE_DIVERGENTE');
});
test('reaproveita estimativas publicadas sem misturar ciclos, validações e quantidades',()=>{
 const route={...it,cd:'CJUN'};
 const raw=n=>t(n,{...route,qty:'100',kit:'KIT'+n});
 const row=(n,extra={})=>({n,cat:'REENTRADA',ocValues:[{...route,qty:100,key:'origem|'+n,source:'Estimativa · SKU',estimated:true,centavos:33000,...extra}]});
 const snap={rows:[row(1000),row(1001),row(1002),row(1003,{qty:90}),row(1004),row(1005),row(1006),row(1007),row(1008,{estimated:false})]};
 const spg=[raw(1000),raw(1001),{...raw(1002),edition:'V2-27'},raw(1003), {...raw(1004),cost:'2026-12-11'},raw(1005), {...raw(1006),status:'Cancelado'}, raw(1007), raw(1008)];
 const result=model.pgR27ProjecoesExistentes_(snap,spg,seed,[{lot:1007,type:'Reentrada',cycle:'V1-27',status:'Validada'}]);
 assert.equal(result.cents,66000);
 assert.equal(result.estimatedCalls,2);
 assert.equal(result.pendingCalls,4);
});
test('snapshot financeiro é publicado mesmo que o resumo geral não possa ser trocado',()=>{
 const c=vm.createContext({console});
 for(const f of ['ChamadosPortal.js','CustosReentradasV127.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',f),'utf8'),c,{filename:f});
 const props=new Map([['PG_CH_JSON_LEASE_V2',JSON.stringify({token:'autor',until:Date.now()+60e3})]]);
 c.PropertiesService={getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})};
 const data={values:{real:10000,estimate:20000,total:30000},added:[]};
 c.pgR27PastaPrivada_=()=>({});
 c.pgChJsonWrite_=()=>({id:'arquivo-privado'});
 c.pgChJsonRead_=()=>data;
 c.pgR27Salvar_({gen:'nova',now:new Date().toISOString()},data,'autor');
 assert.equal(c.pgR27PublicData_().values.total,30000);
 assert.ok(!props.has('PG_CH_JSON_GENERATIONS_V2'));
});
test('uma gráfica ainda não definida não apaga estimativa se SKU, CD e tiragem conferem',()=>{
 const item={...it,printer:'',cd:'CITA'};
 const s=t(1001,{...item,kit:'KIT',qty:100});
 const cost={...item,cd:'CD FOR',source:'Estimativa · Material',estimated:true,key:'estimativa-1001',centavos:30000};
 const current={rows:[{n:1001,cat:'REENTRADA',ocValues:[cost]}]};
 assert.equal(model.pgR27ProjecoesExistentes_(current,[s],seed,[]).cents,30000);
 assert.equal(model.pgR27ProjecoesExistentes_(current,[{...s,printer:'RONA'}],seed,[]).cents,0);
 assert.equal(model.pgR27Compose_(seed,[],[t(1001,{items:[item]})],ref).estimate,30000);
});
test('por chamado fecha até o centavo, sem estimar por cima do custo real',()=>{
 const fractional=[{...seed[0],n:1000,amount:200.005}, {...seed[0],n:1002,amount:400.005,sourceRow:3}];
 const r=model.pgR27Compose_(fractional,[],[t(1000),t(1001),t(1002),t(1003,{items:[]})],ref);
 assert.equal(r.real,60001);
 assert.equal(r.estimate,30000);
 assert.equal(r.byCall.length,4);
 assert.equal(r.byCall.find(x=>x.n==='1001').estimate,30000);
 assert.equal(r.byCall.find(x=>x.n==='1000').estimate,null);
 assert.equal(r.byCall.find(x=>x.n==='1003').pending,true);
 assert.equal(model.pgR27SumValid_(r),true);
 assert.equal(model.pgR27SumValid_({...r,byCall:r.byCall.slice(1)}),false);
});
test('OKR soma a mesma apuração da Central pelo ID, sem duplicar destinos ou misturar ciclos',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','abaCentralChamados.html'),'utf8');
 const state={r27Mode:'ready',r27Ids:new Map([['42','SPG-42'],['43','SPG-43'],['44','SPG-44']]),r27ByCall:new Map([
   ['42',{n:'42',real:30000,estimate:null}],['43',{n:'43',real:null,estimate:9000,pending:true}],['44',{n:'44',real:99999,estimate:null}]
 ])};
 const c=vm.createContext({state,chOKRMoney:{format:String}});
 vm.runInContext(html.slice(html.indexOf('const chR27Money='),html.indexOf('  function chR27SetMode')),c);
 const filtered=[{id:'SPG-42',n:42},{id:'SPG-42',n:42},{id:'SPG-43',n:43},{id:'PAINEL-44',n:44}];
 const out=c.chR27CostSet(filtered);
 assert.deepEqual([out.real,out.estimate,out.total,out.matched,out.pending],[30000,9000,39000,2,1]);
 assert.equal(c.chR27OKRCost(filtered),'390 · parcial');
 assert.equal(c.chR27OKRCost([{id:'PAINEL-44',n:44}]),'—');
});
test('valor consolidado de OC do SPG entra uma vez por chamado, somente sem custo real de calculadora',()=>{
 const x=(n,p={})=>t(n,{oc:'12345 e 12346',ocStatus:'Concluída',ocValue:'250,50',...p});
 const o=model.pgR27OCSPG_([
  x(1001),x(1001),x(1001,{oc:'12346/12345'}),
  x(1000,{oc:'11111',ocValue:'999,00'}),
  x(1002,{oc:'22222'}),x(1002,{oc:'22222',ocValue:'251,00'}),
  x(1003,{oc:'33333'}),x(1004,{edition:'V2-27',oc:'33333'}),
  x(1005,{oc:'55555',ocStatus:'EM ANDAMENTO'})]);
 const r=model.pgR27Compose_(seed,[],[t(1000),t(1001),t(1002),t(1003),t(1005)],ref,o);
 assert.equal(r.real,45050);
 assert.equal(r.estimate,0);
 assert.equal(r.ocCalls,1);
 assert.equal(r.rows.length,1); // O XLSX não ganha linhas artificiais de OC.
 assert.equal(r.byCall.find(x=>x.n==='1001').source,'OC do SPG');
 for(const n of ['1002','1003','1005'])assert.equal(r.byCall.find(x=>x.n===n).pending,true);
 assert.equal(model.pgR27SumValid_(r),true);
});
test('se já houver uma calculadora validada do chamado, não soma OC do mesmo chamado',()=>{
 const spg=model.pgR27OCSPG_([t(1001,{oc:'12345',ocStatus:'CONCLUIDA',ocValue:350})]);
 const r=model.pgR27Compose_(seed,[match],[t(1000),t(1001)],ref,spg);
 assert.equal(r.real,55000);
 assert.equal(r.ocCalls,0);
 assert.equal(r.byCall.find(x=>x.n==='1001').source,'Calculadora');
});

test('projeções SPG não alteram o real, não somam destino e não promovem OC',()=>{
 const c=vm.createContext({pgChData_:()=>'',pgChOCCentavos_:x=>x==null?null:Math.round(x*100)});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'..','CustosReentradasV127.js'),'utf8'),c);
 const settled={n:'2902',real:192328078,estimate:null,source:'OC do SPG',oc:['12345'],pending:false};
 const mk=(n,ocValue,ocStatus)=>({n,cat:'REENTRADA',edition:'V1-27-SAS-REENTRADA',shipment:'V1',ocValue,ocStatus});
 const result=c.pgR27SomenteSPGPendentes_({real:settled.real,ocCalls:1,byCall:[settled,{n:'3110',real:null,estimate:9000}]},[mk(2902,1),mk(3193,14434.60),mk(3193,14434.60),mk(3204,47044,'CONCLUIDA')]);
 assert.equal(result.real,settled.real);
 assert.equal(result.ocCalls,1);
 assert.equal(JSON.stringify(result.byCall.find(r=>r.n==='2902')),JSON.stringify(settled));
 assert.equal(result.byCall.find(r=>r.n==='3204').real,null);
 assert.equal(result.byCall.find(r=>r.n==='3110').estimate,null);
 assert.equal(result.estimate,1443460);
});

test('real de Reentradas usa somente OCs concluídas e as seis calculadoras finais',()=>{
 const xs=[t(2846,{status:'CONCLUIDO',ocValue:700}),t(2907,{oc:'20',ocStatus:'CONCLUIDA',ocValue:500}),
   t(2907,{oc:'20',ocStatus:'CONCLUIDA',ocValue:500}),t(3218,{status:'VALIDADO',ocValue:200}),
   t(3228,{id:'test-id',status:'ABERTO'}),t(3229,{status:'CANCELADO',oc:'12345',ocStatus:'CONCLUIDA',ocValue:300})];
 const snap={rows:[t(3228,{id:'test-id',status:'ABERTO',ocValues:[{key:'x',estimated:true,centavos:99}]})]};
 const rows=[{n:2846,brand:'COC',printer:'FORMA CERTA',sku:'SKU1',amount:650},{n:3218,amount:9999}];
 const res=model.pgR27ComEstimativaAberta_({real:99},xs,snap,rows);
 assert.equal(res.real,115000);
 assert.equal(res.estimate,20099);
 assert.equal(res.total,135099);
 assert.equal(res.byCall.length,4);
 assert.equal(res.byCall.find(r=>r.n==='2846').source,'Calculadora final validada');
 assert.equal(res.byCall.find(r=>r.n==='2907').oc[0],'20');
 assert.equal(model.pgR27SumValid_(res),true);
 assert.throws(()=>model.pgR27ComEstimativaAberta_(null,xs,snap,[]),/Calculadora final indisponível/);
});
