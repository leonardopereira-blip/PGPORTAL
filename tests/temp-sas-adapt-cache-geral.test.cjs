const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
function contexto(){
  let ordem=[];
  const ctx=vm.createContext({console:{log(){},error(){}}});
  for (const f of ['SalvaJson.js','TempSasAdapt.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),ctx);
  const dados={atualizadoEm:'2026-12-10T13:00:00Z'};
  Object.assign(ctx,{
    atualizarCacheDashboard(d,semGatilho){assert.equal(semGatilho,true);ordem.push('dashboard');return {registros:20};},
    atualizarCacheTempSasAdapt(){ordem.push('sas verificado');return {atualizado:true};},
    pgAtualizarArquivoCache_(nome){ordem.push(nome);}, pgV2DiretoAtivo_(){return false;},
    getDadosCockpit(){}, getDadosAlocacao(){}, getDadosChamados(){}, getDadosCaixas(){},
    getDadosMapaSaida(){},pgBuscarHistoricoObsGiroCacheSeguro_(){},
    atualizarAcompanhamentoMapa(){ordem.push('acompanhamento mapa');},
    pgAgendarTempSasAdapt_(){assert.fail('O cache geral não agenda outro gatilho');}
  });
  return {ctx,dados,ordem};
}
test('atualizarTodoOCache publica e verifica SAS Adapt na mesma execução',()=>{
  const {ctx,ordem}=contexto();
  ctx.atualizarTodoOCache();
  assert.equal(ordem[0],'dashboard');
  assert.match(ordem.join('|'),/cache_mapa\.json.*sas verificado.*acompanhamento mapa/);
  assert.equal(ordem.filter(x=>x==='sas verificado').length,1);
});
test('snapshot prepara o SAS sem publicar antes do lote; aba não precisa solicitar JSON',()=>{
 const {ctx,dados}=contexto();
 ctx.pgPreparacaoCache_=Object.create(null);
 ctx.atualizarCacheTempSasAdapt=()=>assert.fail('Snapshot ainda não deve escrever arquivo ativo');
 ctx.pgTempSasAdaptCalcular_=()=>dados;
 ctx.salvarJSONNoDrive=(n,v)=>{ctx.pgPreparacaoCache_[n]=JSON.stringify(v);return true;};
 ctx.atualizarTodoOCache();
 assert.equal(ctx.pgPreparacaoCache_['cache_temp_sas_adapt.json'],JSON.stringify(dados));
 const copia=fs.readFileSync(path.join(root,'CachePorCopia.js'),'utf8');
 assert.doesNotMatch(copia,/pgAgendarTempSasAdapt_\(\)/);
 assert.match(copia,/pgTempSasAdaptConferirCache_\(JSON\.parse\(preparados\[PG_TEMP_SAS_JSON_\]\)\.atualizadoEm\)/);
});
test('falha do SAS não é anunciada como sucesso dos JSONs',()=>{
 const {ctx}=contexto();
 ctx.atualizarCacheTempSasAdapt=()=>{throw Error('mapa inválido');};
 assert.throws(()=>ctx.atualizarTodoOCache(),/cache_temp_sas_adapt\.json: mapa inválido/);
});
test('não confirma cache SAS quando o timestamp no Drive é o antigo',()=>{
 const {ctx}=contexto();
 ctx.lerJSONDoDrive=()=>JSON.stringify({atualizadoEm:'anterior'});
 assert.throws(()=>ctx.pgTempSasAdaptConferirCache_('novo'),/publicação.*não confirmada/);
});
