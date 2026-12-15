const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'..','abaCentralChamados.html'),'utf8');
const pure=html.split('// CH_OKR_PURE_BEGIN')[1].split('// CH_OKR_PURE_END')[0];
const ui=html.slice(html.indexOf('const chOKRCriteria='),html.indexOf('const chStageNumber='));
const ctx=vm.createContext({
  state:{r27Mode:'legacy',view:'okr'},
  chR27OKRCost:()=> '—',
  chR27CostSet:()=>({valued:0}),
  num:value=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1}).format(value),
  esc:value=>String(value==null?'':value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
});
vm.runInContext(pure+'\n'+ui+'\nthis.rules={chOKR,chOKRTicketCounts,chOKRCards,chOKRCompare,chCentralCriteriaCards,chCentralKpiCounts};',ctx);
const {chOKR,chOKRTicketCounts,chOKRCards,chOKRCompare,chCentralCriteriaCards,chCentralKpiCounts}=ctx.rules;
const base={cat:'REENTRADA',brand:'SAS',shipment:'V1',created:'2026-10-01',status:'ALOCADO',groups:[],totals:{qty:100,coverage:[]},ocValues:[]};
const rows=[
  {...base,id:'ON',n:'101',desired:'2026-10-27',pickDone:'2026-10-25',pickDue:'2026-10-24'},
  {...base,id:'LATE',n:'102',desired:'2026-10-28',pickDone:'2026-10-27',pickDue:'2026-10-28',totals:{qty:300,coverage:[]}},
  {...base,id:'OPEN',n:'103',desired:'',pickDone:'',pickDue:'',totals:{qty:200,coverage:[]}},
  {...base,id:'TODAY',n:'104',created:'2026-11-01',desired:'2026-12-01',pickDone:'2026-11-20',pickDue:'2026-11-26',totals:{qty:50,coverage:[]}},
  {...base,id:'CANCELED',n:'105',status:'CANCELADO',canceled:'2026-10-20',totals:{qty:999,coverage:[]}}
];
const filters={rule:'fixed',basis:'open',start:'2026-10-01',end:'2026-11-01',asof:'2026-11-26',cat:'REENTRADA',shipment:'V1',scope:'ativos',unit:'qty'};
const strip=value=>value.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const cards=value=>value.match(/<div class="ch-card\b[\s\S]*?<\/div>/g)||[];
const card=(value,label)=>{
  const found=cards(value).find(c=>c.includes('<small>'+label+'</small>'));
  assert.ok(found,'Card não encontrado: '+label);return found;
};
const notes=value=>Array.from(value.matchAll(/<span\b[^>]*class="[^"]*\bch-ticket-note\b[^"]*"[^>]*>([\s\S]*?)<\/span>/g),m=>strip(m[1]));
const numbers=value=>Array.from(value.matchAll(/\d+/g),m=>Number(m[0]));
const noteNumbers=(value,label)=>numbers(notes(card(value,label)).join(' '));
const mainValue=(value,label)=>strip(card(value,label).match(/<b>([\s\S]*?)<\/b>/)[1]);

test('contagem complementar mantém a base elegível do critério, D-1 e valores ponderados',()=>{
  const weighted=chOKR(rows,filters),before=JSON.stringify(weighted);
  const counts=chOKRTicketCounts(rows,filters,weighted);
  assert.deepEqual([weighted.num,weighted.den,weighted.late,weighted.pending,weighted.upcoming,weighted.canceled],[100,600,500,200,50,999]);
  assert.deepEqual([counts.num,counts.den,counts.late,counts.pending,counts.upcoming,counts.canceled],[1,3,2,1,1,1]);
  assert.equal(counts.actual,3);assert.equal(counts.notCollected,1);
  assert.equal(JSON.stringify(weighted),before,'a contagem não altera tiragem nem percentual');
  assert.deepEqual(Array.from(counts.items,x=>x.id),['ON','LATE','OPEN','TODAY']);
  assert.equal(counts.items.find(x=>x.id==='TODAY').den,0,'prazo de hoje fica fora, mesmo com coleta antecipada');
});

test('KPIs em tiragem apresentam a quantidade de chamados correspondente a cada indicador',()=>{
  const weighted=chOKR(rows,filters),counts=chOKRTicketCounts(rows,filters,weighted);
  const rendered=chOKRCards(weighted,filters,counts);
  assert.equal(mainValue(rendered,'Aderência'),'16,7%');
  assert.equal(mainValue(rendered,'No prazo / base apurada'),'100 / 600');
  assert.equal(mainValue(rendered,'Fora do prazo'),'500');
  assert.deepEqual(noteNumbers(rendered,'Aderência'),[1,3]);
  assert.deepEqual(noteNumbers(rendered,'No prazo / base apurada'),[1,3]);
  assert.deepEqual(noteNumbers(rendered,'Fora do prazo'),[2]);
  assert.deepEqual(noteNumbers(rendered,'Vencido em aberto'),[1]);
  assert.deepEqual(noteNumbers(rendered,'A vencer (fora da apuração)'),[1]);
  assert.deepEqual(noteNumbers(rendered,'Cancelados excluídos'),[1]);
  assert.deepEqual(noteNumbers(rendered,'Coletados'),[3]);
  assert.deepEqual(noteNumbers(rendered,'Não coletados'),[1]);
  assert.equal(notes(card(rendered,'Meta')).length,0,'meta não recebe uma contagem de resultado');
});

test('os quatro critérios mostram seus próprios chamados sem compartilhar denominador',()=>{
  const weighted=chOKR(rows,filters),counts=chOKRTicketCounts(rows,filters,weighted);
  const compared=chOKRCompare(rows,filters,weighted,counts);
  const central=chCentralCriteriaCards(rows,filters,weighted);
  for(const rendered of [compared,central]){
    assert.deepEqual(noteNumbers(rendered,'25 dias ou data desejada (o maior)'),[2,3]);
    assert.deepEqual(noteNumbers(rendered,'25 dias corridos'),[1,3]);
    assert.deepEqual(noteNumbers(rendered,'Data desejada por Planning'),[2,2]);
    assert.deepEqual(noteNumbers(rendered,'Data formalizada com a gráfica'),[1,2]);
    assert.equal(mainValue(rendered,'25 dias corridos'),'16,7%');
    assert.equal(mainValue(rendered,'Data formalizada com a gráfica'),'75%');
  }
});

test('modo Chamados mantém o resultado existente sem repetir a linha de quantidade',()=>{
  const f={...filters,unit:'tickets'},result=chOKR(rows,f),counts=chOKRTicketCounts(rows,f,result);
  assert.equal(counts,result,'a unidade de chamados reutiliza o resultado já apurado');
  const rendered=chOKRCards(result,f,counts);
  assert.equal(notes(rendered).length,0);
  assert.equal(mainValue(rendered,'No prazo / base apurada'),'1 / 3');
  assert.equal(notes(chOKRCompare(rows,f,result,counts)).length,0);
  assert.equal(notes(chCentralCriteriaCards(rows,f,result)).length,0);
});

test('filtros de gráfica e CD contam um chamado com vários SKUs e destinos uma única vez',()=>{
  const group=(printer,cd,qty)=>({printer,cd,qty,coverage:[],material:['LIVRO']});
  const route=(printer,cd,qty,pick)=>({printer,cd,qty,dimensions:{printer,cd,material:['LIVRO']},pick,collection:{parts:[{qty,due:'2026-10-26'}],events:pick?[{date:pick,qty,source:'SPG · Coleta real'}]:[]}});
  const ticket={...base,id:'MULTI',n:'106',desired:'2026-10-26',groups:[group('ALPHA','CD JDI',40),group('ALPHA','CD JDI',60),group('BETA','CD FOR',200)],totals:{qty:300,coverage:[]},okrRoutes:[route('ALPHA','CD JDI',100,'2026-10-25'),route('BETA','CD FOR',200,'')]};
  for(const [extra,num,den,late,quantity] of [[{},0,1,1,300],[{printer:'ALPHA',cd:'CD JDI'},1,1,0,100],[{printer:'BETA',cd:'CD FOR'},0,1,1,200]]){
    const f={...filters,...extra},weighted=chOKR([ticket],f),counts=chOKRTicketCounts([ticket],f,weighted);
    assert.deepEqual([counts.num,counts.den,counts.late],[num,den,late]);
    assert.equal(counts.cohort,1);assert.equal(weighted.den,quantity);
  }
  const mixed={...filters,printer:'ALPHA',cd:'CD FOR'};
  assert.equal(chOKRTicketCounts([ticket],mixed,chOKR([ticket],mixed)).den,0,'não cruza gráfica de uma rota com CD de outra');
});

test('quantidade formalizada respeita ausência e invalidez de formalização',()=>{
  const f={...filters,rule:'formal'};
  const invalid={...base,id:'INVALID',n:'107',pickDue:'2026-09-30',pickDone:'2026-10-25'};
  const selected=[rows[0],rows[1],rows[2],rows[3],invalid];
  const counts=chOKRTicketCounts(selected,f,chOKR(selected,f));
  assert.equal(counts.den,2);assert.equal(counts.num,1);assert.equal(counts.late,1);
  assert.equal(counts.items.find(x=>x.id==='OPEN').den,0);
  assert.equal(counts.items.find(x=>x.id==='INVALID').den,0);
});

test('cards sem apuração complementar não confundem exemplares com quantidade de chamados',()=>{
  const weighted=chOKR(rows,filters),rendered=chOKRCards(weighted,filters);
  assert.equal(notes(rendered).length,0);
  assert.equal(mainValue(rendered,'No prazo / base apurada'),'100 / 600');
  assert.equal(mainValue(rendered,'Fora do prazo'),'500');
});

test('KPIs da Central contam a etapa integral por chamado, sem promover etapas parciais',()=>{
  const item=(qty,mapped,picked,delivered)=>{
    const coverage=Array(12).fill(0);coverage[9]=mapped;coverage[10]=picked;coverage[11]=delivered;
    return {totals:{qty,coverage}};
  };
  const result=chCentralKpiCounts([
    item(100,100,101,100),
    item(200,200,80,0),
    item(50,10,10,10),
    item(0,999,999,999),
    item(20,20,20,0)
  ]);
  assert.deepEqual(['Tiragem','Mapa solicitado','Coletado','Entregue no CD'].map(k=>result[k]),[5,3,2,1]);
});
