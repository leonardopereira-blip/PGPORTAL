// Fonte da classificação do Portal PG, independente de envio. Não lê alocação, gráfica, OC nem atualiza os JSONs do portal.
const PG_ESPEC_V1_ARQUIVO_='1aRUIzE1AA_qFGjZO9RcD51fggfok7-lTpf1IpRCCQ-w';
const PG_ESPEC_V1_CAMPOS_=['1. ID_Código SKU','2. INF_Assunto/ Disciplina/ Área','2. INF_Tipo de material',
  '2. INF_Cliente personalizado','11. REF_Tipo de personalização','2. INF_Usuário'];

function pgEspecV1Norm_(v){
  return String(v==null?'':v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
}
function pgEspecV1SimNao_(v){
  const n=pgEspecV1Norm_(v);
  return ['SIM','TRUE','1'].includes(n)?'Sim':['NAO','FALSE','0'].includes(n)?'Não':'';
}
function pgEspecV1Indice_(cols){
  if(!Array.isArray(cols)||!cols[0]||cols[0].length<2||
     PG_ESPEC_V1_CAMPOS_.some((h,i)=>pgEspecV1Norm_(cols[i]?.[0])!==pgEspecV1Norm_(h)))
    throw Error('Cabeçalhos de API_SPG / Espec não conferem.');
  const itens=Object.create(null), repetidos=Object.create(null);
  for(let j=1;j<cols[0].length;j++){
    const sku=String(cols[0][j]??'').trim().toUpperCase();
    if(!sku)continue;
    const tipo=pgEspecV1Norm_(cols[2][j]).replace(/[^A-Z0-9 _-]/g,'').slice(0,70),
      assunto=pgEspecV1Norm_(cols[1][j]),
      cap=pgEspecV1Norm_(cols[4][j]),
      aval=tipo==='AVALIACAO'||/^AVALIAC(?:AO|OES)$/.test(assunto)?'Sim':tipo?'Não':'';
    const publico=({'ALUNO':'Aluno','PROFESSOR':'Professor','ALUNO|PROFESSOR':'Aluno e professor',
      'PROFESSOR|ALUNO':'Aluno e professor','FAMILIA':'Família'})[pgEspecV1Norm_(cols[5][j]).replace(/\s*\|\s*/g,'|')]||'';
    const valores=[pgEspecV1SimNao_(cols[3][j]),cap==='CAPA PERSONALIZADA'?'Sim':cap==='CAPA PADRAO'?'Não':'',aval,tipo,publico];
    if(!itens[sku]){itens[sku]=valores;continue;}
    // A mesma ficha pode se repetir. Nenhuma linha do PCP é multiplicada.
    const conflito=repetidos[sku]||(repetidos[sku]=[]);
    valores.forEach((v,k)=>{
      if(!v||conflito[k])return;
      if(itens[sku][k]&&itens[sku][k]!==v){conflito[k]=true;itens[sku][k]='';}
      else if(!itens[sku][k])itens[sku][k]=v;
    });
  }
  if(!Object.keys(itens).length)throw Error('API_SPG retornou uma especificação vazia.');
  return itens;
}
function pgCarregarEspecificacaoPortalV1(skus){
  if(!/@arcoeducacao\.com\.br$/i.test(String(Session.getActiveUser().getEmail()||'')))
    throw Error('Conta da Arco necessária.');
  if(!Array.isArray(skus)||skus.length>30000||skus.some(x=>typeof x!=='string'||x.length>100))
    throw Error('Lista de SKUs inválida.');
  const cache='PG_ESPEC_PORTAL_FILTROS_02';
  let dados=lerDoCacheRAM(cache);
  if(dados){try{dados=JSON.parse(dados);}catch(e){dados=null;}}
  if(!dados){
    const ranges=['B','N','O','Q','BU','M'].map(c=>"'Espec'!"+c+'1:'+c);
    const r=Sheets.Spreadsheets.Values.batchGet(PG_ESPEC_V1_ARQUIVO_,
      {ranges,majorDimension:'COLUMNS',valueRenderOption:'FORMATTED_VALUE'});
    dados=pgEspecV1Indice_((r.valueRanges||[]).map(x=>x.values?.[0]||[]));
    salvarNoCacheRAM(cache,dados,1800);
  }
  const resultado=[];
  new Set(skus.map(x=>x.trim().toUpperCase())).forEach(sku=>{
    if(Object.prototype.hasOwnProperty.call(dados,sku))resultado.push([sku,...dados[sku]]);
  });
  return resultado;
}
