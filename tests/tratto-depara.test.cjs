const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const api=new Function(read('Code.js')+'\n'+read('ChamadosModelo.js')+'\nreturn {pgCanonRegistroFornecedor_,pgV2Identidade_,pgChGraf_,pgChCD_,pgGiroNormalizarChave_};')();
test('FELK e FELC convergem para TRATTO sem apagar registros, volumes, SKU ou chaves originais',()=>{
 const rows=[{GRAFICA_FINAL:'FELK',CD_MAPA:'FELC',SKU:'FELK',TIRAGEM:100,JOIN_KEY:'SASFELCFELKFELKV1',_PG_TP_LINHA:3},{GRAFICA_FINAL:'TRATTO',CD_MAPA:'TRATTO',SKU:'FELK',TIRAGEM:200,_PG_TP_LINHA:4}];
 rows.forEach(api.pgCanonRegistroFornecedor_);
 assert.deepEqual(rows.map(r=>[r.GRAFICA_FINAL,r.CD_MAPA,r.SKU,r.TIRAGEM,r._PG_TP_LINHA]),[['TRATTO','TRATTO','FELK',100,3],['TRATTO','TRATTO','FELK',200,4]]);
 assert.equal(rows[0].JOIN_KEY,'SASFELCFELKFELKV1');
 assert.equal(api.pgV2Identidade_('SAS','FELK','FELK','FELC','V2'),api.pgV2Identidade_('SAS','TRATTO','FELK','TRATTO','V2'));
 assert.notEqual(api.pgV2Identidade_('SAS','FELK','FELK','FELC','V2'),api.pgV2Identidade_('SAS','FELK','TRATTO','FELC','V2'));
 assert.equal(api.pgChGraf_('FELK'),'TRATTO');assert.equal(api.pgChCD_('FELC'),'TRATTO');
 assert.equal(api.pgGiroNormalizarChave_('SKU','FELK|SAS|FELK|V1|FELC'),'TRATTO|SAS|FELK|V1|TRATTO');
});
test('mapa legado reúne variantes sem alterar o SKU e sem duplicar a lista de uma chave',()=>{
 const s=read('Scripts_Globais_2.html'),i=s.indexOf('function pgMapaParcelasTratto'),j=s.indexOf('function injetarDatasMapa()',i);
 const lookup=new Function(s.slice(i,j)+'return pgMapaParcelasTratto;')();
 const row={GRAFICA_FINAL:'TRATTO',CD_MAPA:'TRATTO',MARCA_FINAL:'SAS',SKU:'FELK',ENVIO:'V1'};
 const m={SASFELCFELKFELKV1:[{vol:100}],SASTRATTOTRATTOFELKV1:[{vol:200}],SASTRATTOTRATTOTRATTOV1:[{vol:999}]};
 assert.equal(lookup(row,m,'SASFELCFELKFELKV1').reduce((a,r)=>a+r.vol,0),300);
});
test('previsão salva em chave legada continua encontrada e editável na mesma chave',()=>{
 const s=read('Scripts_EntregasCD_Modelo.html'),i=s.indexOf('function chavesDaLinhaComHistorico'),j=s.indexOf('// Uma parcela representa',i);
 const atual=JSON.stringify(['ECD1','PCP','SAS','TRATTO','FELK','TRATTO','V1','SASTRATTOTRATTOFELKV1','K','O']);
 const anterior=JSON.stringify(['ECD1','PCP','SAS','FELK','FELK','FELC','V1','SASFELCFELKFELKV1','K','O']);
 const lookup=new Function('chaveDaLinha',s.slice(i,j)+'return chavesDaLinhaComHistorico;')(()=>atual);
 assert.deepEqual(lookup({}, {[anterior]:{dataEntrega:'2026-12-02'}}),[anterior]);
 assert.deepEqual(lookup({}, {}),[atual]);
});
