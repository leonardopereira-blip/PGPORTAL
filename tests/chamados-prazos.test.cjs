const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');const ctx=vm.createContext({});for(const name of ['ChamadosModelo','ChamadosIndicadores'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',name+'.js'),'utf8'),ctx);
test('prazo de 25 dias preserva SLA e não depende da categoria',()=>{const p=ctx.pgChLeadProfile_([]);for(const cat of ['REENTRADA','SPOT','MANUSEIO','INCLUSIVOS']){const x=ctx.pgChPrazoRota_({created:'2026-11-18',cat,brand:'SAS'},{printer:'LOGPRINT',cd:'JDI',qty:1,coverage:Array(12).fill(0)},p,3);assert.equal(x.deadline,'2026-12-13');assert.equal(x.dates[10],'2026-12-10');assert.ok(x.dates.every(d=>d<=x.deadline));}});
test('mediana segmentada usa amostra de dez rotas distintas',()=>{const rows=Array.from({length:12},(_,n)=>({n:String(n),status:'Concluído',brand:'SAS',printer:'LOGPRINT',cd:'JDI',created:'2026-10-01',allocated:'2026-10-03',startR:'2026-10-04',endR:'2026-10-14'}));const p=ctx.pgChLeadProfile_(rows.concat(rows));const x=ctx.pgChPrazoRota_({created:'2026-11-18',brand:'SAS'},{printer:'LOGPRINT',cd:'JDI',qty:1,coverage:Array(12).fill(0)},p,3);assert.equal(p.n,12);assert.equal(x.profile[2].v,10);assert.equal(x.profile[2].n,12);});
test('coleta formalizada ancora etapas anteriores e prevalece sobre previsão e SLA',()=>{
 const p=ctx.pgChLeadProfile_([]),t={created:'2026-11-01',brand:'SAS'},base={printer:'LOGPRINT',cd:'JDI',qty:10,coverage:Array(12).fill(0)};
 const x=ctx.pgChPrazoRota_(t,{...base,spg:[{q:5,formal:'2026-11-20',pickP:'2026-11-24'},{q:5,formal:'2026-11-22'}]},p,3);
 assert.equal(x.deadline,'2026-11-26');assert.equal(x.pickupAnchor,'2026-11-20');assert.equal(x.pickupAnchorSource,'Formalizada');
 assert.equal(x.dates[10],'2026-11-20');assert.ok(x.dates.slice(0,10).every(d=>d>='2026-11-01'&&d<='2026-11-20'));
 const y=ctx.pgChPrazoRota_(t,{...base,spg:[{q:10,pickP:'2026-11-22'}]},p,3);
 assert.equal(y.pickupAnchor,'2026-11-22');assert.equal(y.pickupAnchorSource,'Prevista');
 const z=ctx.pgChPrazoRota_(t,{...base,stages:Array.from({length:12},(_,i)=>i===10?{agreed:'2026-11-21'}:{})},p,3);
 assert.equal(z.pickupAnchor,'2026-11-21');
 const sum=ctx.pgChPrazoResumo_([{qty:10,target:x},{qty:10,target:y}]);assert.equal(sum.dates[0],x.dates[0]);assert.equal(sum.deadline,x.deadline);
});

test('formalização tardia não estende a janela proporcional além dos 25 dias menos SLA',()=>{const p=ctx.pgChLeadProfile_([]),t={created:'2026-11-01',brand:'SAS'},it={printer:'LOGPRINT',cd:'JDI',qty:1,coverage:Array(12).fill(0),spg:[{q:1,formal:'2026-12-10'}]};const x=ctx.pgChPrazoRota_(t,it,p,3);assert.equal(x.pickupAnchor,'2026-12-10');assert.equal(x.safePickup,'2026-11-23');assert.equal(x.deadline,'2026-11-26');assert.ok(x.dates.slice(0,10).every(d=>d>='2026-11-01'&&d<='2026-11-23'));});

test('SLA separa D-7 dos custos, OC formalizada e rota com fim de semana',()=>{
 const stages=Array.from({length:12},()=>({}));
 stages[0]={p:'2026-12-04'}; stages[1]={agreed:'2026-12-08'}; stages[2]={agreed:'2026-12-07'};
 stages[8]={agreed:'2026-12-16'}; stages[10]={agreed:'2026-12-18'};
 const dates=ctx.pgChSlaEtapas_({created:'2026-12-01'},{stages},1);
 assert.deepEqual([dates[0],dates[1],dates[2],dates[7],dates[8],dates[10],dates[11]],['2026-12-04','2026-12-08','','2026-12-11','2026-12-16','2026-12-18','2026-12-21']);
 assert.equal(stages[2].agreedConflict,true);
});

test('OC não copia coleta, estoque sem cronograma não cria datas, data formalizada supre cálculo ausente',()=>{
 const stages=Array.from({length:12},()=>({p:'2026-12-12',r:'2026-12-12'}));
 stages[7].agreed='2026-12-10';stages[11].agreed='2026-12-20';
 const dates=ctx.pgChSlaEtapas_({created:'2026-12-01'},{stages},undefined);
 assert.equal(dates[7],'2026-12-10');assert.equal(dates[8],'2026-12-17');assert.equal(dates[10],'');assert.equal(dates[11],'2026-12-20');
});

test('OC usa D+5 da validação feita ou do SLA de custos, nunca data de coleta',()=>{
 const stages=Array.from({length:12},()=>({}));
 stages[8].agreed='2026-12-16';stages[10].agreed='2026-12-18';
 const date=()=>ctx.pgChSlaEtapas_({created:'2026-12-01'},{stages},0);
 assert.equal(date()[8],'2026-12-16');
 stages[7].r='2026-12-10';assert.equal(date()[8],'2026-12-15');
 stages[7].r='2026-12-17';
 assert.equal(date()[8],'');
 assert.equal(stages[8].agreedConflict,true);
});

test('OC sem validação comprovada nem SLA usa só a formalização',()=>{
 const stages=Array.from({length:12},()=>({p:'2026-12-15'}));
 stages[8].agreed='2026-12-17';
 const dates=ctx.pgChSlaEtapas_({created:'2026-12-01'},{stages},0);
 assert.equal(dates[7],'');assert.equal(dates[8],'2026-12-17');
});

test('SLAs diferentes por rota não fabricam SLA geral com rota sem dados',()=>{
 const a={qty:10,stages:[{sla:'2026-12-10'}]},b={qty:20,stages:[{sla:'2026-12-12'}]};
 assert.equal(ctx.pgChDatasEtapas_([a,b])[0].sla,'2026-12-12');
 b.stages[0].sla='';assert.equal(ctx.pgChDatasEtapas_([a,b])[0].sla,'');
});
