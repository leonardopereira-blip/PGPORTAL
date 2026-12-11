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

