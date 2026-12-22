// Publicacao expressa do /exec, sem push e sem criar nova implantacao.
// Compara GitHub + base da ultima leitura confirmada + HEAD vivo do Google.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {initAuth} from '../node_modules/@google/clasp/build/src/auth/auth.js';
import {initClaspInstance} from '../node_modules/@google/clasp/build/src/core/clasp.js';

const resumo = frase => {
  console.log(frase);
  if (process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, frase+'\n');
};
const hash = conteudo => createHash('sha256')
  .update(String(conteudo||'').replace(/\r\n/g,'\n')).digest('hex');
const mapa = arquivos => Object.fromEntries(
  arquivos.map(f => [f.type+':'+f.remotePath, hash(f.source)]));
const mesmoMapa = (a,b) => {
  const x=Object.keys(a).sort(), y=Object.keys(b).sort();
  return x.length===y.length && x.every((chave,i)=>chave===y[i]&&a[chave]===b[chave]);
};
const pedido=JSON.parse(fs.readFileSync('PUBLICAR_EXEC.json','utf8'));
const config=JSON.parse(fs.readFileSync('.clasp.json','utf8'));
const base=JSON.parse(fs.readFileSync('.github/pgportal-base-google.json','utf8'));
if (!pedido.autorizado || !/^[A-Za-z0-9_-]{6}$/.test(pedido.deployment_sufixo) ||
    !Number.isInteger(pedido.versao_ativa_esperada) || !pedido.descricao_ativa_esperada)
  throw Error('Pedido de publicacao /exec invalido.');
if (base.scriptId!==config.scriptId)throw Error('Projeto diverge da base Google confirmada.');
if (!/^[0-9a-f]{40}$/.test(pedido.commit_validado))
  throw Error('SHA do commit validado invalido.');
try {execFileSync('git',['merge-base','--is-ancestor',pedido.commit_validado,'HEAD']);}
catch {throw Error('Commit solicitado nao e ancestral da main.');}
const headMain=execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
if (headMain!==process.env.GITHUB_SHA)throw Error('Main alterada durante a publicacao; interrompido.');
const {credentials}=await initAuth({});
if (!credentials)throw Error('Autenticacao indisponivel.');
const clasp=await initClaspInstance({credentials});
if (clasp.options.project.scriptId!==base.scriptId)
  throw Error('Projeto autenticado nao corresponde ao pedido.');
const conferir=async ()=>{
  const local=mapa((await clasp.files.collectLocalFiles()).files);
  const google=mapa(await clasp.files.fetchRemote());
  if (!mesmoMapa(base.files,local)||!mesmoMapa(base.files,google))
    throw Error('Conflito: GitHub ou HEAD Google mudou. Nada sera publicado.');
};
await conferir();
const antes=await clasp.project.listDeployments();
if (pedido.somente_inspecao === true) {
  const web = (antes.results || []).filter(d => String(d.deploymentId || '').endsWith(pedido.deployment_sufixo) &&
    (d.entryPoints || []).some(e => e.entryPointType === 'WEB_APP'));
  if (web.length !== 1) throw Error('Implantação WEB_APP esperada não identificada de forma única.');
  const atual = web[0].deploymentConfig;
  const ativo = mapa(await clasp.files.fetchRemote(atual.versionNumber));
  const alterados = [...new Set([...Object.keys(base.files), ...Object.keys(ativo)])]
    .filter(k => ativo[k] !== base.files[k]);
  resumo('Inspeção da implantação existente, sem publicação: ' + JSON.stringify({
    versao: atual.versionNumber, descricao: atual.description, arquivosDiferentes: alterados
  }));
  process.exit(0);
}
const candidatos=(antes.results||[]).filter(d=>
  d.deploymentConfig?.versionNumber===pedido.versao_ativa_esperada &&
  d.deploymentConfig?.description===pedido.descricao_ativa_esperada &&
  String(d.deploymentId||'').endsWith(pedido.deployment_sufixo) &&
  (d.entryPoints||[]).some(e=>e.entryPointType==='WEB_APP'));
if(candidatos.length!==1) {
  for (const d of (antes.results||[]).filter(d=>String(d.deploymentId||'').endsWith(pedido.deployment_sufixo))) {
    resumo('Implantacao observada: '+JSON.stringify({sufixo:pedido.deployment_sufixo,versao:d.deploymentConfig?.versionNumber,descricao:d.deploymentConfig?.description,tipos:(d.entryPoints||[]).map(e=>e.entryPointType)}));
  }
  throw Error('Nenhuma implantacao WEB_APP unica corresponde a versao, descricao e sufixo informados.');
}
const existente=candidatos[0];
const versaoAnterior=existente.deploymentConfig?.versionNumber;
const fontesAtivas=await clasp.files.fetchRemote(versaoAnterior);
const titulo=String(pedido.titulo_versao||'').trim();
if(!/^[\p{L}\p{N} .+º-]{3,75} \(Nardo\)$/u.test(titulo))throw Error('Nomenclatura inválida.');
const chave=f=>f.type+':'+f.remotePath;
const {files:dev}=await clasp.files.collectLocalFiles();
const antesDev=mapa(dev), antesProd=mapa(fontesAtivas);
const local=new Map(dev.map(f=>[chave(f),f]));
// Promoção direta só quando o DEV difere da produção exatamente nos arquivos
// aprovados. Assim o HEAD nunca é substituído por um snapshot temporário.
if(pedido.suite_armazem===true||pedido.suite_filtros_v1===true||pedido.suite_espec_todos_envios===true){
  const todos=pedido.suite_espec_todos_envios===true;
  const v1=pedido.suite_filtros_v1===true;
  const escopo=todos?['HTML:Main']:v1?['HTML:Main','HTML:abaMetaArmazem','SERVER_JS:EspecificacaoPortalV1']:['HTML:abaMetaArmazem','HTML:Scripts_Resultados_Analistas','HTML:abaResultadosAnalistas',
    'HTML:Scripts_Globais_2','HTML:Eficiencia_Aging_UI','SERVER_JS:MetaArmazemAnalistasSheets'];
  const diff=[...new Set([...Object.keys(antesDev),...Object.keys(antesProd)])]
    .filter(k=>antesDev[k]!==antesProd[k]).sort();
  if(!mesmoMapa(antesDev,base.files)||JSON.stringify(diff)!==JSON.stringify(escopo.slice().sort())||
     JSON.stringify(diff)!==JSON.stringify((pedido.arquivos_do_patch||[]).slice().sort())||
     titulo!==(todos?'Filtros de Produção (Nardo)':v1?'Filtros V1 (Nardo)':'Armazém V2 (Nardo)')||pedido.versao_nova_esperada!==(todos?224:v1?223:222))
    throw Error('O HEAD difere do escopo aprovado. Nada publicado. Diferenças: '+diff.join(', '));
  const depende=fontesAtivas.find(f=>chave(f)==='SERVER_JS:SalvaJson')?.source||'';
  if(!v1&&!todos&&!['pgAudEmail_','pgAudPermissoes_'].every(n=>depende.includes('function '+n+'(')))
    throw Error('Dependências da exportação privada não estão na versão ativa.');
  if((v1||todos)&&!['lerDoCacheRAM','salvarNoCacheRAM'].every(n=>depende.includes('function '+n+'(')))
    throw Error('Dependências do cache da especificação não estão na versão ativa.');
  const args=(v1||todos)?['--test','--test-reporter=tap','tests/dashboard-loading.test.cjs',
    'tests/especificacao-personalizacao.test.cjs','tests/especificacao-v1-spg.test.cjs']:[

    '--test','--test-reporter=tap','--test-name-pattern=Meta Armazém V2|Meta Armazém por analista|Planilha analítica',
    'tests/resultados-analistas-integracao.test.cjs'
  ];
  const teste=execFileSync(process.execPath,args,{encoding:'utf8',maxBuffer:4*1024*1024,stdio:['ignore','pipe','pipe']});
  const n=Number(teste.match(/# pass (\d+)/)?.[1]||0);
  if(n!==(todos?18:v1?16:3))throw Error('Quantidade de testes de regressão inesperada.');
  resumo(n+' testes passaram. Escopo de produção: '+diff.join(', '));
  const conferirMain=()=>{
    const rev=execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
    if(rev!==process.env.GITHUB_SHA)throw Error('Main mudou; publicação interrompida.');
  };
  const conferirImplantacao=async (versao,descricao)=>
    (await clasp.project.listDeployments()).results.some(d=>d.deploymentId===existente.deploymentId&&
      d.deploymentConfig?.versionNumber===versao&&d.deploymentConfig?.description===descricao);
  const versoes=await clasp.project.listVersions();
  const ultima=Math.max(...(versoes?.results||[]).map(v=>v.versionNumber||0),0);
  if(versoes?.partialResults||ultima+1!==pedido.versao_nova_esperada)
    throw Error('Próxima versão disponível: '+(ultima+1)+'. Nenhuma nova versão foi criada.');
  await conferir();conferirMain();
  const nova=await clasp.project.version(titulo);
  if(nova!==pedido.versao_nova_esperada||!mesmoMapa(mapa(await clasp.files.fetchRemote(nova)),antesDev))
    throw Error('A versão criada não corresponde ao número e conteúdo aprovados. /exec não alterado.');
  conferirMain();
  if(!await conferirImplantacao(versaoAnterior,pedido.descricao_ativa_esperada))
    throw Error('A implantação mudou durante a preparação. /exec não alterado.');
  const descricao='Versão '+nova+' - '+titulo;
  const publicado=await clasp.project.deploy(descricao,existente.deploymentId,nova);
  if(publicado.deploymentId!==existente.deploymentId||publicado.deploymentConfig?.versionNumber!==nova)
    throw Error('A API não confirmou a atualização da implantação existente.');
  for(let t=0;t<10;t++){
    if(await conferirImplantacao(nova,descricao)){
      resumo('Publicado no mesmo /exec: '+descricao+'. Anterior: '+versaoAnterior+'.');
      process.exit(0);
    }
    if(t<9)await new Promise(resolve=>setTimeout(resolve,2000));
  }
  throw Error('A releitura da implantação ainda não confirmou a versão.');
}
const apenasDev=Object.keys(antesDev).filter(k=>!(k in antesProd));
const apenasProd=Object.keys(antesProd).filter(k=>!(k in antesDev));
const exclusoes=Array.isArray(pedido.modulos_exclusivos_dev) ? pedido.modulos_exclusivos_dev : [];
if(!mesmoMapa(antesDev,base.files)||apenasProd.length||
   apenasDev.some(k=>!exclusoes.includes(k))||
   exclusoes.some(k=>!apenasDev.includes(k) || k!=='SERVER_JS:CustosReentradasV127'))
  throw Error('Estrutura de fontes divergente; nada alterado. Só no DEV: '+apenasDev.join(', ')+'; só no exec: '+apenasProd.join(', '));
if(apenasDev.length)resumo('Módulos exclusivos do DEV, fora da publicação: '+apenasDev.join(', '));
const rev=pedido.base_do_patch;
if(!/^[0-9a-f]{40}$/.test(rev)||!Array.isArray(pedido.arquivos_do_patch)||!pedido.arquivos_do_patch.length)
  throw Error('Escopo de publicação ausente.');
execFileSync('git',['merge-base','--is-ancestor',rev,pedido.commit_validado]);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pgportal-escopo-'));
const permitidos=new Set(pedido.arquivos_do_patch);
if(pedido.suite_auditoria_sheets===true){
  const escopo=['HTML:AuditoriaPortalSheets','HTML:Index','HTML:Main','SERVER_JS:SalvaJson'];
  if(pedido.suite_sas_adapt||pedido.suite_vinculo_op||permitidos.size!==escopo.length||
     !escopo.every(k=>permitidos.has(k)))throw Error('Escopo da auditoria em Sheets não conferiu.');
}
const ler=(ref,nome)=>execFileSync('git',['show',ref+':'+nome],{encoding:'utf8',maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']}).replace(/\r\n/g,'\n');
if (pedido.suite_reentradas_spg === true &&
    (permitidos.size!==1||!permitidos.has('SERVER_JS:CustosReentradasV127')||titulo!=='Custos de Reentradas V1-27 (Nardo)'))
  throw Error('Escopo de Reentradas não conferiu.');
const arquivos=fontesAtivas.map(f=>{
  if(!permitidos.has(chave(f)))return f;
  const nome=path.relative(process.cwd(),path.resolve(local.get(chave(f)).localPath));
  if(nome.includes('/')||!/\.(js|html|gs)$/.test(nome))throw Error('Arquivo fora das fontes do portal.');
  const base=ler(rev,nome), novo=ler(pedido.commit_validado,nome);
  if(hash(base)===hash(novo))throw Error('Escopo sem alteração em '+nome);
  if(pedido.suite_auditoria_sheets===true && chave(f)==='SERVER_JS:SalvaJson'){
    // O HEAD também tem mudanças do gerador SAS Adapt que não pertencem a esta publicação.
    // Acrescente só o bloco da auditoria ao SalvaJson ativo, sem alterar seu prefixo.
    const marcador='// Auditoria nativa:';
    const pos=novo.indexOf(marcador);
    if(pos<0||novo.indexOf(marcador,pos+marcador.length)!==-1||
       /\bpgAud(?:IniciarSheets|FinalizarSheets)\b/.test(f.source)||base.includes(marcador))
      throw Error('O bloco de auditoria no SalvaJson divergiu; nada publicado.');
    const bloco=novo.slice(pos);
    if(!['pgAudPlanoInventario','pgAudIniciarSheets','pgAudFinalizarSheets'].every(
       nome=>bloco.includes('function '+nome+'(')))
      throw Error('Bloco da auditoria em Sheets incompleto.');
    return {...f,source:f.source+(f.source.endsWith('\n')?'\n':'\n\n')+bloco};
  }
  if(hash(f.source)===hash(novo))return f;
  if(pedido.suite_sas_adapt===true && ['SERVER_JS:TempSasAdapt','HTML:abaTempSasAdapt'].includes(chave(f))){
    if(pedido.sas_ativos_esperados?.[chave(f)]!==hash(f.source))throw Error('SAS Adapt ativo mudou; publicação interrompida.');
    return {...f,source:novo}; // dois arquivos exclusivos; preservar os demais bytes de /exec
  }
  const args=['prod','base','dev'].map(p=>path.join(tmp,p));
  [String(f.source).replace(/\r\n/g,'\n'),base,novo].forEach((src,i)=>fs.writeFileSync(args[i],src));
  try{return {...f,source:execFileSync('git',['merge-file','-p','--diff3',...args],
       {encoding:'utf8',maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']})};}
  catch(e){
    // Diagnose only conflict ranges; do not print unrelated source files.
    const conflito=String(e.stdout||'');
    const blocos=conflito.match(/^<<<<<<<[^\n]*\n[\s\S]*?^>>>>>>>[^\n]*$/gm)||[];
    console.error('Conflitos restritos de '+nome+': '+blocos.length);
    blocos.forEach((b,i)=>console.error('Bloco '+(i+1)+':\n'+b.slice(0,14000)));
    throw Error('Conflito em '+nome+' ao aplicar a correção sobre produção. Nada publicado.');
  }
});
const esperado=mapa(arquivos);
const diff=Object.keys(esperado).filter(k=>esperado[k]!==antesProd[k]);
if(!diff.length||diff.some(k=>!permitidos.has(k)))throw Error('Nenhuma mudança aprovada ou mudança fora do escopo.');
const escrever=lista=>lista.forEach(f=>fs.writeFileSync(local.get(chave(f)).localPath,f.source,'utf8'));
const remoto=async()=>mapa(await clasp.files.fetchRemote());
const conferirMain=()=>{
  const sha=execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
  if(sha!==process.env.GITHUB_SHA)throw Error('Main mudou; publicação interrompida.');
};
let iniciou=false, novaVersao;
try {
  escrever(arquivos);
  // Montar exatamente a árvore da versão ativa, sem promover módulos novos do DEV.
  apenasDev.forEach(k=>fs.unlinkSync(local.get(k).localPath));
  if(!mesmoMapa(mapa((await clasp.files.collectLocalFiles()).files),esperado))throw Error('Snapshot local não conferiu.');
  const regressao = pedido.suite_reentradas_spg === true ? [
    '--test','--test-reporter=tap','--test-name-pattern=real de Reentradas',
    'tests/custos-reentradas-v127.test.cjs'
  ] : pedido.suite_auditoria_sheets === true ? [
    '--test','tests/auditoria-base-sheets.test.cjs'
  ] : pedido.suite_sas_adapt === true ? [
    '--test','tests/temp-sas-adapt.test.cjs','tests/temp-sas-adapt-janelas.test.cjs'
  ] : pedido.suite_vinculo_op === true ? [
    '--test','tests/dashboard-loading.test.cjs','tests/funil-series-finalizadas.test.cjs',
    'tests/v2-transportes-funil.test.cjs'
  ] : [
    '--test','--test-name-pattern=Farol:|Transportes C/G/Z|Pedido de mapa|De-para',
    'tests/funil-series-finalizadas.test.cjs','tests/v2-transportes-funil.test.cjs'
  ];
  const teste=execFileSync(process.execPath,regressao,{encoding:'utf8',maxBuffer:4*1024*1024,stdio:['ignore','pipe','pipe']});
  const n=Number(teste.match(/# pass (\d+)/)?.[1]||0);
  if(n!==(pedido.testes_direcionados || 4))throw Error('Regressões esperadas não foram executadas.');
  resumo(n+' testes passaram sobre a versão ativa. Escopo: '+diff.join(', '));
  conferirMain();
  if(!mesmoMapa(await remoto(),antesDev))throw Error('DEV mudou durante a preparação; nada publicado.');
  iniciou=true;
  await clasp.files.push();
  if(!mesmoMapa(await remoto(),esperado))throw Error('Snapshot temporário não conferiu.');
  novaVersao=await clasp.project.version(titulo);
  if(!mesmoMapa(mapa(await clasp.files.fetchRemote(novaVersao)),esperado))
    throw Error('A versão criada não corresponde às fontes aprovadas.');
} finally {
  escrever(dev);
  if(iniciou){
    const atual=await remoto();
    if(mesmoMapa(atual,esperado))await clasp.files.push();
    else if(!mesmoMapa(atual,antesDev))throw Error('HEAD mudou durante a operação; restauração automática bloqueada.');
    if(!mesmoMapa(await remoto(),antesDev))throw Error('DEV não foi restaurado; /exec não foi alterado.');
    resumo('DEV restaurado e relido; somente o escopo aprovado foi incluído na versão.');
  }
  fs.rmSync(tmp,{recursive:true,force:true});
}
await conferir();
conferirMain();
const confirmaAntes=(await clasp.project.listDeployments()).results.find(d=>d.deploymentId===existente.deploymentId);
if(confirmaAntes?.deploymentConfig?.versionNumber!==versaoAnterior||
   confirmaAntes?.deploymentConfig?.description!==pedido.descricao_ativa_esperada)
  throw Error('Implantação mudou durante a preparação; nada publicado.');
const descricao='Versão '+novaVersao+' - '+titulo;
const resultado=await clasp.project.deploy(descricao,existente.deploymentId,novaVersao);
if(resultado.deploymentId!==existente.deploymentId ||
   resultado.deploymentConfig?.versionNumber!==novaVersao)
  throw Error('API nao confirmou a versao e o destino esperado.');
// A listagem do Apps Script pode demorar alguns segundos para refletir o redeploy.
let ativo;
for (let tentativa=0; tentativa<10; tentativa++) {
  const depois=await clasp.project.listDeployments();
  ativo=(depois.results||[]).find(d=>d.deploymentId===existente.deploymentId);
  if (ativo?.deploymentConfig?.versionNumber===novaVersao &&
      ativo.deploymentConfig?.description===descricao) break;
  if (tentativa<9) await new Promise(resolve=>setTimeout(resolve,2000));
}
if(ativo?.deploymentConfig?.versionNumber!==novaVersao || ativo.deploymentConfig?.description!==descricao)
  throw Error('Implantacao atualizada, mas releitura da versao nao confirmou.');
resumo('Publicado em /exec: versao '+novaVersao+' (anterior '+versaoAnterior+'). '+descricao);
resumo('Implantacao existente preservada. Sem alterar outras implantacoes. Commit '+pedido.commit_validado+'.');
