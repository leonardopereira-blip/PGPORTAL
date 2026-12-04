function pgChTipoFinanceiro_(v){
 const s=pgChNormal_(v);
 if(/PRINCIPAL/.test(s))return 'PRINCIPAL';
 if(/REENTRADA/.test(s))return 'REENTRADA';
 if(/INCLUSIV|BRAILLE|AMPLIAD/.test(s))return 'INCLUSIVOS';
 if(/MANUSEIO/.test(s))return 'MANUSEIO';
 if(/SPOT/.test(s))return 'SPOT';
 return '';
}
function pgChCicloFinanceiro_(t,v){
 const a=pgChNormal_(t.edition||''),b=pgChNormal_(v||'');
 const parse=s=>{const m=s.match(/\bV(\d+)\s*[-/.]\s*(20\d{2}|\d{2})(?:\D|$)/);return m?m[1]+'|'+m[2].slice(-2):'';};
 const x=parse(a),y=parse(b);
 if(x&&y)return x===y;
 const shipment=pgChNormal_(t.shipment||'').match(/^V(\d+)/),cycle=b.match(/\bV(\d+)/);
 return !(shipment&&cycle&&shipment[1]!==cycle[1]);
}
function pgChFinanceiro_(dados,tickets,numeros) {
  const lotes=new Map(), ordensSPG=new Map();
  function refs(v) { return (pgChTexto_(v).match(/\b\d{3,}\b/g)||[]); }
  function rota(t,r,sku) {
    return t.items.filter(it=>(!sku || pgChSku_(it.sku)===pgChSku_(sku)) && it.printer && it.cd && r.brand && r.printer && r.cd &&
      pgChMarca_(it.brand)===pgChMarca_(r.brand) && pgChGraf_(it.printer)===pgChGraf_(r.printer) && pgChCD_(it.cd)===pgChCD_(r.cd));
  }
  function alerta(ts,r,src,text) {
    pgChUnicos_(ts).forEach(t=>t.alerts.push({src,row:r.row,sku:r.sku||'',map:r.oc||'',text}));
  }
  function ciclo(t) { const m=/\bV\d+[-/](\d{2})(?:\D|$)/i.exec(t.edition||'');return m?'20'+m[1]:''; }
  tickets.forEach(t=>{
    t.costs=[];t.orders=[];
    const unique=new Map();
    t.items.forEach(it=>it.spg.forEach(s=>{
      const numbers=refs(s.oc);
      numbers.forEach(n=>{
        pgChAdd_(ordensSPG,n,t);
        const k=[n,pgChGraf_(it.printer),pgChCD_(it.cd)].join('|');
        let o=unique.get(k);
        if(!o){o={row:s.row,id:'SPG-'+n,req:'',oc:n,tri:'',system:s.legacy?'Painel de produção':'SPG',printer:it.printer,cd:it.cd,value:'',opened:'',sent:'',approved:'',approval:'',status:'',method:'OC do SPG + rota',source:s.legacy?'panel':'spg'};unique.set(k,o);t.orders.push(o);}
        // Valor de uma OC se repete por SKU; não somar. Não repartir valor
        // quando uma linha informa mais de uma OC sem valor individual.
        if(numbers.length===1&&!s.legacy&&pgChOCCentavos_(s.ocValue)>0){
          if(!o.spgValues)o.spgValues=[];
          const cents=pgChOCCentavos_(s.ocValue);
          if(!o.spgValues.includes(cents))o.spgValues.push(cents);
          if(o.spgValues.length===1){o.value=s.ocValue;o.valueSource='spg';}
          else{o.value='';o.valueSource='';}
        }
        if(!o.status)o.status=s.ocStatus||'';
        o.opened=pgChUltima_([o.opened,s.ocOpen]);o.approved=pgChUltima_([o.approved,s.ocDone]);
        if(o.approved)o.approval='Aprovada';
      });
    }));
  });
  for(const r of dados.cost||[]){
    const kind=pgChTipoFinanceiro_(r.type),n=pgChNumero_(r.lot);
    // B (Lote) contém o chamado PG nas reentradas, nunca a requisição AD.
    if(!r.sku || !kind || kind==='PRINCIPAL' || !/^\d+$/.test(n))continue;
    const explicit=/(?:^|_)LOTE\s*(\d+)(?:_|$)/.exec(pgChNormal_(r.lotId));
    if(explicit&&pgChNumero_(explicit[1])!==n)continue;
    const candidates=numeros.get(n)||[];
    if(!candidates.length)continue;
    const valid=candidates.filter(t=>pgChTipoFinanceiro_(t.cat)===kind && rota(t,r,r.sku).length===1 && pgChCicloFinanceiro_(t,r.cycle));
    if(valid.length!==1){alerta(candidates,r,'cost','Lote de custo citado; conferir SKU, marca, gráfica, ciclo e CD');continue;}
    const t=valid[0], key=pgChNormal_(r.lotId);
    const detail={row:r.row,lot:r.lotId,sku:r.sku,printer:pgChGrafNome_(r.printer),cd:pgChCDNome_(r.cd),qty:r.qty,value:r.value,unitValue:r.unitValue,
      status:r.status,date:pgChData_(r.end),sent:pgChData_(r.sent),req:r.req,oc:r.oc};
    t.costs.push(detail);
    pgChAdd_(lotes,key,t);
  }
  for(const original of dados.oc||[]){
    const r={...original};
    const kind=pgChTipoFinanceiro_(r.type);
    if(!r.id || !kind || kind==='PRINCIPAL' || /CANCEL|REPROV/.test(pgChNormal_(r.status+' '+r.approval)))continue;
    const key=pgChNormal_(r.id),byLot=lotes.get(key)||[];
    // ID integral idêntico nas duas bases: permite corrigir grafia do fornecedor
    // apenas se a marca e o CD conferem e o lote aponta para uma única gráfica.
    const linkedPrinters=pgChUnicos_(byLot.filter(t=>pgChMarca_(t.brand)===pgChMarca_(r.brand)).flatMap(t=>t.costs.filter(c=>pgChNormal_(c.lot)===key&&pgChCD_(c.cd)===pgChCD_(r.cd)).map(c=>c.printer)));
    if(linkedPrinters.length===1&&key.includes(pgChNormal_(linkedPrinters[0]).replace(/ /g,'_')))r.printer=linkedPrinters[0];
    // O ID da linha antiga tem campos delimitados. O número de requisição
    // da coluna N pertence a Compras e nunca identifica um chamado PG.
    const legacy=/^([^_]+)_(20\d{2})_([^_]+)_([^_]+)_(\d+)(?:_.*)?$/.exec(key);
    const named=/^CHAMADO\s+(\d+)\b/.exec(key);
    const lotNumber=/^VALIDACAO_DE_CUSTO_(?:REENTRADA|SPOT|MANUSEIO|INCLUSIVOS)_.+_LOTE(\d+)(?:_|$)/.exec(key);
    const n=legacy?legacy[5]:named?named[1]:lotNumber?lotNumber[1]:'';
    const byId=n?(numeros.get(pgChNumero_(n))||[]):[];
    const byOC=pgChUnicos_(refs(r.oc).flatMap(o=>ordensSPG.get(o)||[]));
    const candidates=pgChUnicos_(byLot.concat(byId,byOC));
    if(!candidates.length)continue;
    const match=candidates.filter(t=>{
      if(pgChTipoFinanceiro_(t.cat)!==kind || !rota(t,r,'').length || !pgChCicloFinanceiro_(t,r.shipment) || !pgChCicloFinanceiro_(t,key.replace(/_/g,' ')))return false;
      if(n && String(t.n)!==n)return false;
      if(byLot.length && !byLot.includes(t))return false;
      if(byOC.length && !byOC.includes(t))return false;
      if(legacy && ((ciclo(t) && legacy[2]!==ciclo(t)) || pgChMarca_(legacy[3])!==pgChMarca_(r.brand) || pgChCD_(legacy[4])!==pgChCD_(r.cd)))return false;
      // O ID explícito pode localizar a OC mesmo sem linha no Controle Geral.
      const s=/^V(\d+)(?:[\/-](\d{2,4}))?$/.exec(pgChNormal_(r.shipment));
      if(s && !pgChCicloFinanceiro_(t,r.shipment))return false;
      if(byLot.includes(t)){
        const linhas=t.costs.filter(c=>pgChNormal_(c.lot)===key);
        if(!linhas.some(c=>pgChCD_(c.cd)===pgChCD_(r.cd) && pgChGraf_(c.printer)===pgChGraf_(r.printer)))return false;
        const ocLote=pgChUnicos_(linhas.flatMap(c=>refs(c.oc)));
        if(ocLote.length && refs(r.oc).length && !refs(r.oc).some(o=>ocLote.includes(o)))return false;
      }
      return true;
    });
    if(match.length!==1){alerta(candidates,r,'oc','OC ou requisição com vínculo divergente; conferir ID, marca, fornecedor e CD');continue;}
    const t=match[0],existing=t.orders.find(o=>o.source&&refs(r.oc).includes(o.oc)&&pgChGraf_(o.printer)===pgChGraf_(r.printer)&&pgChCD_(o.cd)===pgChCD_(r.cd));
    if(existing){
      // BD OC complementa os campos que não existem no SPG, sem sobrescrever
      // número, valor, aprovação, status ou abertura já registrados no SPG.
      existing.id=r.id;existing.req=existing.req||r.req;existing.tri=existing.tri||r.tri;
      if(!(pgChOCCentavos_(existing.value)>0)&&pgChOCCentavos_(r.value)>0){existing.value=r.value;existing.valueSource='oc';}existing.opened=existing.opened||pgChData_(r.opened);
      existing.sent=existing.sent||pgChData_(r.sent);existing.approval=existing.approval||r.approval;
      existing.status=existing.status||r.status;existing.externalRow=r.row;
      existing.method='SPG + BD OC (mesma OC e rota)';
    }else t.orders.push({row:r.row,id:r.id,req:r.req,oc:r.oc,tri:r.tri,system:r.system,printer:pgChGrafNome_(r.printer),cd:pgChCDNome_(r.cd),value:r.value,
      opened:pgChData_(r.opened),sent:pgChData_(r.sent),approval:r.approval,status:r.status,
      source:'oc',valueSource:'oc',method:byLot.length?'ID completo do lote + rota':n?'Chamado no ID + rota':'OC do SPG + rota'});
  }
  pgChCalcCarregar_(dados,tickets);
}

// Reentradas: valores gravados no XLSX, não preços de tabela ou fórmulas sem resultado.
// O índice de cada arquivo é persistido no cache do portal; o XLSX não é convertido nem alterado.
function pgChCalcLista_(parents){
 if(!parents.length)return [];
 const out=[];
 for(let i=0;i<parents.length;i+=20){
  let token;
  do{
   const q='trashed = false and ('+parents.slice(i,i+20).map(id=>"'"+id+"' in parents").join(' or ')+')';
   const res=Drive.Files.list({q,pageSize:1000,pageToken:token,fields:'nextPageToken,files(id,name,mimeType,modifiedTime,size,parents)',supportsAllDrives:true,includeItemsFromAllDrives:true});
   out.push(...(res.files||[]));token=res.nextPageToken;
  }while(token);
 }
 return out;
}
function pgChCalcMetadados_(){
 const raiz='1DKie1AHE7EFHa6roJY2XxE2ZlFhC_lCy', fornecedores='0AGGJfL8y9j2aUk9PVA';
 const pasta=f=>f.mimeType==='application/vnd.google-apps.folder';
 const p1=pgChCalcLista_([raiz]),p2=pgChCalcLista_([fornecedores]).filter(pasta);
 const sub=pgChCalcLista_(p2.map(f=>f.id)).filter(pasta);
 const validadas=p1.filter(f=>pasta(f)&&/^VALIDADO E CONFIRMADO$/.test(pgChNormal_(f.name).replace(/_/g,' ')))
  .concat(sub.filter(f=>/\bREENTRADAS?\b/.test(pgChNormal_(f.name))&&/VALIDAD/.test(pgChNormal_(f.name))));
 const validIds=new Set(validadas.map(f=>f.id));
 const files=p1.concat(pgChCalcLista_([...validIds]));
 const out=[];
 for(const f of files){
  const nome=pgChNormal_(f.name),validado=(f.parents||[]).some(id=>validIds.has(id));
  // Mesmo em pasta de reentradas, exigir chamado explícito e descrição de reentrada.
  // Posigraf (Principal) é nome do fornecedor/molde: não aceitar LIVROS PRINCIPAIS.
  if(!/^CALCULADORA\b/.test(nome)||!/\bREENTRADAS?\b/.test(nome)||/\bLIVROS PRINCIPAIS\b/.test(nome)||!/\.XLS[XM]$/.test(nome))continue;
  const m=/\bCHAMADO\s*[-_:]?\s*(\d+)\b/.exec(nome);
  const p=/^CALCULADORA(?: FORNECEDOR)?\s+(.+?)\s*-\s*LIVROS\b/.exec(nome);
  if(!m||!p||!f.modifiedTime)continue;
  out.push({...f,n:pgChNumero_(m[1]),printer:pgChGraf_(p[1].replace(/\s*\(PRINCIPAL\)\s*$/,'')),validado});
 }
 return out.sort((a,b)=>Number(b.validado)-Number(a.validado)||b.modifiedTime.localeCompare(a.modifiedTime)||a.id.localeCompare(b.id));
}
function pgChCalcXmlText_(s){
 return String(s||'').replace(/&#x([0-9a-f]+);|&#(\d+);|&(amp|lt|gt|quot|apos);/gi,(_,h,d,e)=>h?String.fromCodePoint(parseInt(h,16)):d?String.fromCodePoint(Number(d)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[e.toLowerCase()]||''));
}
function pgChCalcExtrair_(parts){
 const wb=parts['xl/workbook.xml']||'',rels=parts['xl/_rels/workbook.xml.rels']||'';
 const attr=(s,k)=>{const m=new RegExp('(?:^|\\s)'+k+'="([^"]*)"').exec(s);return m?pgChCalcXmlText_(m[1]):'';};
 const sheet=[...wb.matchAll(/<sheet\b([^>]+)\/?>/g)].map(x=>x[1]).find(s=>pgChNormal_(attr(s,'name'))==='CALC GERAL');
 if(!sheet)return [];
 const rel=[...rels.matchAll(/<Relationship\b([^>]+)\/?>/g)].map(x=>x[1]).find(s=>attr(s,'Id')===attr(sheet,'r:id'));
 if(!rel)return [];
 const target=attr(rel,'Target'),path=target.replace(/^\//,'');
 const xml=parts[path.startsWith('xl/')?path:'xl/'+path];
 if(!xml)return [];
 const strings=[...(parts['xl/sharedStrings.xml']||'').matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map(m=>[...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t=>pgChCalcXmlText_(t[1])).join(''));
 const read=(body,cols)=>{
  const result={};
  for(const c of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
   const col=attr(c[1],'r').replace(/\d+$/,'');if(!col||cols&&!cols.has(col))continue;
   const b=c[2]||'',type=attr(c[1],'t'),v=/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(b);
   if(type==='e')continue;
   let value=v?pgChCalcXmlText_(v[1]):'';
   if(type==='s')value=value!==''?strings[Number(value)]||'':'';
   if(type==='inlineStr')value=[...b.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t=>pgChCalcXmlText_(t[1])).join('');
   if(value!=='')result[col]=value;
  }
  return result;
 };
 const nextCol=col=>{let n=0;for(const c of col)n=n*26+c.charCodeAt(0)-64;n++;let s='';while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;};
 let header=null,layout=null,rows=[];
 for(const r of xml.matchAll(/<row\b([^>]*?)>([\s\S]*?)<\/row>/g)){
  const row=Number(attr(r[1],'r'));if(!row)continue;
  if(row<=15&&!layout){
   const values=read(r[2]),entries=Object.entries(values);
   const find=re=>entries.find(([,v])=>re.test(pgChNormal_(v)))?.[0];
   const sku=find(/^(CODIGO )?SKU$/),brand=find(/^MARCA$/),qty=find(/^TOTAL$/),price=find(/^SERVICO\s*\+\s*PAPEL GRAFICA$/);
   if(sku&&brand&&qty&&price){header={sku,brand,qty,price:nextCol(price),row};continue;}
   if(header&&row===header.row+1&&/BRL\s*\/\s*TOTAL/.test(pgChNormal_(values[header.price]))){layout=header;continue;}
  }
  if(!layout||row<=layout.row+2)continue;
  const v=read(r[2],new Set([layout.sku,layout.brand,layout.qty,layout.price]));
  const sku=pgChSku_(v[layout.sku]),brand=pgChMarca_(v[layout.brand]),qty=Number(v[layout.qty]),value=Number(v[layout.price]);
  if(!sku||sku==='0'||!brand||brand==='0'||!Number.isSafeInteger(qty)||qty<=0||!Number.isFinite(value)||value<=0)continue;
  const cents=Math.round(value*100);if(cents>0&&Number.isSafeInteger(cents))rows.push({row,sku,brand,qty,cents});
 }
 return rows;
}
function pgChCalcLerArquivo_(file,folder){
 const nome='PG_CH_CALC_V1_'+file.id+'.json',it=folder.getFilesByName(nome),cached=it.hasNext()?it.next():null;
 if(cached){try{const p=JSON.parse(cached.getBlob().getDataAsString());if(p.modifiedTime===file.modifiedTime&&Array.isArray(p.rows))return p.rows;}catch(e){}}
 if(Number(file.size)>35*1024*1024)return [];
 const blobs=Utilities.unzip(DriveApp.getFileById(file.id).getBlob()),parts={};
 for(const b of blobs){const n=b.getName();if(n==='xl/workbook.xml'||n==='xl/_rels/workbook.xml.rels'||n==='xl/sharedStrings.xml'||/^xl\/worksheets\/sheet\d+\.xml$/.test(n)){
   // Carregar somente a aba CALC Geral após identificar a relação.
   if(!/^xl\/worksheets\/sheet\d+\.xml$/.test(n))parts[n]=b.getDataAsString('UTF-8');
 }}
 const wb=parts['xl/workbook.xml']||'',rels=parts['xl/_rels/workbook.xml.rels']||'';
 const sm=[...wb.matchAll(/<sheet\b[^>]*>/g)].find(m=>/name="CALC Geral"/i.test(m[0]));
 const rid=sm&&/\br:id="([^"]+)"/.exec(sm[0]);
 const rm=rid&&[...rels.matchAll(/<Relationship\b[^>]*>/g)].find(m=>m[0].includes('Id="'+rid[1]+'"'));
 const tgt=rm&&/\bTarget="([^"]+)"/.exec(rm[0]);
 if(tgt){let n=tgt[1].replace(/^\//,'');if(!n.startsWith('xl/'))n='xl/'+n;const b=blobs.find(x=>x.getName()===n);if(b)parts[n]=b.getDataAsString('UTF-8');}
 const rows=pgChCalcExtrair_(parts);
 const content=JSON.stringify({modifiedTime:file.modifiedTime,rows});
 if(cached)cached.setContent(content);else folder.createFile(nome,content,MimeType.PLAIN_TEXT);
 return rows;
}
function pgChCalcVincular_(tickets,files){
 for(const t of tickets.values()){
  if(pgChTipoFinanceiro_(t.cat)!=='REENTRADA')continue;
  t.calculatorCosts=[];
  const groups=new Map();
  for(const it of t.items||[]){
   if(!it.sku||!it.printer||!it.cd||!(it.qty>0))continue;
   const k=[pgChSku_(it.sku),pgChMarca_(it.brand),pgChGraf_(it.printer)].join('|');
   if(!groups.has(k))groups.set(k,[]);groups.get(k).push(it);
  }
  for(const [k,items] of groups){
   const [sku,brand,printer]=k.split('|'),qty=items.reduce((a,i)=>a+i.qty,0);
   const matches=[];
   for(const f of files){
    if(pgChNumero_(t.n)!==f.n||f.printer!==printer)continue;
    const rr=(f.rows||[]).filter(r=>r.sku===sku&&r.brand===brand);
    if(rr.length!==1||rr[0].qty!==qty)continue;
    matches.push({...f,r:rr[0]});
   }
   matches.sort((a,b)=>Number(b.validado)-Number(a.validado)||b.modifiedTime.localeCompare(a.modifiedTime));
   if(!matches.length)continue;
   const best=matches[0];
   // Se versões igualmente prioritárias e de mesmo horário divergem, não presumir custo.
   if(matches.some(m=>m.validado===best.validado&&m.modifiedTime===best.modifiedTime&&m.r.cents!==best.r.cents))continue;
   let prior=0,used=0;
   for(const it of items){
    prior+=it.qty;const cumulative=Math.round(best.r.cents*prior/qty),cents=cumulative-used;used=cumulative;
    t.calculatorCosts.push({sku,brand,printer,cd:pgChCD_(it.cd),qty:it.qty,cents,validado:best.validado,fileId:best.id,fileName:best.name,row:best.r.row,modifiedTime:best.modifiedTime,allocated:items.length>1});
   }
  }
 }
}
function pgChCalcCarregar_(dados,tickets){
 if(Array.isArray(dados.calculadoras)){pgChCalcVincular_(tickets,dados.calculadoras);return;}
 if(typeof Drive==='undefined'||typeof DriveApp==='undefined'||typeof PASTA_CACHE_ID==='undefined')return;
 const needs=new Map();
 for(const t of tickets.values()){
  if(pgChTipoFinanceiro_(t.cat)!=='REENTRADA'||/CANCEL/.test(pgChNormal_(t.status))||t.steps?.Cancelamento?.r)continue;
  const residual=pgChOCsResumo_(t,null).filter(o=>!o.oc&&o.sku);
  for(const o of residual){if(!o.printer)continue;needs.set(pgChNumero_(t.n)+'|'+pgChGraf_(o.printer),true);}
 }
 if(!needs.size)return;
 try{
  const files=pgChCalcMetadados_().filter(f=>needs.has(f.n+'|'+f.printer));
  const folder=DriveApp.getFolderById(PASTA_CACHE_ID),parsed=[],start=Date.now();
  const old=pgChCalcLista_([PASTA_CACHE_ID]),cache=new Map(old.filter(f=>/^PG_CH_CALC_V1_/.test(f.name)).map(f=>[f.name,f]));
  let reads=0,pending=0;
  for(const f of files){
   const saved=cache.get('PG_CH_CALC_V1_'+f.id+'.json');
   if(saved&&Date.parse(saved.modifiedTime)>=Date.parse(f.modifiedTime)){
    try{const p=JSON.parse(DriveApp.getFileById(saved.id).getBlob().getDataAsString());if(p.modifiedTime===f.modifiedTime&&Array.isArray(p.rows)){parsed.push({...f,rows:p.rows});continue;}}catch(e){}
   }
   if(reads>=4||Date.now()-start>35000){pending++;continue;}
   reads++;
   try{parsed.push({...f,rows:pgChCalcLerArquivo_(f,folder)});}catch(e){console.warn('[CH CALC] arquivo '+f.id+' não lido: '+String(e.message||e));pending++;}
  }
  // Não aproveitar uma versão antiga enquanto uma candidata prioritária permanece pendente.
  const complete=parsed.filter(f=>!files.some(x=>x.n===f.n&&x.printer===f.printer&&(Number(x.validado)>Number(f.validado)||x.validado===f.validado&&x.modifiedTime>f.modifiedTime)&&!parsed.some(p=>p.id===x.id)));
  pgChCalcVincular_(tickets,complete);
  console.log('[CH CALC] arquivos elegíveis='+files.length+' lidos/cache='+parsed.length+' pendentes='+pending);
 }catch(e){console.warn('[CH CALC] fontes indisponíveis: '+String(e.message||e));}
}

// Valores monetários em centavos: não interpretar campo vazio como zero.
function pgChOCCentavos_(v){
 if(v===null||v===undefined||v==='')return null;
 if(typeof v==='number')return Number.isFinite(v)&&v>=0?Math.round(v*100):null;
 let s=String(v).trim().replace(/R\$|\s/g,'');
 if(!s)return null;
 if(/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(s))s=s.replace(/\./g,'').replace(',','.');
 else if(/^\d+(?:,\d{1,2})?$/.test(s))s=s.replace(',','.');
 else if(!/^\d+\.\d{1,2}$/.test(s))return null;
 const n=Number(s);return Number.isFinite(n)&&n>=0?Math.round(n*100):null;
}
// Custos sem OC usam chave própria, nunca um número de OC inventado.
function pgChOCsResumo_(t,history){
 if(/CANCEL/.test(pgChNormal_(t.status))||t.steps?.Cancelamento?.r)return [];
 const result=[],routes=new Map(),kind=pgChTipoFinanceiro_(t.cat);
 const route=(p,c)=>pgChGraf_(p)+'|'+pgChCD_(c);
 const refs=v=>pgChTexto_(v).match(/\b\d{3,}\b/g)||[];
 const active=o=>!/CANCEL|REPROV/.test(pgChNormal_((o.status||'')+' '+(o.approval||'')));
 const orders=(t.orders||[]).filter(active),byOC=new Map();
 for(const o of orders){
   const oc=pgChTexto_(o.oc),c=pgChOCCentavos_(o.value);
   if(!/^\d+$/.test(oc)||!(c>0))continue;
   const rank=(o.valueSource||o.source)==='spg'?3:2;
   let old=byOC.get(oc);
   if(!old||rank>old.rank){old={rank,values:new Set()};byOC.set(oc,old);}
   if(rank===old.rank)old.values.add(c);
 }
 for(const it of t.items||[]){const k=route(it.printer,it.cd);if(!routes.has(k))routes.set(k,[]);routes.get(k).push(it);}
 for(const [k,items] of routes){
   const local=orders.filter(o=>route(o.printer,o.cd)===k),known=new Set();
   const push=(it,key,centavos,source,estimated,extra={})=>result.push({key,oc:'',centavos,printer:it.printer||'',cd:it.cd||'',priority:estimated?0:1,source,estimated,sku:it.sku||'',ocRefs:pgChUnicos_((it.spg||[]).flatMap(s=>refs(s.oc)).concat(local.flatMap(o=>refs(o.oc)))),...extra});
   for(const o of local){
     const oc=pgChTexto_(o.oc),v=byOC.get(oc);
     if(!v||v.values.size!==1||known.has(oc))continue;
     known.add(oc);
     result.push({key:'OC|'+oc,oc,centavos:[...v.values][0],printer:o.printer||'',cd:o.cd||'',priority:v.rank,source:v.rank===3?'SPG':'BD OC',estimated:false});
   }
   const fullBD=local.some(o=>known.has(pgChTexto_(o.oc))&&/ID completo do lote|Chamado no ID/.test(o.method||''));
   // Uma solicitação com valor e ID inequívoco pode não ter OC numerada ainda.
   const bdWithoutNumber=local.filter(o=>o.source==='oc'&&!refs(o.oc).length&&pgChOCCentavos_(o.value)>0&&/ID completo do lote|Chamado no ID/.test(o.method||''));
   const bdKeys=new Map();
   for(const o of bdWithoutNumber){
     const key=pgChNormal_(o.id),cents=pgChOCCentavos_(o.value);
     if(!key||local.some(v=>known.has(pgChTexto_(v.oc))&&pgChNormal_(v.id)===key))continue;
     if(!bdKeys.has(key))bdKeys.set(key,{o,values:new Set()});
     bdKeys.get(key).values.add(cents);
   }
   const bdValid=[...bdKeys.values()].filter(v=>v.values.size===1);
   if(!known.size&&bdValid.length===1){
     const v=bdValid[0];
     push(items[0],'BD|'+t.id+'|'+k+'|'+pgChNormal_(v.o.id),[...v.values][0],'BD OC',false,{sku:'',rows:[v.o.row]});
     continue;
   }
   for(const it of items){
     const id='CUSTO|'+t.id+'|'+k+'|'+pgChSku_(it.sku);
     const sp=(it.spg||[]).filter(s=>!s.legacy&&!/CANCEL|REPROV/.test(pgChNormal_(s.ocStatus)));
     const covered=Math.min(it.qty,sp.filter(s=>refs(s.oc).some(n=>known.has(n))).reduce((sum,s)=>sum+(Number(s.q)||0),0));
     if(fullBD||covered>=it.qty&&it.qty>0||known.size&&items.length===1&&sp.every(s=>!refs(s.oc).length))continue;
     if(!known.size&&items.length===1&&sp.length===1&&pgChOCCentavos_(sp[0].ocValue)>0){
       push(it,id,pgChOCCentavos_(sp[0].ocValue),'SPG',false);continue;
     }
     let remaining=Math.max(0,(Number(it.qty)||0)-covered);
     // Aplicar a calculadora somente ao saldo cuja quantidade está comprovada.
     // Uma OC sem cobertura de tiragem identificável não permite somar outra fonte.
     const calc=(t.calculatorCosts||[]).find(c=>c.sku===pgChSku_(it.sku)&&c.brand===pgChMarca_(it.brand)&&c.printer===pgChGraf_(it.printer)&&c.cd===pgChCD_(it.cd));
     if(kind==='REENTRADA'&&calc&&remaining===Number(it.qty)&&!known.size&&calc.qty===remaining){
       push(it,id+'|CALC',calc.cents,calc.validado?'Calculadora validada':'Calculadora do chamado',false,{qty:remaining,reference:{fileId:calc.fileId,fileName:calc.fileName,row:calc.row,modifiedTime:calc.modifiedTime,allocated:calc.allocated}});
       remaining=0;
     }
     const candidates=(t.costs||[]).filter(c=>pgChSku_(c.sku)===pgChSku_(it.sku)&&route(c.printer,c.cd)===k&&!/CANCEL|REPROV/.test(pgChNormal_(c.status)));
     const unique=new Map();
     for(const c of candidates){
       if(refs(c.oc).some(n=>known.has(n))||local.some(o=>known.has(pgChTexto_(o.oc))&&pgChNormal_(o.id)===pgChNormal_(c.lot)))continue;
       const qty=pgChQtd_(c.qty),total=pgChOCCentavos_(c.value),unit=pgChUnitValue_(c.unitValue);
       const cents=total>0?total:unit>0&&qty>0?Math.round(unit*qty*100):null;
       if(!(qty>0&&cents>0))continue;
       const key=pgChNormal_(c.lot)||('LINHA '+c.row),old=unique.get(key),validated=/^(CONCLUID[OA]|VALIDAD[OA]|FINALIZAD[OA])$/.test(pgChNormal_(c.status));
       if(old&&old.validated&&!validated)continue;
       if(old&&old.validated===validated&&(old.qty!==qty||old.cents!==cents)){old.conflict=true;continue;}
       if(!old||validated&&!old.validated)unique.set(key,{qty,cents,row:c.row,validated});
     }
     const valid=[...unique.values()].filter(c=>!c.conflict),qty=valid.reduce((a,c)=>a+c.qty,0),cents=valid.reduce((a,c)=>a+c.cents,0);
     if(remaining>0&&qty>0&&qty<=remaining){
       push(it,id+'|CONTROLE',cents,valid.every(c=>c.validated)?'Controle Geral':'Controle Geral · em validação',false,{rows:valid.map(c=>c.row),qty});
       remaining-=qty;
     }
     if(remaining>0){
       const ref=pgChEstimativaCusto_(history,t,it,kind);
       push(it,id+'|SALDO',ref?Math.round(remaining*ref.unitValue*100):null,ref?'Estimativa · '+ref.level:'Sem referência de custo',!!ref,{qty:remaining,reference:ref||null});
     }else if(!it.qty&&!known.size&&!result.some(x=>x.key===id||x.key.startsWith(id+'|'))){
       push(it,id,null,'Sem tiragem para calcular',false);
     }
   }
 }
 if(!result.length&&!(t.items||[]).length)result.push({key:'CUSTO|'+t.id,oc:'',centavos:null,printer:'',cd:'',source:'Sem itens para calcular',estimated:false});
 return result;
}

function pgChUnitValue_(v){
 if(v===null||v===undefined||String(v).trim()==='')return null;
 if(typeof v==='number')return Number.isFinite(v)&&v>=0?v:null;
 let s=String(v).trim().replace(/R\$|\s/g,'');
 if(s.includes(',')){if(!/^\d+(?:\.\d{3})*,\d+$/.test(s))return null;s=s.replace(/\./g,'').replace(',','.');}
 if(!/^\d+(?:\.\d+)?$/.test(s))return null;
 const n=Number(s);return Number.isFinite(n)&&n>=0?n:null;
}
function pgChComercialItem_(t,it,history){
 const costs=(t.costs||[]).filter(c=>pgChSku_(c.sku)===pgChSku_(it.sku)&&pgChGraf_(c.printer)===pgChGraf_(it.printer)&&pgChCD_(c.cd)===pgChCD_(it.cd)&&/^(CONCLUID[OA]|VALIDAD[OA]|FINALIZAD[OA])$/.test(pgChNormal_(c.status)));
 const costsByLot=new Map();for(const c of costs){const key=pgChNormal_(c.lot)+'|'+pgChSku_(c.sku);const qty=pgChQtd_(c.qty),cents=pgChOCCentavos_(c.value);if(!qty||cents===null)continue;const old=costsByLot.get(key);if(old&&(old.qty!==qty||old.cents!==cents)){old.conflict=true;continue;}if(!old)costsByLot.set(key,{qty,cents,c});}
 const prices=[];
 const refs=v=>(pgChTexto_(v).match(/\b\d{3,}\b/g)||[]);
 const spg=it.spg||[],ocs=pgChUnicos_(spg.filter(s=>!/CANCEL|REPROV/.test(pgChNormal_(s.ocStatus))).flatMap(s=>refs(s.oc)));
 const allowed=new Set((t.orders||[]).filter(o=>pgChGraf_(o.printer)===pgChGraf_(it.printer)&&pgChCD_(o.cd)===pgChCD_(it.cd)&&!/CANCEL|REPROV/.test(pgChNormal_((o.status||'')+' '+(o.approval||'')))).flatMap(o=>refs(o.oc)));
 const linked=[...costsByLot.values()].filter(v=>refs(v.c.oc).some(n=>allowed.has(n))|| (t.orders||[]).some(o=>allowed.has(pgChTexto_(o.oc))&&pgChNormal_(o.id)===pgChNormal_(v.c.lot)&&pgChGraf_(o.printer)===pgChGraf_(it.printer)&&pgChCD_(o.cd)===pgChCD_(it.cd)));
 const qty=linked.filter(v=>!v.conflict).reduce((s,v)=>s+v.qty,0),cents=linked.filter(v=>!v.conflict).reduce((s,v)=>s+v.cents,0),conflict=linked.some(v=>v.conflict)||qty>it.qty;
 const actualQty=!conflict&&qty>0?qty:0;
 return {sku:it.sku,qty:it.qty,pages:it.pages??null,unitValue:actualQty?cents/100/actualQty:null,actualTotal:actualQty?cents/100:null,actualQty,priceConflict:conflict,averageGeneral:pgChMediaHistorica_(history,t,it,false),averagePrinter:pgChMediaHistorica_(history,t,it,true),oc:pgChUnicos_((ocs.length?ocs:costs.flatMap(c=>refs(c.oc))).filter(n=>allowed.has(n)))};
}

 // Histórico de custos validados de reentradas. A data é a conclusão da
 // validação, não uma data de produção presumida. Exclui a própria solicitação.
 function pgChHistoricoCusto_(rows){
  const byKey=new Map(),unique=new Map();
  for(const r of rows||[]){
   const kind=pgChTipoFinanceiro_(r.type);
   if(!kind||kind==='PRINCIPAL'||!/^(CONCLUID[OA]|VALIDAD[OA]|FINALIZAD[OA])$/.test(pgChNormal_(r.status)))continue;
   const date=pgChData_(r.end),qty=pgChQtd_(r.qty),value=pgChOCCentavos_(r.value),sku=pgChSku_(r.sku),brand=pgChMarca_(r.brand),printer=pgChGraf_(r.printer);
   if(!date||!qty||!(value>0)||!sku||!brand||!printer||!r.lotId)continue;
   const ticket=pgChNumero_(r.lot),material=pgChNormal_(r.material);
   const key=[pgChNormal_(r.lotId),sku,brand,printer,pgChCD_(r.cd)].join('|');
   const old=unique.get(key);
   const item={date,qty,value,sku,brand,printer,ticket,key,kind,material};
   if(old&&old.date===date&&(old.qty!==qty||old.value!==value)){old.conflict=true;continue;}
   if(!old||date>old.date)unique.set(key,item);
  }
  for(const r of unique.values()){
   if(r.conflict)continue;
   const keys=r.kind==='REENTRADA'?['S|'+r.brand+'|'+r.sku,'SG|'+r.brand+'|'+r.sku+'|'+r.printer,'B|'+r.brand,'BG|'+r.brand+'|'+r.printer]:[];
   for(const kind of [r.kind,'NAO_PRINCIPAL']){
     const p='E|'+kind+'|';
     keys.push(p+'SG|'+r.brand+'|'+r.sku+'|'+r.printer,p+'S|'+r.brand+'|'+r.sku,p+'MG|'+r.material+'|'+r.printer,p+'M|'+r.material,p+'BG|'+r.brand+'|'+r.printer,p+'B|'+r.brand,p+'G|'+r.printer,p+'*');
   }
   for(const key of keys){if(!byKey.has(key))byKey.set(key,[]);byKey.get(key).push(r);}
  }
  return byKey;
 }
 function pgChMediaHistorica_(idx,t,it,local,asof){
  if(!idx)return null;
  const end=pgChData_(asof)||new Date().toISOString().slice(0,10),d=new Date(end+'T12:00:00Z'),day=d.getUTCDate();
  d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-3);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));const start=d.toISOString().slice(0,10);
  const brand=pgChMarca_(it.brand),sku=pgChSku_(it.sku),printer=pgChGraf_(it.printer),n=pgChNumero_(t.n);
  if(!brand||local&&!printer)return null;
  const keys=local?['SG|'+brand+'|'+sku+'|'+printer,'BG|'+brand+'|'+printer]:['S|'+brand+'|'+sku,'B|'+brand];
  for(const recent of [true,false])for(let i=0;i<keys.length;i++){
   const rows=(idx.get(keys[i])||[]).filter(r=>r.date<=end&&(!recent||r.date>=start)&&(!n||r.ticket!==n));
   const qty=rows.reduce((s,r)=>s+r.qty,0);if(!qty)continue;
   const cents=rows.reduce((s,r)=>s+r.value,0);
   return {unitValue:cents/100/qty,qty,count:rows.length,level:i===0?'SKU':'Marca',period:recent?'3 meses':'Histórico disponível',from:rows.map(r=>r.date).sort()[0],to:rows.map(r=>r.date).sort().pop()};
  }
  return null;
 }

function pgChEstimativaCusto_(history,t,it,kind){
 if(!history||kind==='PRINCIPAL')return null;
 const sku=pgChSku_(it.sku),brand=pgChMarca_(it.brand),printer=pgChGraf_(it.printer);
 const material=(it.attributes?.material||[]).map(pgChNormal_).filter(Boolean);
 const n=pgChNumero_(t.n),today=new Date().toISOString().slice(0,10);
 const start=new Date(today+'T12:00:00Z');start.setUTCMonth(start.getUTCMonth()-3);
 const cutoff=start.toISOString().slice(0,10);
 const levels=[
   ['SG|'+brand+'|'+sku+'|'+printer,'SKU e gráfica'],['S|'+brand+'|'+sku,'SKU'],
   ...material.map(m=>['MG|'+m+'|'+printer,'Material e gráfica']),...material.map(m=>['M|'+m,'Material']),
   ['BG|'+brand+'|'+printer,'Marca e gráfica'],['B|'+brand,'Marca'],['G|'+printer,'Gráfica'],['*','Histórico da categoria']
 ];
 for(const family of [kind,'NAO_PRINCIPAL'].filter(Boolean))for(const [suffix,level] of levels)for(const recent of [true,false]){
   const rows=(history.get('E|'+family+'|'+suffix)||[]).filter(r=>r.ticket!==n&&r.date<=today&&(!recent||r.date>=cutoff));
   const qty=rows.reduce((sum,r)=>sum+r.qty,0),cents=rows.reduce((sum,r)=>sum+r.value,0);
   if(qty>0&&cents>0)return {unitValue:cents/100/qty,qty,count:rows.length,level:level+(family==='NAO_PRINCIPAL'?' · não principal':''),period:recent?'3 meses':'Histórico disponível'};
 }
 return null;
}
