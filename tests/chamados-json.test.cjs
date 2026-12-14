const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','ChamadosPortal.js'),'utf8');
function load(f){
  const ctx=vm.createContext(f.mocks);vm.runInContext(source,ctx);
  ctx.pgChEventos_=()=>[];ctx.pgChColetasManuais_=()=>new Map();ctx.pgChJsonBuild_=f.build;
  return ctx;
}
const uid='74b79202-798e-4b12-b7da-b7dffa1e01f1';
function makeFake(){
  const props=new Map(), files=new Map(), folders=new Map();let serial=0, builds=0, fail=false, triggers=[];
  const uuid=()=>String(++serial).padStart(8,'0')+'-0000-0000-0000-000000000000';
  const admin=()=>({getEmail:()=> 'leonardo.pereira@arcoeducacao.com.br'});
  const folder=id=>({getId:()=>id,createFile:b=>{if(fail&&b.name==='resumo.json')throw Error('falha Drive');const fid='file'+(++serial);files.set(fid,b.raw);return {getId:()=>fid};},setTrashed:()=>folders.set(id,'trashed')});
  const mocks={PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,waitLock(){},releaseLock(){}})},
    Utilities:{getUuid:uuid,newBlob:(raw,mime,name)=>({raw,name,getBytes:()=>Array.from(raw)})},
    DriveApp:{getFolderById:id=>({...folder(id),createFolder:()=>folder('folder'+(++serial))}),getFileById:id=>({getBlob:()=>({getDataAsString:()=>{if(!files.has(id))throw Error('sem arquivo');return files.get(id);}})})},
    Session:{getActiveUser:admin,getEffectiveUser:admin},PASTA_CACHE_ID:'root',
    ScriptApp:{getProjectTriggers:()=>triggers,deleteTrigger:t=>{triggers=triggers.filter(x=>x!==t);},newTrigger:name=>({timeBased:()=>({everyHours:n=>({create:()=>triggers.push({name,n,getHandlerFunction:()=>name})}),after:n=>({create:()=>triggers.push({name,n,getHandlerFunction:()=>name})})})})},
    console:{log(){},warn(){}}};
  return {mocks,props,files,folders,get builds(){return builds},get triggers(){return triggers},setFail:v=>fail=v,
    build:()=>{builds++;const gen=uuid(), t={id:uid,n:10};return {result:{gen,now:new Date().toISOString(),rows:[t],counts:{map:100,spg:1},phases:[]},tickets:new Map([[uid,t]])};}};
}
test('abertura sem JSON falha claramente e não consulta as planilhas',()=>{
  const f=makeFake(),api=load(f);
  assert.throws(()=>api.getChamadosPortal(true),/primeira carga/);assert.equal(f.builds,0);
});
test('geração publica resumo e detalhe persistentes, separados da consulta',()=>{
  const f=makeFake(),api=load(f);
  const info=api.atualizarCacheChamadosPortal();
  assert.equal(f.builds,1);assert.equal(api.getChamadosPortal(false).gen,info.gen);
  assert.equal(api.getChamadosPortal(true).rows.length,1);
  assert.equal(api.getDetalheChamadoPortal(uid,info.gen).ticket.id,uid);
  assert.equal(f.builds,1);
});
test('erro ao gravar nova geração não apaga o ponteiro publicado',()=>{
  const f=makeFake(),api=load(f),a=api.atualizarCacheChamadosPortal();
  f.setFail(true);assert.throws(()=>api.atualizarCacheChamadosPortal(),/falha Drive/);
  assert.equal(api.getChamadosPortal(false).gen,a.gen);
  assert.equal(api.getDetalheChamadoPortal(uid,a.gen).ticket.id,uid);
});
test('gerações distintas não misturam detalhe e gatilho não duplica',()=>{
  const f=makeFake(),api=load(f),a=api.atualizarCacheChamadosPortal(),b=api.atualizarCacheChamadosPortal();
  assert.notEqual(a.gen,b.gen);assert.equal(api.getDetalheChamadoPortal(uid,a.gen).ticket.id,uid);
  api.instalarAtualizacaoCacheChamadosPortal();api.instalarAtualizacaoCacheChamadosPortal();
  assert.equal(f.triggers.length,1);assert.equal(f.triggers[0].n,1);
});


test('e-mail incompleto conserva a geração publicada e agenda retomada sem duplicar',()=>{
 const f=makeFake(),api=load(f),a=api.atualizarCacheChamadosPortal();
 api.pgChJsonBuild_=()=>{const err=Error('incompleto');err.pgMailRetry=true;throw err;};
 assert.equal(api.atualizarCacheChamadosPortal().reason,'EMAIL_INCOMPLETO');
 assert.equal(api.getChamadosPortal(false).gen,a.gen);
 api.atualizarCacheChamadosPortal();assert.equal(f.triggers.length,1);
});
test('barreira final rejeita resultado parcial mesmo se o construtor o devolver',()=>{
 const f=makeFake(),api=load(f),a=api.atualizarCacheChamadosPortal();
 api.pgChJsonBuild_=()=>{const b=f.build();b.result.emailAgreements={partial:true};return b;};
 assert.equal(api.atualizarCacheChamadosPortal().reason,'FONTES_INCOMPLETAS');assert.equal(api.getChamadosPortal(false).gen,a.gen);
});

test('segunda execução informa espera sem erro, não relê fontes e não libera a ativa',()=>{
 const f=makeFake(),api=load(f),start=Date.now();
 const raw=JSON.stringify({token:'primeiro',started:start,until:start+420000});
 f.props.set('PG_CH_JSON_LEASE_V2',raw);
 const busy=api.atualizarCacheChamadosPortal();
 assert.equal(busy.reason,'GERACAO_EM_ANDAMENTO');assert.equal(busy.pending,true);
 assert.equal(f.builds,0);assert.equal(api.liberarTravaChamadosPortal().liberada,false);
 assert.equal(f.props.get('PG_CH_JSON_LEASE_V2'),raw);
});

test('reserva de 15 minutos da versão anterior é recuperada após sete; execução anterior não remove a nova',()=>{
 const f=makeFake(),api=load(f),start=Date.now()-430000;
 f.props.set('PG_CH_JSON_LEASE_V2',JSON.stringify({token:'antigo',until:start+900000}));
 const novo=api.pgChJsonReserve_();
 assert.equal(typeof novo,'string');assert.notEqual(novo,'antigo');
 assert.equal(JSON.parse(f.props.get('PG_CH_JSON_LEASE_V2')).token,novo);
 api.pgChJsonRelease_('antigo');
 assert.equal(JSON.parse(f.props.get('PG_CH_JSON_LEASE_V2')).token,novo);
 const start2=Date.now()-120000;
 f.props.set('PG_CH_JSON_LEASE_V2',JSON.stringify({token:'vivo',until:start2+900000}));
 assert.equal(api.pgChJsonReserve_().reason,'GERACAO_EM_ANDAMENTO');
});

test('limite de execução mantém geração anterior e agenda apenas uma retomada por ciclo',()=>{
 const f=makeFake(),api=load(f),first=api.atualizarCacheChamadosPortal();
 let now=Date.now();
 class Clock extends Date {static now(){return now;}}
 api.Date=Clock;
 api.pgChJsonBuild_=()=>{now+=330000;return f.build();};
 const r=api.atualizarCacheChamadosPortal();
 assert.equal(r.reason,'ORCAMENTO_DE_TEMPO');assert.equal(r.preserved,true);
 assert.equal(api.getChamadosPortal(false).gen,first.gen);
 assert.equal(f.props.get('PG_CH_JSON_LEASE_V2'),undefined);
 assert.equal(f.triggers.length,1);
 assert.equal(api.repetirCacheChamadosPortal().reason,'ORCAMENTO_DE_TEMPO');
 assert.equal(f.triggers.length,0);
 assert.equal(api.getChamadosPortal(false).gen,first.gen);
});

test('detalhes menores são agrupados em menos arquivos sem perder IDs, volumes grandes ficam separados',()=>{
 const f=makeFake(),api=load(f);
 const rows=Array.from({length:52},(_,i)=>['id-'+i,{n:i,nota:'teste'}]);
 const lotes=Array.from(api.pgChJsonLotes_(rows));
 assert.deepEqual(lotes.map(l=>l.length),[24,24,4]);
 assert.deepEqual(lotes.flat().map(r=>r[0]),rows.map(r=>r[0]));
 const big=['big',{desc:'A'.repeat(700000)}];
 assert.deepEqual(Array.from(api.pgChJsonLotes_([rows[0],big,rows[1]])).map(l=>l.length),[1,1,1]);
});

test('token trocado antes da publicação deixa o resultado anterior intacto',()=>{
 const f=makeFake(),api=load(f),first=api.atualizarCacheChamadosPortal();
 api.pgChJsonBuild_=()=>{f.props.set('PG_CH_JSON_LEASE_V2',JSON.stringify({token:'outra-geracao',started:Date.now(),until:Date.now()+420000}));return f.build();};
 assert.throws(()=>api.atualizarCacheChamadosPortal(),/Reserva expirada/);
 assert.equal(api.getChamadosPortal(false).gen,first.gen);
 assert.equal(JSON.parse(f.props.get('PG_CH_JSON_LEASE_V2')).token,'outra-geracao');
});
