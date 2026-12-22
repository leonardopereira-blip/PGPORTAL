/* Reconciliação exclusiva de Reentradas V1-27. Não consome OCs. */
function pgR27Norm_(v) {
 return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/\s+/g,' ').trim();
}

const PG_R27_FILE_NAME='Calculadoras - Reentradas V1-27.xlsx';
const PG_R27_TYPE='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PG_R27_HASH='f7219248aa24249133c05c7b4c10b7f791fbcf01d7da9470a33f86d692271825';
const PG_R27_BASE_GEN='base-'+PG_R27_HASH;
const PG_R27_SHEET='xl/worksheets/sheet1.xml',PG_R27_TABLE='xl/tables/table1.xml';
function pgR27PastaPrivada_(){
 const prop=PropertiesService.getScriptProperties(), k='PG_R27_PASTA_PRIVADA';
 let id=prop.getProperty(k),folder;
 if(id)folder=DriveApp.getFolderById(id);
 else{folder=DriveApp.getRootFolder().createFolder('PGPORTAL - Custos Reentradas V1-27 (privado)');id=folder.getId();}
 const perm=Drive.Permissions.list(id,{fields:'nextPageToken,permissions(role,type)',supportsAllDrives:true});
 if(perm.nextPageToken||!Array.isArray(perm.permissions)||perm.permissions.length!==1||perm.permissions[0].type!=='user'||perm.permissions[0].role!=='owner')throw Error('O cache financeiro deve ficar no Meu Drive sem compartilhamento.');
 if(!prop.getProperty(k))prop.setProperty(k,id);
 return folder;
}
function pgR27Hash_(blob){
 return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,blob.getBytes()).map(v=>('0'+((v+256)%256).toString(16)).slice(-2)).join('');
}
function pgR27Erro_(code,message){
 const e=Error(message);e.pgR27Code=code;return e;
}
function pgR27Modelo_(){
 const id=PropertiesService.getScriptProperties().getProperty('PG_R27_MODELO_XLSX_ID');
 let visible=false, read=false, denied=false;
 const tried=new Set();
 const checked=f=>{
   const fid=f.getId();if(tried.has(fid))return null;
   tried.add(fid);visible=true;
   try{
     if(f.isTrashed()||f.getSize()>1024*1024)return null;
     const b=f.getBlob();
     read=true;
     return pgR27Hash_(b)===PG_R27_HASH?b:null;
   }catch(_e){denied=true;return null;}
 };
 if(id)try{const blob=checked(DriveApp.getFileById(id));if(blob)return blob;}catch(_e){denied=true;}
 try{
   const it=DriveApp.getFilesByName(PG_R27_FILE_NAME);
   while(it.hasNext()&&tried.size<25){const blob=checked(it.next());if(blob)return blob;}
 }catch(_e){denied=true;}
 // O índice de DriveApp não cobre todas as unidades compartilhadas.
 try{
   const q="trashed = false and name = '"+PG_R27_FILE_NAME+"'";
   const listing=Drive.Files.list({q,fields:'files(id)',pageSize:25,includeItemsFromAllDrives:true,supportsAllDrives:true});
   for(const f of listing.files||[]){const blob=checked(DriveApp.getFileById(f.id));if(blob)return blob;}
 }catch(_e){denied=true;}
 if(read)throw pgR27Erro_('BASE_DIVERGENTE','Nenhuma cópia tem a assinatura do XLSX conferido.');
 if(visible||denied)throw pgR27Erro_('BASE_SEM_ACESSO','O Apps Script não conseguiu ler o XLSX conferido.');
 throw pgR27Erro_('BASE_NAO_LOCALIZADA','O XLSX conferido não apareceu na busca do Drive.');
}
function pgR27Zip_(blob){
 // Utiliza uma cópia e informa o formato do contêiner, sem alterar o XLSX de origem.
 try{return Utilities.unzip(Utilities.newBlob(blob.getBytes(),'application/zip','calculadora.zip'));}
 catch(_e){throw pgR27Erro_('BASE_ZIP','O Apps Script não conseguiu abrir o contêiner ZIP da calculadora.');}
}
function pgR27ZipPath_(p){return String(p||'').replace(/^\/+/, '');}
function pgR27Xml_(parts,path) {
 const f=parts.find(p=>pgR27ZipPath_(p.getName())===path);return f?f.getDataAsString('UTF-8'):'';
}
function pgR27SemPrefixo_(xml) {
 return xml.replace(/<(\/?)[A-Za-z_][\w.-]*:/g,'<$1');
}
function pgR27Attr_(s,key){
 const m=new RegExp('(?:^|\\s)'+key+'="([^"]*)"').exec(s);
 return m?pgChCalcXmlText_(m[1]):'';
}
function pgR27CellValues_(raw,ss) {
 const map={};
 for(const m of raw.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
   const col=pgR27Attr_(m[1],'r').replace(/\d+$/,''),t=pgR27Attr_(m[1],'t'),body=m[2]||'';
   if(!col||t==='e')continue;
   const v=/<v(?:\s[^>]*)?>([^<]*)<\/v>/.exec(body)?.[1];
   if(t==='inlineStr')map[col]=[...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x=>pgChCalcXmlText_(x[1])).join('');
   else if(t==='s'&&v!==undefined)map[col]=ss[Number(v)];
   else if(v!==undefined&&t==='str')map[col]=pgChCalcXmlText_(v);
   else if(v!==undefined&&Number.isFinite(Number(v)))map[col]=Number(v);
 }
 return map;
}
function pgR27Shared_(xml){
 xml=pgR27SemPrefixo_(xml);
 return [...xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map(m=>[...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x=>pgChCalcXmlText_(x[1])).join(''));
}
function pgR27SheetPath_(wb,rel,name) {
 wb=pgR27SemPrefixo_(wb);rel=pgR27SemPrefixo_(rel);
 const sm=[...wb.matchAll(/<sheet\b([^>]+)\/?>/g)].find(x=>pgR27Norm_(pgR27Attr_(x[1],'name'))===name);
 const rid=sm&&pgR27Attr_(sm[1],'r:id');
 const rm=rid&&[...rel.matchAll(/<Relationship\b([^>]+)\/?>/g)].find(x=>pgR27Attr_(x[1],'Id')===rid);
 if(!rm)return '';
 const p=pgR27Attr_(rm[1],'Target').replace(/^\//,'');
 return /^xl\//.test(p)?p:'xl/'+p;
}
function pgR27Basico_(blob){
 const parts=pgR27Zip_(blob),sheet=pgR27Xml_(parts,PG_R27_SHEET),table=pgR27Xml_(parts,PG_R27_TABLE),ss=pgR27Shared_(pgR27Xml_(parts,'xl/sharedStrings.xml'));
 const sheetRows=[...pgR27SemPrefixo_(sheet).matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)],header=pgR27CellValues_(sheetRows[0]?.[2]||'',ss);
 const headers=Array.from({length:43},(_,j)=>header[pgChLetra_(j+1)]);
 const h=['Gráfica','Chamado','Envio','SKU','Tiragem','Custo total (R$)','Descrição'];
 if(!h.every((x,i)=>headers[i]===x)||headers[9]!=='MARCA'||headers[42]!=='Origem do arquivo'||!/\bname="DadosReentradas"/.test(table))throw pgR27Erro_('BASE_LAYOUT','Layout do XLSX inicial mudou.');
 const rows=sheetRows.slice(1).map(x=>{
   const v=pgR27CellValues_(x[2],ss);
   if(v.C!=='V1'||!(v.E>0))throw Error('Linha fora do recorte no arquivo inicial.');
   return {n:v.B,brand:v.J,printer:v.A,sku:v.D,qty:v.E,amount:v.F??null,origin:v.AQ,sourceRow:Number(pgR27Attr_(x[1],'r'))};
 });
 return {parts,sheet,table,sheetRows,headers,rows};
}
function pgR27Validadas_(datasets,tickets,seed){
 const scope=new Map(),protectedKeys=new Set(seed.map(r=>pgR27Key_(r.n,r.brand||'*',r.printer,r.sku))), callsComVal=new Set();
 for(const t of tickets.values())if(pgR27Scope_(t)){
   const n=pgR27OperationalId_(t.n);if(!n)continue;if(scope.has(n)){scope.set(n,null);continue;}
   scope.set(n,t);
 }
 const expected=new Map(),control=new Map(),conflict=new Set();
 for(const [n,t] of scope)if(t)for(const it of t.items||[]){
   const k=pgR27Key_(n,it.brand,it.printer,it.sku);
   if(!k||pgR27Protegido_(protectedKeys,n,it.brand,it.printer,it.sku)||!(it.qty>0))continue;
   if(!expected.has(k))expected.set(k,{n,printer:pgChGraf_(it.printer),dest:new Map(),it});
   const dest=expected.get(k).dest,cd=pgChCD_(it.cd);
   if(!cd||dest.has(cd)){conflict.add(k);continue;}
   dest.set(cd,it.qty);
 }
 for(const r of datasets.cost||[]){
   const n=pgR27OperationalId_(r.lot);
   if(!scope.get(n)||pgR27Norm_(r.type)!=='REENTRADA'||!/^V1[ /.-]*(?:2027|27)$/.test(pgR27Norm_(r.cycle))||!/^(CONCLUID[OA]|VALIDAD[OA]|FINALIZAD[OA])$/.test(pgR27Norm_(r.status)))continue;
   callsComVal.add(n);
   const k=pgR27Key_(n,r.brand,r.printer,r.sku),cd=pgChCD_(r.cd),val=pgChOCCentavos_(r.value),qty=pgChQtd_(r.qty);
   if(!expected.has(k)||!r.lotId||!cd||!(val>0)||!(qty>0))continue;
   if(!control.has(k))control.set(k,new Map());
   const dest=control.get(k),old=dest.get(cd),date=pgChData_(r.end);
   if(!date){conflict.add(k);continue;}
   // Uma rota não pode somar duas validações conflitantes.
   if(old&&(old.qty!==qty||old.val!==val)){conflict.add(k);continue;}
   dest.set(cd,{qty,val,brand:r.brand,sku:r.sku,printer:r.printer});
 }
 const wanted=new Map();
 for(const [k,v] of expected){
   const c=control.get(k);
   if(!c||conflict.has(k)||c.size!==v.dest.size||[...v.dest].some(([cd,q])=>c.get(cd)?.qty!==q))continue;
   wanted.set(k,{...v,qty:[...c.values()].reduce((a,b)=>a+b.qty,0),cents:[...c.values()].reduce((a,b)=>a+b.val,0)});
 }
 if(!wanted.size)return {rows:[],callsComVal,pending:0};
 const pairs=new Set([...wanted.values()].map(x=>x.n+'|'+x.printer));
 const files=pgChCalcMetadados_().filter(f=>pairs.has(f.n+'|'+f.printer));
 const folder=pgR27PastaPrivada_(), candidates=new Map();
 let scans=0,pending=0;
 for(const f of files){
   const cacheName='PG_R27_XLSX_'+f.id+'.json',it=folder.getFilesByName(cacheName),save=it.hasNext()?it.next():null;
   let parsed=null;
   if(save){try{const data=JSON.parse(save.getBlob().getDataAsString());if(data.rev===f.modifiedTime&&Array.isArray(data.rows))parsed=data.rows;}catch(_e){}}
   if(!parsed){
     if(scans>=4){pending++;continue;}
     scans++;
     try{
       parsed=pgR27LerCalc_(f);
       const data=JSON.stringify({rev:f.modifiedTime,rows:parsed});
       if(save)save.setContent(data);else folder.createFile(cacheName,data,MimeType.PLAIN_TEXT);
     }catch(_e){pending++;continue;}
   }
   for(const x of parsed){
     const k=pgR27Key_(f.n,x.brand,f.printer,x.sku),v=wanted.get(k);
     if(!v||v.qty!==x.qty||v.cents!==pgR27MoneyCents_(x.amount))continue;
     if(!candidates.has(k))candidates.set(k,[]);
     candidates.get(k).push({n:f.n,brand:x.brand,printer:v.it.printer,sku:x.sku,qty:x.qty,amount:x.amount,confirmed:true,origin:f.name,sourceRow:x.row,cells:x.cells,desc:x.desc,
       validatedFolder:f.validado,revision:f.modifiedTime,sourceId:f.id});
   }
 }
 const match=[];
 for(const [k,list] of candidates){
   list.sort((a,b)=>Number(b.validatedFolder)-Number(a.validatedFolder)||b.revision.localeCompare(a.revision)||a.sourceId.localeCompare(b.sourceId));
   const winner=list[0];
   if(list.filter(r=>r.sourceId===winner.sourceId).length>1)continue;
   if(files.some(f=>f.n===winner.n&&f.printer===pgChGraf_(winner.printer)&&(Number(f.validado)>Number(winner.validatedFolder)||(f.validado===winner.validatedFolder&&f.modifiedTime>winner.revision))))continue;
   match.push(winner);
 }
 return {rows:match,callsComVal,pending};
}
function pgR27LerCalc_(f){
 if(Number(f.size)>35*1024*1024)throw Error('Calculadora acima do limite de leitura.');
 const parts=pgR27Zip_(DriveApp.getFileById(f.id).getBlob());
 const wb=pgR27Xml_(parts,'xl/workbook.xml'), rel=pgR27Xml_(parts,'xl/_rels/workbook.xml.rels'), ss=pgR27Shared_(pgR27Xml_(parts,'xl/sharedStrings.xml'));
 const path=pgR27SheetPath_(wb,rel,'CALC GERAL'),xml=pgR27SemPrefixo_(pgR27Xml_(parts,path));
 if(!xml)return [];
 let layout=null;const h={};
 const result=[];
 for(const m of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)){
   const i=Number(pgR27Attr_(m[1],'r'));
   if(i>=2&&i<=4){h[i]=pgR27CellValues_(m[2],ss);continue;}
   if(i<=5)continue;
   if(!layout){
     const label=h[3]||{},unit=h[4]||{};
     const get=re=>Object.keys(label).find(k=>re.test(pgR27Norm_(label[k])));
     const sku=get(/^(CODIGO )?SKU$/),brand=get(/^MARCA$/),qty=get(/^TOTAL$/),desc=get(/^DESCRICAO/),money=get(/^SERVICO\s*\+\s*PAPEL GRAFICA$/);
     if(!sku||!brand||!qty||!money)return [];
     const p=(s)=>s.split('').reduce((a,c)=>a*26+c.charCodeAt(0)-64,0);
     const total=pgChLetra_(p(money)+1);
     if(!/BRL\s*\/\s*TOTAL/.test(pgR27Norm_(unit[total])))return [];
     const cellKey={};let g='',n='';
     for(let j=1;j<=p(total)+5;j++){
       const col=pgChLetra_(j);
       if(h[2]?.[col]){g=h[2][col];n='';}
       if(label[col])n=label[col];
       if(!g||!n)continue;
       const fields=unit[col]?[g,n,unit[col]]:[n];
       cellKey[col]=pgR27Norm_(fields.join(' / '));
     }
     layout={sku,brand,qty,total,desc,cellKey};
   }
   const v=pgR27CellValues_(m[2],ss),sku=v[layout.sku],qty=v[layout.qty],amount=v[layout.total],brand=v[layout.brand];
   if(!sku||sku===0||!brand||!(qty>0)||!(pgR27MoneyCents_(amount)>0))continue;
   const cells={};for(const [col,key] of Object.entries(layout.cellKey))if(v[col]!==undefined)cells[key]=v[col];
   result.push({row:i,sku,brand,qty,amount,desc:v[layout.desc]??'',cells});
 }
 return result;
}
// Exceções históricas aprovadas: só estes seis usam o consolidado de calculadoras validado.
const PG_R27_CALCULADORAS_FINAL = new Set(['2846','2912','2913','2934','3145','3168']);
function pgR27Preparar_(datasets,tickets){
 const snapshot={rows:[...tickets.values()]};
 const values=pgR27ComEstimativaAberta_(null,datasets.spg,snapshot);
 return {values,added:[]};
}
function pgR27Admin_(){
 // Não usar o usuário efetivo do deploy para autorizar acesso pela interface.
 const email=String(Session.getActiveUser().getEmail()||'').trim().toLowerCase();
 if(!email)throw Error('Acesso negado.');
 pgChJsonAdmin_();
}
const PG_R27_OC_REV=1;
function pgR27OCSPG_(spg){
 const scoped=new Map(), claims=new Map(), accepted=new Map(), rejected=new Set();
 for(const r of spg||[]){
   const n=pgR27OperationalId_(r.n);
   if(!n||pgChData_(r.canceled)||/CANCEL/.test(pgR27Norm_(r.status)))continue;
   const ids=[...new Set(String(r.oc||'').match(/\b[1-9]\d*\b/g)||[])].sort();
   for(const id of ids){
     if(!claims.has(id))claims.set(id,new Set());
     claims.get(id).add(n+'|'+pgR27Norm_(r.edition)+'|'+pgR27Norm_(r.cat));
   }
   if(!pgR27Scope_(r))continue;
   if(!scoped.has(n))scoped.set(n,{routes:new Map(),conflict:false});
   const v=scoped.get(n),cents=pgChOCCentavos_(r.ocValue);
   if(!ids.length){if(cents>0)v.conflict=true;continue;}
   const key=ids.join('|');
   if(!v.routes.has(key))v.routes.set(key,{ids,cents:new Set(),invalid:false});
   const group=v.routes.get(key);
   if(!/^CONCLUID[OA]$/.test(pgR27Norm_(r.ocStatus)))group.invalid=true;
   if(cents>0)group.cents.add(cents);
 }
 for(const [n,v] of scoped){
   if(!v.routes.size&&!v.conflict)continue;
   const g=[...v.routes.values()][0];
   if(v.conflict||v.routes.size!==1||g.invalid||g.cents.size!==1||g.ids.some(x=>claims.get(x)?.size!==1)){rejected.add(n);continue;}
   accepted.set(n,{n,cents:[...g.cents][0],refs:g.ids});
 }
 return {accepted,rejected};
}
function pgR27AplicarOCSPG_(rows,oc){
 const valued=new Set(rows.filter(r=>typeof r.amount==='number').map(r=>pgR27OperationalId_(r.n)));
 const applied=new Map([...oc.accepted].filter(([n])=>!valued.has(n)));
 const moneyRows=rows.filter(r=>!applied.has(pgR27OperationalId_(r.n)));
 for(const o of applied.values())moneyRows.push({n:o.n,amount:o.cents/100,ocSpg:o.refs});
 const rejected=[...oc.rejected].filter(n=>!valued.has(n));
 return {moneyRows,applied,rejected,addCents:[...applied.values()].reduce((s,x)=>s+x.cents,0)};
}
function pgR27PorChamado_(rows,projections,pending,real){
 const by=new Map();
 const entry=n=>{if(!by.has(n))by.set(n,{n,real:null,estimate:null,pending:false,raw:0});return by.get(n);};
 for(const r of rows){
   const n=pgR27OperationalId_(r.n);if(!n)continue;
   const v=entry(n);
   if(typeof r.amount==='number'){v.raw+=r.amount;v.real=0;v.source=r.ocSpg?'OC do SPG':'Calculadora';if(r.ocSpg)v.oc=r.ocSpg;}
   else v.pending=true;
 }
 for(const [n,cents] of projections||[])entry(n).estimate=cents;
 for(const n of pending||[])entry(n).pending=true;
 const ordered=[...by.values()].sort((a,b)=>Number(a.n)-Number(b.n));
 const priced=ordered.filter(v=>v.real!==null);
 let running=0,closed=0;
 for(let k=0;k<priced.length;k++){
   const v=priced[k];running+=v.raw;
   const next=k===priced.length-1?real:pgR27MoneyCents_(running);
   v.real=next-closed;closed=next;
   if(v.real<0)throw Error('Rateio de centavos por chamado inconsistente.');
 }
 return ordered.map(({raw,...r})=>r);
}
const PG_R27_PTR='PG_R27_JSON_PUBLICADO_V1';
function pgR27Refs_(){
 const raw=PropertiesService.getScriptProperties().getProperty(PG_R27_PTR);
 if(!raw)return [];
 const refs=JSON.parse(raw);
 if(!Array.isArray(refs))throw Error('Índice de custos inválido.');
 return refs;
}
function pgR27SumValid_(v){
 if(!v||![v.real,v.estimate,v.total].every(x=>Number.isSafeInteger(x)&&x>=0)||v.total!==v.real+v.estimate)return false;
 if(!Array.isArray(v.byCall))return true; // compatibilidade com gerações anteriores
 const keys=new Set();let real=0,est=0;
 for(const r of v.byCall){
   if(!pgR27OperationalId_(r.n)||keys.has(r.n)||r.real!=null&&r.estimate!=null||
      ![r.real,r.estimate].every(x=>x==null||Number.isSafeInteger(x)&&x>=0))return false;
   keys.add(r.n);real+=r.real||0;est+=r.estimate||0;
 }
 return real===v.real&&est===v.estimate;
}
function pgR27Salvar_(result,custos,token){
 if(!pgR27SumValid_(custos.values))throw Error('Valores de custos não fecham.');
 const props=PropertiesService.getScriptProperties();
 const leaseOk=()=>{const lease=JSON.parse(props.getProperty(PG_CH_JSON_LEASE)||'null');return lease?.token===token&&lease.until>Date.now();};
 const old=pgR27Refs_();
 if(!leaseOk()||old.some(r=>r.gen===result.gen||r.now>result.now))return;
 const x=pgChJsonWrite_(pgR27PastaPrivada_(),'custos_reentradas_v127_'+result.gen+'.json',custos);
 try{
   const readback=pgChJsonRead_(x.id);
   if(!pgR27SumValid_(readback.values)||JSON.stringify(readback.values)!==JSON.stringify(custos.values)||!leaseOk())throw Error('Apuração não pôde ser confirmada.');
   const next=[{gen:result.gen,now:result.now,r27:x.id},...old].slice(0,3);
   props.setProperty(PG_R27_PTR,JSON.stringify(next));
 }catch(e){
   try{DriveApp.getFileById(x.id).setTrashed(true);}catch(_e){}
   throw e;
 }
 old.slice(2).forEach(r=>{try{DriveApp.getFileById(r.r27).setTrashed(true);}catch(_e){}});
}
function pgR27PublicData_(gen){
 const refs=[...pgR27Refs_(),...pgChJsonRefs_()];
 for(const rec of refs.filter(r=>r.r27&&(!gen||r.gen===gen))){
   try{
     const d=pgChJsonRead_(rec.r27);
     if(pgR27SumValid_(d.values)&&Array.isArray(d.added))
       return {gen:rec.gen,at:rec.now,values:d.values,added:d.added,stale:Date.now()-Date.parse(rec.now)>2*60*60*1000};
   }catch(e){console.warn('[REENTRADA V1-27] snapshot ignorado: '+String(e.message||e));}
 }
 return null;
}
// Reaproveita projeções já publicadas: a edição é confirmada no SPG,
// pois a versão anterior do resumo da Central não guardava esse campo.
function pgR27ProjecoesExistentes_(snapshot,spg,seed,control){
 const known=new Set(seed.map(r=>pgR27OperationalId_(r.n)));
 const validated=new Set((control||[]).filter(r=>pgR27Norm_(r.type)==='REENTRADA'&&
   /^V1[ /.-]*(?:2027|27)$/.test(pgR27Norm_(r.cycle))&&/^(CONCLUID[OA]|VALIDAD[OA]|FINALIZAD[OA])$/.test(pgR27Norm_(r.status)))
   .map(r=>pgR27OperationalId_(r.lot)));
 const source=new Map(), cache=new Map();
 for(const r of spg||[]){
   const n=pgR27OperationalId_(r.n);if(!n)continue;
   if(!source.has(n))source.set(n,[]);source.get(n).push(r);
 }
 for(const r of snapshot.rows||[]){
   const n=pgR27OperationalId_(r.n);if(!n||r.legacy||pgR27Norm_(r.cat)!=='REENTRADA')continue;
   if(cache.has(n)){cache.set(n,null);continue;}cache.set(n,r);
 }
 const route=r=>[pgChSku_(r.sku),pgChGraf_(r.printer),pgChCD_(r.cd)].join('|');
 const record=(map,k,q)=>map.set(k,(map.get(k)||0)+q);
 let cents=0, estimatedCalls=0,pendingCalls=0, eligible=0;
 const projected=new Map(), pending=[];
 for(const [n,rs] of source){
   const active=rs.filter(r=>!pgChData_(r.canceled)&&!/CANCEL/.test(pgR27Norm_(r.status)));
   if(!active.some(pgR27Scope_)||known.has(n))continue;
   eligible++;
   const t=cache.get(n);
   if(!t||t.canceled||/CANCEL/.test(pgR27Norm_(t.status))||validated.has(n)||active.some(r=>!pgR27Scope_(r)||pgChData_(r.cost))){
     pending.push(n);pendingCalls++;continue;
   }
   const current=new Map(), candidates=new Map(), kits=new Set(), used=new Set();
   let valid=true,value=0;
   for(const r of active){
     const routeKey=route(r),key=[pgChSku_(r.sku),pgChCD_(r.cd),r.kit].join('|'),qty=pgChQtd_(r.qty)||pgChQtd_(r.sub);
     if(!pgChSku_(r.sku)||!pgChCD_(r.cd)||kits.has(key)||!(qty>0)){valid=false;break;}
     kits.add(key);record(current,routeKey,qty);
   }
   const xs=t.ocValues||[];
   if(xs.some(x=>x.estimated!==true||!/^(Estimativa · )/.test(x.source)))valid=false;
   for(const x of xs){
     const k=route(x);
     if(typeof x.key!=='string'||!x.key||used.has(x.key)||!current.has(k)||!Number.isSafeInteger(x.centavos)||x.centavos<=0||!(x.qty>0)){
       valid=false;break;
     }
     used.add(x.key);record(candidates,k,x.qty);value+=x.centavos;
   }
   if(!valid||current.size!==candidates.size||[...current].some(([k,q])=>q!==candidates.get(k))||!(value>0)){
     pending.push(n);pendingCalls++;continue;
   }
   projected.set(n,value);cents+=value;estimatedCalls++;
 }
 return {cents,estimatedCalls,pendingCalls,eligible,projected,pending};
}
function pgR27SomenteSPGPendentes_(values,spg){
 const source=new Map();
 for(const r of spg||[]){
   if(!pgR27Scope_(r)||pgChData_(r.canceled))continue;
   const n=pgR27OperationalId_(r.n);
   if(!n)continue;
   if(!source.has(n))source.set(n,[]);
   source.get(n).push(r);
 }
 const settled=new Map((values.byCall||[]).filter(r=>r.real!=null).map(r=>[r.n,{...r}]));
 const unresolved=new Map((values.byCall||[]).filter(r=>r.real==null).map(r=>[r.n,{...r,estimate:null,pending:true}]));
 for(const [n,rs] of source){
   if(settled.has(n))continue;
   // OC concluída é apurada apenas pelo fluxo de custo real já existente.
   const closed=rs.some(r=>/^CONCLUID[OA]$/.test(pgR27Norm_(r.ocStatus)));
   const amounts=new Set(rs.map(r=>pgChOCCentavos_(r.ocValue)).filter(v=>v>0));
   const estimate=!closed&&amounts.size===1?[...amounts][0]:null;
   unresolved.set(n,{n,real:null,estimate,pending:true});
 }
 const byCall=[...settled.values(),...unresolved.values()].sort((a,b)=>Number(a.n)-Number(b.n));
 const estimate=byCall.reduce((n,r)=>n+(r.estimate||0),0);
 return {...values,estimate,total:values.real+estimate,byCall,
   estimatedCalls:byCall.filter(r=>r.estimate!=null).length,pendingCalls:byCall.filter(r=>r.pending).length};
}
function pgR27EstimativaAberta_(values,spg,snapshot){
 const byNumber=new Map();
 for(const r of spg||[]){
   const n=pgR27OperationalId_(r.n);
   if(!n)continue;
   if(!byNumber.has(n))byNumber.set(n,[]);
   byNumber.get(n).push(r);
 }
 const estimates=new Map(), conflicting=new Set();
 for(const t of snapshot?.rows||[]){
   const n=pgR27OperationalId_(t.n),rs=byNumber.get(n);
   if(!rs?.length||t.legacy||pgR27Norm_(t.cat)!=='REENTRADA'||pgR27Norm_(t.shipment)!=='V1'||
      /CONCLU|CANCEL|FINALIZ|ENCERR|ENTREGUE/.test(pgR27Norm_(t.status)))continue;
   if(rs.some(r=>!pgR27Scope_(r)||String(r.id||'').trim().toLowerCase()!==String(t.id||'').toLowerCase()||
      pgChData_(r.closed)||pgChData_(r.canceled)||!pgR27Norm_(r.status)||
      /CONCLU|CANCEL|FINALIZ|ENCERR|ENTREGUE/.test(pgR27Norm_(r.status))||String(r.oc||'').trim()||
      /CONCLU|APROV/.test(pgR27Norm_(r.ocStatus))))continue;
   const os=t.ocValues||[];
   if(os.some(o=>!o.estimated&&o.centavos>0||o.oc||(o.ocRefs||[]).length))continue;
   const parts=new Map();let valid=true;
   for(const o of os){
     if(!o.estimated)continue;
     if(!o.key||!Number.isSafeInteger(o.centavos)||o.centavos<=0||
       parts.has(o.key)&&parts.get(o.key)!==o.centavos){valid=false;break;}
     parts.set(o.key,o.centavos);
   }
   const cents=[...parts.values()].reduce((a,b)=>a+b,0);
   if(!valid||!Number.isSafeInteger(cents)||!cents)continue;
   if(estimates.has(n))conflicting.add(n);
   estimates.set(n,cents);
 }
 const byCall=(values.byCall||[]).map(r=>r.real!=null||r.estimate!=null||conflicting.has(r.n)||!estimates.has(r.n)
   ?r:{...r,estimate:estimates.get(r.n),estimateSource:'Histórico da carteira',pending:true});
 const estimate=byCall.reduce((s,r)=>s+(r.estimate||0),0);
 return {...values,byCall,estimate,total:values.real+estimate,estimatedCalls:byCall.filter(r=>r.estimate!=null).length,
   pendingCalls:byCall.filter(r=>r.pending).length};
}
const PG_R27_CORTE_OC_SPG='2026-12-14';
function pgR27ChamadosNovos_(spg,snapshot){
 const out=new Set();
 for(const r of spg||[]){
   const n=pgR27OperationalId_(r.n),created=pgChData_(r.created);
   if(n&&pgR27Scope_(r)&&created&&created>=PG_R27_CORTE_OC_SPG)out.add(n);
 }
 for(const t of snapshot?.rows||[]){
   const n=pgR27OperationalId_(t.n),created=pgChData_(t.created);
   if(n&&pgR27Norm_(t.cat)==='REENTRADA'&&pgR27Norm_(t.shipment)==='V1'&&created&&created>=PG_R27_CORTE_OC_SPG)out.add(n);
 }
 return out;
}
function pgR27RealComCorte_(values,spg,snapshot){
 const novos=pgR27ChamadosNovos_(spg,snapshot),oc=pgR27OCSPG_(spg).accepted;
 const map=new Map((values.byCall||[]).map(r=>[r.n,{...r}]));
 for(const n of novos){
   const o=oc.get(n);
   map.set(n,o?{n,real:o.cents,estimate:null,oc:o.refs,pending:false,source:'OC do SPG'}:
     {n,real:null,estimate:null,pending:true});
 }
 const byCall=[...map.values()].sort((a,b)=>Number(a.n)-Number(b.n));
 const real=byCall.reduce((a,r)=>a+(r.real||0),0);
 return {...values,byCall,real,validatedCalls:byCall.filter(r=>r.real!=null).length};
}
function pgR27NumeroChaveBDOC_(key){
 const m=/^REENTRADA[^_]*_20\d\d_[^_]+_[^_]+_(\d+)(?:_|$)/.exec(pgR27Norm_(key));
 return m?pgR27OperationalId_(m[1]):'';
}
function pgR27HistoricoSoPainel_(values,spg,snapshot,ocRows){
 const rows=snapshot?.rows||[],minimum=Number(snapshot?.counts?.spg)||0;
 if(!Array.isArray(spg)||!spg.length||minimum&&spg.length<minimum*0.97)return values;
 const present=new Set(spg.map(r=>pgR27OperationalId_(r.n))), historical=new Set();
 for(const t of rows){
  const n=pgR27OperationalId_(t.n),d=pgChData_(t.created);
  if(n&&t.id==='PAINEL-'+n&&t.legacy&&!present.has(n)&&d&&d<PG_R27_CORTE_OC_SPG&&
    pgR27Norm_(t.cat)==='REENTRADA'&&pgR27Norm_(t.shipment)==='V1'&&!/CANCEL/.test(pgR27Norm_(t.status)))historical.add(n);
 }
 if(!historical.size)return values;
 const byOC=new Map(),bad=new Set(),found=new Map();
 for(const r of ocRows||[]){
  const n=pgR27NumeroChaveBDOC_(r.id);
  if(!n||pgR27Norm_(r.type)!=='REENTRADA'||!/^V1[ /.-]*(?:27|2027)$/.test(pgR27Norm_(r.shipment)))continue;
  const ref=pgR27Norm_(r.oc),cents=pgChOCCentavos_(r.value);
  if(!/^\d{4,}$/.test(ref)||!(cents>0)||/CANCEL|REJEIT|REPROV/.test(pgR27Norm_((r.status||'')+' '+(r.approval||''))))continue;
  if(!/^CONCLUID[OA]$/.test(pgR27Norm_(r.status))&&!/^APROVAD[OA]$/.test(pgR27Norm_(r.approval)))continue;
  const old=byOC.get(ref);
  if(old&&(old.n!==n||old.cents!==cents)){bad.add(ref);continue;}
  byOC.set(ref,{n,cents});
 }
 for(const [oc,r] of byOC){
  if(bad.has(oc)||!historical.has(r.n))continue;
  if(!found.has(r.n))found.set(r.n,{n:r.n,real:0,estimate:null,oc:[],source:'Solicitação e geração de OCs',pending:false});
  const out=found.get(r.n);out.real+=r.cents;out.oc.push(oc);
 }
 const mapped=new Map((values.byCall||[]).map(r=>[r.n,r]));
 for(const n of historical)mapped.set(n,found.get(n)||{n,real:null,estimate:null,pending:true});
 const byCall=[...mapped.values()].sort((a,b)=>Number(a.n)-Number(b.n)),real=byCall.reduce((a,r)=>a+(r.real||0),0);
 return {...values,byCall,real,validatedCalls:byCall.filter(r=>r.real!=null).length};
}
function pgR27ComEstimativaAberta_(values,spg,snapshot,calculadoras){
 if(!Array.isArray(spg)||!spg.length||Number(snapshot?.counts?.spg)>spg.length/0.97)
   throw Error('Leitura do SPG incompleta.');
 const rows=calculadoras ?? pgR27Basico_(pgR27Modelo_()).rows;
 const calc=new Map(),chaves=new Set();
 for(const r of rows){
   const n=pgR27OperationalId_(r.n);
   if(!PG_R27_CALCULADORAS_FINAL.has(n))continue;
   const k=pgR27Key_(n,r.brand,r.printer,r.sku),cents=pgR27MoneyCents_(r.amount);
   if(!k||chaves.has(k)||!(cents>0))throw Error('Calculadora validada com linha inconsistente: '+n);
   chaves.add(k);calc.set(n,(calc.get(n)||0)+cents);
 }
 const ocs=pgR27OCSPG_(spg).accepted,scope=new Map();
 for(const r of spg){
   if(!pgR27Scope_(r)||pgChData_(r.canceled))continue;
   const n=pgR27OperationalId_(r.n);
   if(!n)continue;
   if(!scope.has(n))scope.set(n,[]);
   scope.get(n).push(r);
 }
 const byCall=[];
 for(const [n,rs] of scope){
   const o=ocs.get(n),aberto=rs.every(r=>!pgChData_(r.closed)&&!/CONCLU|CANCEL|FINALIZ|ENCERR|ENTREGUE/.test(pgR27Norm_(r.status)));
   const temOc=rs.some(r=>String(r.oc||'').trim()||/CONCLU|APROV/.test(pgR27Norm_(r.ocStatus)));
   if(PG_R27_CALCULADORAS_FINAL.has(n)&&!calc.has(n))throw Error('Calculadora final indisponível: '+n);
   const calculado=PG_R27_CALCULADORAS_FINAL.has(n)?calc.get(n):null;
   if(calculado!=null){byCall.push({n,real:calculado,estimate:null,pending:false,source:'Calculadora final validada'});continue;}
   if(o){byCall.push({n,real:o.cents,estimate:null,oc:o.refs,pending:false,source:'OC do SPG'});continue;}
   const amounts=new Set(rs.map(r=>pgChOCCentavos_(r.ocValue)).filter(v=>v>0));
   const estimate=aberto&&!temOc&&amounts.size===1?[...amounts][0]:null;
   byCall.push({n,real:null,estimate,estimateSource:estimate==null?'':'Valor no SPG sem OC',pending:true});
 }
 byCall.sort((a,b)=>Number(a.n)-Number(b.n));
 const real=byCall.reduce((s,r)=>s+(r.real||0),0),estimate=byCall.reduce((s,r)=>s+(r.estimate||0),0);
 const out=pgR27EstimativaAberta_({real,estimate,total:real+estimate,byCall,
   validatedCalls:byCall.filter(r=>r.real!=null).length,estimatedCalls:byCall.filter(r=>r.estimate!=null).length,
   pendingCalls:byCall.filter(r=>r.pending).length,costPolicy:'SPG-OC-e-seis-calculadoras-v1'},spg,snapshot);
 if(!pgR27SumValid_(out))throw Error('Apuração não conciliada.');
 return out;
}
function pgR27ResumoSPG_(values){
 try{
   const source=pgChLerFonte_('spg'),snapshot=pgChSnapshot_();
   return pgR27ComEstimativaAberta_(values,source.rows,snapshot);
 }catch(e){
   console.warn('[REENTRADA V1-27] não foi possível apurar: '+String(e.message||e));
   if(values?.costPolicy==='SPG-OC-e-seis-calculadoras-v1'&&pgR27SumValid_(values))
     return {...values,spgUnavailable:true,stale:true};
   return null;
 }
}
// Somente leitura para quem já acessa o portal interno. Geração e XLSX seguem restritos ao administrador.
function pgR27Leitor_(){
 const email=String(Session.getActiveUser().getEmail()||'').trim().toLowerCase();
 return /^[^@\s]+@arcoeducacao\.com\.br$/.test(email);
}
function pgR27PodeExtrair_(){try{pgR27Admin_();return true;}catch(_e){return false;}}
function getResumoReentradasV127(){
 if(!pgR27Leitor_())return {allowed:false};
 const d=pgR27UiRead_();
 if(d)return {allowed:true,available:true,...d.values,gen:d.gen,at:d.at,canExport:pgR27PodeExtrair_()};
 let last=null;try{last=pgR27PublicData_();}catch(_e){}
 return last?{allowed:true,available:true,...last.values,gen:last.gen,at:last.at,stale:true,canExport:pgR27PodeExtrair_()}:{allowed:true,available:false,reason:'BASE_LEITURA'};
}
function pgR27Escape_(s){
 return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function pgR27AppendXlsx_(blob,added){
 if(!added.length)return blob;
 const b=pgR27Basico_(blob), lastRow=b.sheetRows.at(-1), oldN=Number(pgR27Attr_(lastRow[1],'r')), newN=oldN+added.length;
 if(!oldN||newN>1048576)throw Error('A tabela excede o limite do Excel.');
 const styles={};
 for(const m of lastRow[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
   const k=pgR27Attr_(m[1],'r').replace(/\d+$/,''), s=pgR27Attr_(m[1],'s');if(k&&/^\d+$/.test(s))styles[k]=s;
 }
 const rows=added.map((r,i)=>{
   const j=oldN+i+1;
   const vals=b.headers.map((h,k)=>k<7?[r.printer,Number(r.n),'V1',String(r.sku),r.qty,r.amount,r.desc][k]:k===9?r.brand:k===42?r.origin:r.cells?.[pgR27Norm_(h)]);
   return '<row r="'+j+'">'+vals.map((v,c)=>{
     if(v===undefined||v===null||v==='')return '';
     const l=pgChLetra_(c+1), style=styles[l];
     return '<c r="'+l+j+'"'+(style?' s="'+style+'"':'')+(typeof v==='number'?' t="n"><v>'+v+'</v>':' t="inlineStr"><is><t xml:space="preserve">'+pgR27Escape_(v)+'</t></is>')+'</c>';
   }).join('')+'</row>';
 }).join('');
 const refs=x=>x.replace(new RegExp('ref="A1:AQ'+oldN+'"','g'),'ref="A1:AQ'+newN+'"');
 const close=/<\/((?:[A-Za-z_][\w.-]*:)?)(sheetData)>/.exec(b.sheet);
 if(!close)throw Error('Não foi possível anexar linhas ao modelo XLSX.');
 const qualified=close[1]?rows.replace(/<(\/?)(row|c|v|is|t)\b/g,'<$1'+close[1]+'$2'):rows;
 const sh=refs(b.sheet.replace(close[0],()=>qualified+close[0])),table=refs(b.table);
 if(!table.includes('ref="A1:AQ'+newN+'"'))throw Error('A tabela do modelo não foi atualizada.');
 return Utilities.zip(b.parts.map(p=>{
   const n=pgR27ZipPath_(p.getName()),content=n===PG_R27_SHEET?sh:n===PG_R27_TABLE?table:null;
   return content===null?p:Utilities.newBlob(content,'application/xml',n);
 }),'Calculadoras - Reentradas V1-27.xlsx').setContentType(PG_R27_TYPE);
}
function extrairReentradasV127Xlsx(gen){
 pgR27Admin_();
 if(gen!==PG_R27_BASE_GEN&&(typeof gen!=='string'||!/^[a-f0-9-]{36}$/i.test(gen)))throw Error('Atualize a visão e tente novamente.');
 const d=gen===PG_R27_BASE_GEN?{added:[]}:pgR27PublicData_(gen);
 if(!d)throw Error('Atualize a visão e tente novamente.');
 const b=pgR27AppendXlsx_(pgR27Modelo_(),d.added||[]);
 return {name:'Calculadoras - Reentradas V1-27.xlsx',mime:PG_R27_TYPE,data:Utilities.base64Encode(b.getBytes())};
}
function pgR27Scope_(t) {
 return !t.legacy && pgR27Norm_(t.cat)==='REENTRADA' &&
 /^V1[ /.-]*(?:2027|27)(?=$|[ _/-])/.test(pgR27Norm_(t.edition)) &&
 (!t.shipment||/^V1(?:$|[\s_/-])/.test(pgR27Norm_(t.shipment))) &&
 !/CANCEL/.test(pgR27Norm_(t.status)) && !(t.steps && t.steps.Cancelamento && t.steps.Cancelamento.r);
}
function pgR27MoneyCents_(n) {
 if(typeof n!=='number'||!Number.isFinite(n)||n<0)return null;
 const ret=Math.round((n+Number.EPSILON)*100);
 return Number.isSafeInteger(ret)?ret:null;
}
function pgR27OperationalId_(n) {
 const m=/^(?:CHAMADO\s*[-:#]?\s*)?(\d+)$/.exec(pgR27Norm_(n));
 return m?String(Number(m[1])):'';
}
function pgR27Key_(n,brand,printer,sku) {
 const normalize=(v,fn)=>typeof fn==='function'?fn(v):pgR27Norm_(v);
 const columns=[pgR27OperationalId_(n),
 brand==='*'?'*':normalize(brand,typeof pgChMarca_==='function'?pgChMarca_:null),
 normalize(printer,typeof pgChGraf_==='function'?pgChGraf_:null),
 normalize(sku,typeof pgChSku_==='function'?pgChSku_:null)];
 return columns.every(Boolean)?JSON.stringify(columns):'';
}
function pgR27Protegido_(keys,n,brand,printer,sku) {
 return keys.has(pgR27Key_(n,brand,printer,sku))||keys.has(pgR27Key_(n,'*',printer,sku));
}
/*
  seed: linhas de arquivo já auditado, valores originais em reais
  approved: rows derivadas de uma validação final e de um XLSX conferido, com layout completo
  estimates: função existente, aplicada somente onde ainda não há validação no chamado
*/
function pgR27Compose_(seed, approved, tickets, estimate, ocSpg={accepted:new Map(),rejected:new Set()}) {
 if(!Array.isArray(seed)||!seed.length)throw Error('Consolidado inicial indisponível.');
 const stable=new Map(), seenSources=new Set(), approvedByKey=new Map(), rejected=new Set(), includedCalls=new Set(), blankCalls=new Set();
 let sum=0, est=0, adopted=0, rows=[];
 const materialKey=r=>pgR27Key_(r.n,r.brand,r.printer,r.sku);
 const identity=r=>String(r.origin||'')+'|'+String(r.sourceRow||'');
 for(const r of seed){
   const n=pgR27OperationalId_(r.n), k=materialKey({...r,brand:r.brand||'*'}), sid=identity(r);
   if(!n||!k||!r.origin||!r.sourceRow||seenSources.has(sid))throw Error('Linha de origem inválida ou repetida no consolidado.');
   seenSources.add(sid);stable.set(k,true);includedCalls.add(n);rows.push(r);
   if(r.amount == null || r.amount===''){blankCalls.add(n);continue;}
   if(pgR27MoneyCents_(r.amount)===null)throw Error('Custo inválido no consolidado.');
   sum+=r.amount;
 }
 const scoped= new Map();
 for(const t of tickets||[]){
   if(!pgR27Scope_(t))continue;
   const n=pgR27OperationalId_(t.n);
   if(!n)continue;
   if(scoped.has(n)){rejected.add(n);continue;}
   const itemGroups=new Map();
   for(const it of t.items||[]){
     const k=pgR27Key_(n,it.brand,it.printer,it.sku);
     if(!k||!(Number(it.qty)>0))continue;
     itemGroups.set(k,(itemGroups.get(k)||0)+Number(it.qty));
   }
   scoped.set(n,{t,itemGroups});
 }
 for(const r of approved||[]){
   const n=pgR27OperationalId_(r.n), k=materialKey(r), call=scoped.get(n);
   if(!call||!k||pgR27Protegido_(stable,n,r.brand,r.printer,r.sku)||!r.confirmed||!r.origin||!r.sourceRow)continue;
   if(!(r.qty>0)||!(pgR27MoneyCents_(r.amount)>0)||call.itemGroups.get(k)!==r.qty){rejected.add(n);continue;}
   const old=approvedByKey.get(k);
   if(!old){approvedByKey.set(k,r);continue;}
   // Diferentes versões do mesmo item só entram se o valor e a tiragem coincidirem.
   if(old.qty!==r.qty||pgR27MoneyCents_(old.amount)!==pgR27MoneyCents_(r.amount))rejected.add(n);
 }
 for(const r of approvedByKey.values()){
   const n=pgR27OperationalId_(r.n);
   if(rejected.has(n))continue;
   const sid=identity(r);
   if(seenSources.has(sid))continue;
   seenSources.add(sid);rows.push(r);includedCalls.add(n);sum+=r.amount;adopted++;
 }
 const oc=pgR27AplicarOCSPG_(rows,ocSpg);
 const pending=new Set([...blankCalls].filter(n=>!oc.applied.has(n)).concat([...rejected],oc.rejected)),byEstimate=new Map();let projected=0;
 for(const n of oc.applied.keys())includedCalls.add(n);
 for(const [n,{t,itemGroups}] of scoped){
   if(rejected.has(n)||oc.applied.has(n)||oc.rejected.includes(n))continue;
   if(includedCalls.has(n)){
     if((t.items||[]).some(it=>!pgR27Protegido_(stable,n,it.brand,it.printer,it.sku)&&!approvedByKey.has(pgR27Key_(n,it.brand,it.printer,it.sku))))pending.add(n);
     continue;
   }
   if(t.steps && t.steps['Validação de custo'] && t.steps['Validação de custo'].r){pending.add(n);continue;}
   const items=t.items||[];
   if(!items.length){pending.add(n);continue;}
   let value=0, all=true;
   for(const it of items){
     const q=Number(it.qty);
     if(!(q>0)||!pgChMarca_(it.brand)||!pgChSku_(it.sku)){all=false;break;}
     const ref=estimate(t,it);
     const cents=pgR27MoneyCents_(ref && Number(ref.unitValue)*q);
     if(!(cents>0)){all=false;break;}
     value+=cents;
   }
   if(all){est+=value;projected++;byEstimate.set(n,value);}else pending.add(n);
 }
 const calculatorTotal=pgR27MoneyCents_(sum),real=calculatorTotal===null?null:calculatorTotal+oc.addCents;
 if(real===null||!Number.isSafeInteger(real+est))throw Error('Total fora da faixa monetária.');
 return {rows,real,estimate:est,total:real+est,ocRev:PG_R27_OC_REV,ocCalls:oc.applied.size,ocCents:oc.addCents,byCall:pgR27PorChamado_(oc.moneyRows,byEstimate,pending,real),validatedCalls:includedCalls.size,estimatedCalls:projected,pendingCalls:pending.size,adopted};
}

function pgR27BudgetBrand_(v){
 const token=String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'');
 return /^(?:SAS|SASADAPT|SAD|SASBRADESCO)$/.test(token)?'SAS':/^(?:NAVE|NAVEAVELA|NAV)$/.test(token)?'NAV':/^(?:MESALVA|SELONEUTRO|NEU|SLN)$/.test(token)?'SLN':pgChMarca_(v);
}
function pgR27BudgetParse_(rows){
 if(!Array.isArray(rows)||rows.length!==23)throw Error('Estrutura do orçamento não reconhecida');
 const get=i=>rows[i-9]||[], name=i=>String(get(i)[0]||'').trim(), amount=i=>get(i)[4];
 if(pgR27Norm_(name(9))!=='ARCO'||pgR27Norm_(name(20))!=='NSE')throw Error('Agrupamentos de orçamento não reconhecidos');
 const wanted=[11,12,13,14,15,16,17,18,21,22,23,24,25,26,27,28,29,30,31],seen=new Set();
 const budget=wanted.map(i=>{const label=name(i),key=pgR27BudgetBrand_(label),a=amount(i); if(!key||seen.has(key)||(a!==''&&(!Number.isFinite(a)||a<0)))throw Error('Linha inválida no orçamento');seen.add(key);return {key,label,cents:Math.round(Number(a)*100)};});
 const gross=wanted.reduce((s,i)=>s+Number(amount(i)),0),total=amount(9);
 if(!Number.isFinite(total)||total<=0||Math.abs(total-gross)>0.02)throw Error('Total ARCO não concilia com as marcas');
 return {budget,total:Math.round(total*100)};
}
// A interface usa apenas a última fotografia financeira válida, sem Sheets ou SPG.
const PG_R27_UI_PTR='PG_R27_UI_JSON_V1';
function pgR27UiValid_(d){
 return !!(d&&pgR27SumValid_(d.values)&&Array.isArray(d.values.byCall)&&d.budget&&Number.isSafeInteger(d.budget.total)&&d.budget.total>0&&Array.isArray(d.budget.budget)&&d.budget.budget.length===19&&d.budget.budget.every(r=>r.key&&r.label&&Number.isSafeInteger(r.cents)&&r.cents>=0)&&new Set(d.budget.budget.map(r=>r.key)).size===19&&Math.abs(d.budget.budget.reduce((s,r)=>s+r.cents,0)-d.budget.total)<=10);
}
function pgR27UiRead_(){
 const props=PropertiesService.getScriptProperties(),cache=CacheService.getScriptCache();
 let ids=[];try{ids=JSON.parse(props.getProperty(PG_R27_UI_PTR)||'[]');}catch(_e){}
 for(const id of ids){try{const key='r27ui:'+id,raw=cache.get(key),d=raw?JSON.parse(raw):pgChJsonRead_(id);if(!pgR27UiValid_(d))continue;if(!raw)try{cache.put(key,JSON.stringify(d),600);}catch(_e){}return d;}catch(_e){}}
 return null;
}
function pgR27UiPublish_(values,gen,at){
 if(!pgR27SumValid_(values)||!Array.isArray(values.byCall))throw Error('Apuração inválida.');
 const budget=pgR27BudgetParse_(SpreadsheetApp.openById('18BX_gJUN1Ebnh1DONxUHv8vLxJH2RssiDq0E-a2t-tU').getSheetByName('Reentrada').getRange('B9:F31').getValues());
 const d={values,budget,gen,at};if(!pgR27UiValid_(d))throw Error('Fotografia financeira inválida.');
 const lock=LockService.getScriptLock();if(!lock.tryLock(4000))throw Error('Já existe publicação em curso.');
 try{const props=PropertiesService.getScriptProperties(),ids=JSON.parse(props.getProperty(PG_R27_UI_PTR)||'[]'),prior=pgR27UiRead_();if(prior&&prior.at>at)return {ok:false,reason:'GERACAO_ANTERIOR'};
 const file=pgChJsonWrite_(pgR27PastaPrivada_(),'financeiro_reentradas_v127_'+Utilities.getUuid()+'.json',d);
 try{const read=pgChJsonRead_(file.id);if(!pgR27UiValid_(read)||JSON.stringify(read)!==JSON.stringify(d))throw Error('Leitura de validação divergente.');props.setProperty(PG_R27_UI_PTR,JSON.stringify([file.id,...ids].slice(0,3)));}catch(err){try{DriveApp.getFileById(file.id).setTrashed(true);}catch(_e){}throw err;}
 ids.slice(2).forEach(id=>{try{DriveApp.getFileById(id).setTrashed(true);}catch(_e){}});return {ok:true,real:values.real,estimate:values.estimate,total:values.total,budget:budget.total};
 }finally{lock.releaseLock();}
}
function gerarJsonFinanceiroReentradasV127(){
 pgR27Admin_();const d=pgR27PublicData_(),at=new Date().toISOString(),snap=pgChSnapshot_(),source=pgChLerFonte_('spg');
 const values=pgR27ComEstimativaAberta_(d?.values,source.rows,snap);return pgR27UiPublish_(values,d?.gen||PG_R27_BASE_GEN,at);
}
function getOrcamentoReentradasV127(){
 if(!pgR27Leitor_())return {allowed:false};
 const d=pgR27UiRead_();return d?{allowed:true,available:true,...d.budget,at:d.at}:{allowed:true,available:false};
}
