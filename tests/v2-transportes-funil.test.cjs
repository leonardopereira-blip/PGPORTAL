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
  'OUT_CODIGO_GRAFICA','DESTINO_OUT','OUT_IS_CANCELADO','OUT_STATUS','INFO_SCAN_ID','DATA_COLETA','OUT_DATA_CHEGADA_CD'];
function r(map,sku,q,scan,cd='CJUN',status='') {
  return [map,sku,'SAS',q,'V2','GRAF',cd,false,status,scan,'2026-12-01','2026-12-02'];
}
function pcp(sku,carga,cd='CD JDI') {
  return {_PG_V2_FONTE_DIRETA:true, _SOURCE:'PCP', MARCA_FINAL:'SAS', GRAFICA_FINAL:'GRAF', SKU:sku, CD_MAPA:cd,TIRAGEM:carga};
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
 const a=pcp('S',60),b=pcp('S',40),semColeta=pcp('ENT',40),semTransportes=pcp('NT',10);
 const tp=c.pgV2IndexarTransportes_([
  {map:'MP-A',pick:'07/12/2026',delivery:'08/12/2026'},
  {map:'MP-B',pick:'09/12/2026'}, {map:'MP-E',delivery:'09/12/2026'}
 ],today);
 const m=c.pgV2EventosApp_([h,
  r('MP-A','S',80,'scan'),r('MP-A','S',80,'scan'),r('MP-B','S',20,'scan2'),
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
