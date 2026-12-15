const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const fonte=fs.readFileSync(path.join(__dirname,'..','Scripts_Globais_2.html'),'utf8');
const inicio=fonte.indexOf('window.pgGiroSaldoPrazosV41 = function(');
const fim=fonte.indexOf('\n};',inicio)+3;
assert(inicio>=0&&fim>inicio);
const trecho=fonte.slice(inicio,fim);
const hoje='2026-10-28';
function calcular(linha, corte=hoje) {
 const window={
   PG_ECD_PREVISOES:{K:{dataEntrega:'2026-11-15'}},
   pgEntregasCDModelo:{chave:()=> 'K'},
   pgPrazoLinhaV35:l=>l.p,
   pgCampoColeta:(l,n)=>l[n]??'',
   pgCampoPrazoV35:(l,n)=>l[n]??'',
   pgNumeroPrazoV35:v=>Number(v)||0,
   pgValorPlanoColetaLinha:l=>l['Coleta/Internalização de estoque final (re) plan'] ?? l['COLETA/INTERNALIZAÇÃO FIM BASELINE'],
   pgNormalizarDataColeta:v=>/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null
 };
 vm.runInNewContext(trecho,{window,Date});
 return window.pgGiroSaldoPrazosV41(linha,corte,linha.p.coletadaBruta);
}
test('nova data altera previsão de entrega, nunca a etapa nem os dias de atraso do Giro',()=>{
 const l={'TIRAGEM TOTAL':100,'TIRAGEM VENCIDA':100,
   p:{vencida:100,aVencer:0,dtVencida:'2026-10-20',coletadaBruta:30,dtColeta:'2026-10-21'}};
 const r=calcular(l);
 assert.equal(r.totalPendente,70);
 assert.equal(r.eventos[0].data,'2026-10-20','mantém o prazo original');
 assert.equal(r.eventos[0].dias,8,'data manual futura não zera atraso');
});
test('excedente do SKU é limitado a 100%, sem abater outro SKU',()=>{
 const a=calcular({'TIRAGEM TOTAL':100,p:{vencida:100,aVencer:0,dtVencida:'2026-10-20',
   coletadaBruta:150,dtColeta:'2026-10-21'}});
 const b=calcular({'TIRAGEM TOTAL':200,p:{vencida:200,aVencer:0,dtVencida:'2026-10-20',
   coletadaBruta:20,dtColeta:'2026-10-21'}});
 assert.equal(a.totalPendente,0);
 assert.equal(b.totalPendente,180);
});
test('Giro abate a tiragem coletada registrada mesmo sem data TP',()=>{
 for (const [coletada,saldo] of [[99,1],[100,0]]) {
   const r=calcular({'TIRAGEM TOTAL':100,'TIRAGEM VENCIDA':100,
     p:{vencida:100,aVencer:0,dtVencida:'2026-10-20',coletadaBruta:coletada,dtColeta:''}});
   assert.equal(r.totalPendente,saldo);
   assert.equal(r.eventos.length,saldo>0 ? 1 : 0);
   assert.equal(r.coletaTP,'');
 }
});

test('Principal V2: as duas apostilas da HR ficam a vencer em 19/01, sem inventar coleta real',()=>{
 for (const SKU of ['SAS27LPAINS1203BRANV00','SAS27LPAINS1204BRANV00']) {
  const linha={SKU,ENVIO:'V2',_PG_V2_FONTE_DIRETA:true,'TIRAGEM TOTAL':260,
   'Coleta/Internalização de estoque inicial (re) plan':'2027-01-18',
   'Coleta/Internalização de estoque final (re) plan':'2027-01-19',p:{coletadaBruta:0}};
  const r=calcular(linha,'2026-12-15');
  assert.equal(r.temCampos,true);
  assert.equal(r.futuro,260);
  assert.equal(r.semData,0);
  assert.equal(r.coletaTP,'');
  assert.equal(r.eventos[0].data,'2027-01-19');
  assert.equal(r.eventos[0].dias,-35);
  linha.p.coletadaBruta=100;
  assert.equal(calcular(linha,'2027-01-20').vencido,160);
  linha.p.coletadaBruta=300;
  assert.equal(calcular(linha,'2027-01-20').eventos.length,0);
 }
});
test('Principal V2: sem data válida não usa a data inicial como prazo; baseline somente com replan vazio',()=>{
 const linha={ENVIO:'V2',_PG_V2_FONTE_DIRETA:true,'TIRAGEM TOTAL':260,
  'Coleta/Internalização de estoque inicial (re) plan':'2027-01-18',p:{coletadaBruta:0}};
 assert.equal(calcular(linha,'2026-12-15').semData,260);
 linha['COLETA/INTERNALIZAÇÃO FIM BASELINE']='2027-01-19';
 assert.equal(calcular(linha,'2026-12-15').futuro,260);
 linha['Coleta/Internalização de estoque final (re) plan']='inválida';
 assert.equal(calcular(linha,'2026-12-15').semData,260);
});
