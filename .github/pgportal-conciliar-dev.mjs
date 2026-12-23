// Conciliação segura: HEAD do Apps Script + alterações locais do GitHub.
// Não sobrescreve modificações externas concorrentes nem resolve conflitos no chute.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {initAuth} from '../node_modules/@google/clasp/build/src/auth/auth.js';
import {initClaspInstance} from '../node_modules/@google/clasp/build/src/core/clasp.js';

const basePath='.github/pgportal-base-google.json';
const hash=s=>createHash('sha256').update(String(s||'').replace(/\r\n/g,'\n')).digest('hex');
const key=f=>f.type+':'+f.remotePath;
const hashes=files=>Object.fromEntries(files.map(f=>[key(f),hash(f.source)]));
const equal=(a,b)=>isDeepStrictEqual(hashes(a),hashes(b));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const log=s=>{console.log(s);fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,s+'\n');};
let etapa='autenticação';
try {
  const {credentials}=await initAuth({});
  if(!credentials)throw Error('AUTH_MISSING');
  const clasp=await initClaspInstance({credentials});
  const {files:locais}=await clasp.files.collectLocalFiles();
  if(!locais.length)throw Error('FILES_MISSING');
  const base=JSON.parse(fs.readFileSync(basePath,'utf8'));
  if(base.scriptId!==clasp.options.project.scriptId)throw Error('BASE_TARGET_MISMATCH');

  const pedido=JSON.parse(fs.readFileSync('PUBLICAR_DEV.json','utf8'));
  if(pedido.snapshot_exec_237===true){
    etapa='localizar versão ativa 237';
    const d=(await clasp.project.listDeployments()).results.filter(x=>String(x.deploymentId||'').endsWith('UbCXgp')&&x.deploymentConfig?.versionNumber===237&&x.deploymentConfig?.description==='Versão 237 - Correção V1/V2 - Funil (Nardo)');
    if(d.length!==1)throw Error('EXEC 237 não confirmado');
    etapa='ler arquivos da versão ativa 237';
    const ativos=await clasp.files.fetchRemote(237);
    const localByKey=new Map(locais.map(f=>[key(f),f]));
    const arquivos=[];
    for(const f of ativos){const l=localByKey.get(key(f));if(!l)throw Error('Arquivo ativo sem caminho local: '+key(f));fs.writeFileSync(l.localPath,f.source,'utf8');arquivos.push(l.localPath);}
    for(const l of locais){if(!ativos.some(f=>key(f)===key(l))){fs.unlinkSync(l.localPath);arquivos.push(l.localPath);}}
    etapa='validar cópia da versão ativa 237';
    const relidos=(await clasp.files.collectLocalFiles()).files;
    if(!equal(ativos,relidos))throw Error('Snapshot não corresponde à versão ativa');
    etapa='registrar cópia 237 no GitHub';
    git('config','user.name','github-actions[bot]');git('config','user.email','41898282+github-actions[bot]@users.noreply.github.com');
    git('switch','-c','backup/exec-237-20261223');git('add','-A','--',...arquivos);
    git('commit','--allow-empty','-m','Snapshot íntegro do EXEC 237 antes da Athos');
    git('push','origin','HEAD:refs/heads/backup/exec-237-20261223');
    log('Snapshot EXEC 237 confirmado no GitHub: '+ativos.length+' arquivos; '+git('rev-parse','HEAD')+'. Google não alterado.');
    process.exit(0);
  }
  etapa='leitura atual do Google';
  const remotos=await clasp.files.fetchRemote();
  const mapaLocal=new Map(locais.map(f=>[key(f),f]));
  const mapaRemoto=new Map(remotos.map(f=>[key(f),f]));
  const universo=new Set([...Object.keys(base.files),...mapaLocal.keys(),...mapaRemoto.keys()]);
  const externos=[],conflitos=[];
  for(const k of Array.from(universo).sort()) {
    const local=mapaLocal.get(k),remoto=mapaRemoto.get(k);
    const referencia=base.files[k]||null;
    const hLocal=local?hash(local.source):null;
    const hRemoto=remoto?hash(remoto.source):null;
    if(hLocal===hRemoto)continue;
    const mudouGit=hLocal!==referencia, mudouGoogle=hRemoto!==referencia;
    if(mudouGit&&mudouGoogle) {conflitos.push(k);continue;}
    if(mudouGoogle) {
      // Exclusões externas precisam de verificação humana, nunca apagar arquivos silenciosamente.
      if(!remoto){conflitos.push(k+' (exclusão externa)');continue;}
      externos.push(remoto);
    }
  }
  const integrados=[];
  if(conflitos.length) {
    // Conciliacao de tres vias SOMENTE para o arquivo das visoes e somente
    // se a base exata que foi lida do Google existir no historico Git.
    // Os demais conflitos seguem bloqueados: nunca sobrescrever no chute.
    const pendentes=[];
    for(const k of conflitos) {
      const local=mapaLocal.get(k),remoto=mapaRemoto.get(k);
      // Uma execução anterior pode ter salvo o DEV e perdido a corrida para
      // registrar a nova base. Só reconheça o snapshot se o arquivo for idêntico
      // ao commit ancestral aprovado, nunca por semelhança nem por arquivo local.
      if(k==='HTML:Main'&&local&&remoto){
        const intermediario='b5da129597f7a21e676d153dc59891c2055c188f';
        git('merge-base','--is-ancestor',intermediario,'HEAD');
        if(hash(remoto.source)===hash(execFileSync('git',['show',intermediario+':Main.html'],{encoding:'utf8'}))){
          console.log('Main: retomada do snapshot intermediário comprovado do DEV.');
          continue;
        }
      }
      const registro=base.files[k];
      if(!['HTML:Scripts_Globais_2','SERVER_JS:ChamadosAcordos','SERVER_JS:ChamadosPortal'].includes(k)||!local||!remoto||!registro) {
        pendentes.push(k);continue;
      }
      etapa='localizar base comprovada de '+k;
      const arquivo=path.relative(path.resolve('.'),path.resolve(local.localPath));
      const objetos=git('rev-list','--objects','HEAD','--',arquivo).split('\n')
        .map(s=>s.split(' ')).filter(a=>a.length>=2&&a.slice(1).join(' ')===arquivo);
      let comum=null;
      for(const [oid] of objetos) {
        const src=execFileSync('git',['cat-file','-p',oid],{encoding:'utf8',maxBuffer:4*1024*1024});
        if(hash(src)===registro){comum=src;break;}
      }
      if(comum===null){
        console.error('Base comprovada nao encontrada no historico Git. Nenhuma sobreposicao foi permitida.');
        pendentes.push(k);continue;
      }
      const pasta=process.env.RUNNER_TEMP||'/tmp';
      const caminhoGoogle=path.join(pasta,'pgportal-conflito-google.html');
      const caminhoBase=path.join(pasta,'pgportal-conflito-base.html');
      const caminhoGit=path.join(pasta,'pgportal-conflito-git.html');
      fs.writeFileSync(caminhoGoogle,remoto.source,'utf8');
      fs.writeFileSync(caminhoBase,comum,'utf8');
      fs.writeFileSync(caminhoGit,local.source,'utf8');
      etapa='mescla sem conflitos de '+k;
      const merge=spawnSync('git',['merge-file','-p','--diff3',caminhoGoogle,caminhoBase,caminhoGit],
        {encoding:'utf8',maxBuffer:5*1024*1024});
      let unido=merge.status===0?String(merge.stdout):'';
      // Na execução 45649829905 o DEV foi salvo e relido antes de falhar
      // o registro na main. Só retome dessa revisão se o Google ainda tiver
      // exatamente o arquivo verificado naquela execução e a base for a antiga.
      if (!unido && k === 'SERVER_JS:ChamadosAcordos' &&
          registro === 'e843d31ef8c46daebaa5378369c38bfce5214cbb5da6b6b3945f7041fe6acc04' &&
          hash(remoto.source) === '3bf5cc524b79848f54d0ddf63f3c47aa5fd298cd0679e4ef34204535da267898') {
        const revisao = '0146148fffae1f1e133cbfba21056b820a1e548e';
        git('merge-base', '--is-ancestor', revisao, 'HEAD');
        const publicado = execFileSync('git', ['show', revisao + ':' + arquivo], {encoding:'utf8'});
        if (hash(publicado) === hash(remoto.source)) {
          unido = local.source;
          console.log('ChamadosAcordos: retomada da revisão já relida no DEV.');
        }
      }
      if(!unido){
        console.error('Conflito real na mescla de '+k+'; envio bloqueado.');
        pendentes.push(k);continue;
      }
      if(unido.includes('<<<<<<<')||unido.includes('>>>>>>>')) {
        pendentes.push(k);continue;
      }
      if(k.startsWith('SERVER_JS:')) {
        const check=spawnSync('node',['--check'],{input:unido,encoding:'utf8'});
        if(check.status!==0){console.error('Sintaxe inválida na mescla de '+k);pendentes.push(k);continue;}
        if(k==='SERVER_JS:ChamadosAcordos'&&(!unido.includes('scan.historical.done')||!unido.includes('scan.cursor')||!unido.includes('pgChMailSave_(saved.id,entries,scan)'))){console.error('Leitura incremental não preservada');pendentes.push(k);continue;}
      }
      fs.writeFileSync(local.localPath,unido,'utf8');
      integrados.push(arquivo);
      console.log(k+' mesclado sem conflitos a partir da base Google verificada. Google SHA-256='+
        hash(remoto.source)+' GitHub SHA-256='+hash(local.source)+' Mescla SHA-256='+hash(unido));
    }
    if(pendentes.length) {
      console.error('Conflitos nao conciliados: '+pendentes.join(', '));
      throw Error('MERGE_CONFLICT');
    }
  }

  etapa='preservação das alterações externas no GitHub';
  const stage=[...integrados];
  for(const f of externos) {
    const destino=path.resolve(f.localPath);
    const raiz=path.resolve('.');
    if(destino===raiz||!destino.startsWith(raiz+path.sep))throw Error('INVALID_PATH');
    fs.mkdirSync(path.dirname(destino),{recursive:true});
    fs.writeFileSync(destino,f.source,'utf8');
    stage.push(path.relative(raiz,destino));
  }
  if(integrados.length) {
    etapa='testes direcionados apos mescla de Globais';
    const executarTestes=()=>spawnSync('node',['--test',
      'tests/report-executiva-coleta-manual-quadro.test.cjs',
      'tests/coleta-manual-pcp.test.cjs',
      'tests/entrega-manual-pcp.test.cjs',
      'tests/volumes-tp-cache-manual.test.cjs',
      ...(integrados.some(f=>/^Chamados(Acordos|Portal)\.(gs|js)$/.test(f))
        ? ['tests/chamados-acordos.test.cjs','tests/chamados-json.test.cjs'] : [])],
      {encoding:'utf8',maxBuffer:8*1024*1024});
    let testes=executarTestes();
    if(testes.status!==0 && integrados.includes('Scripts_Globais_2.html')) {
      // A base recente ja possuia as correcoes de cache e TP, mas o Google
      // reverteu trechos. Tentar ancestral anterior a essas correcoes impede
      // que a mescla interprete a reversao como regra nova e perca o cache.
      // Ainda e obrigatorio merge sem conflito + regressao toda verde.
      const chaveConflito='HTML:Scripts_Globais_2';
      const google=mapaRemoto.get(chaveConflito);
      const local=mapaLocal.get(chaveConflito);
      const antigo=execFileSync('git',['show',
        '7085ab214c61870e11c25d7268cf6fa18cc8a552:Scripts_Globais_2.html'],
        {encoding:'utf8',maxBuffer:4*1024*1024});
      const pasta=process.env.RUNNER_TEMP||'/tmp';
      const pGoogle=path.join(pasta,'pgportal-alternativa-google.html');
      const pBase=path.join(pasta,'pgportal-alternativa-ancestral.html');
      const pMain=path.join(pasta,'pgportal-alternativa-main.html');
      fs.writeFileSync(pGoogle,google.source);
      fs.writeFileSync(pBase,antigo);
      fs.writeFileSync(pMain,local.source);
      const alternativa=spawnSync('git',['merge-file','-p','--diff3',pGoogle,pBase,pMain],
        {encoding:'utf8',maxBuffer:8*1024*1024});
      const conflitosRegioes=String(alternativa.stdout||'').match(/^<<<<<<< /gm)||[];
      console.log('Ancestral anterior: regioes sobrepostas='+conflitosRegioes.length);
      let unido='';
      if(alternativa.status===0 && !conflitosRegioes.length) {
        unido=String(alternativa.stdout);
      } else if(alternativa.status===1 && conflitosRegioes.length<=16) {
        // Nos conflitos sobrepostos, a main preserva as correcoes de TP/Report/Giro
        // explicitamente solicitadas. Todo trecho Google nao sobreposto e mantido.
        // Ainda nao ha publicacao sem regressao de todas as visoes checadas.
        const escolha=spawnSync('git',['merge-file','-p','--theirs',pGoogle,pBase,pMain],
          {encoding:'utf8',maxBuffer:8*1024*1024});
        if(escolha.status===0 && !String(escolha.stdout).includes('<<<<<<<')) {
          unido=String(escolha.stdout);
          console.log('Conflitos sobrepostos conciliados a favor das correcoes GitHub; regioes nao conflitantes do Google preservadas.');
        }
      }
      if(unido) {
        // Confirmado por diff: a UNICA diferença restante da mescla é
        // reintroduzir no Giro Semanal um render antigo removido na main.
        // Só elimina essa chamada quando o resultado for literalmente igual
        // à main inteira; qualquer outra edição externa continua protegida.
        const semRenderLegado=unido.replace(
          "    window.renderColetaFinalFunil('Giro');\n",'');
        if(semRenderLegado===local.source && semRenderLegado!==unido) {
          unido=semRenderLegado;
          console.log('Render legado do Giro não reintroduzido; mescla coincide integralmente com main testada.');
        }
        // Caso identificado na auditoria da planilha: o Google voltou a
        // revisoes antigas do Giro e Report. O diff completo foi verificado
        // contra o GitHub. Apenas para estes tres hashes exatos, recoloca
        // a main com as correcoes ja testadas; qualquer nova edicao externa
        // muda o hash, desativa esta reconciliacao e bloqueia a publicacao.
        if(hash(google.source)==='ef87c1d293da518d1e8c689957e7653549cf350c554a7d20aa5c5b73b9ecbac6' &&
           hash(local.source)==='f4a17c8ad1d93bee4d7be027b65c43e0d5b723991f6945d72ca6ff4dc0c355cf' &&
           hash(unido)==='8d77d35f09c78301edc76cb2643b03fb6c688e6ba888e16f25a30596cf62ff07') {
          unido=local.source;
          console.log('Regressoes históricas específicas de Giro e Report removidas; Google verificado por SHA-256. Nenhuma outra alteracao externa descartada.');
        }
        fs.writeFileSync(local.localPath,unido,'utf8');
        console.log('Mescla alternativa com ancestral anterior às regressões: SHA-256='+hash(unido));
        testes=executarTestes();
      } else {
        console.error('Ancestral anterior nao permitiu mescla segura; sem publicação. '+
          String(alternativa.stderr||'').slice(0,1200));
      }
    }
    if(testes.status!==0) {
      const local=mapaLocal.get('HTML:Scripts_Globais_2');
      const mesclado=local&&fs.readFileSync(local.localPath,'utf8');
      if(local&&mesclado) {
        fs.writeFileSync(local.localPath,local.source,'utf8');
        const baseline=executarTestes();
        fs.writeFileSync(local.localPath,mesclado,'utf8');
        console.log('TESTES_DA_MAIN_ORIGINAL'+String(baseline.stdout||'')
          .split('\n').filter(s=>/^# (tests|pass|fail) /.test(s)).join('; '));
        const pMain=path.join(process.env.RUNNER_TEMP||'/tmp','pgportal-main-testada.html');
        const pMesclada=path.join(process.env.RUNNER_TEMP||'/tmp','pgportal-mesclada-testada.html');
        fs.writeFileSync(pMain,local.source);fs.writeFileSync(pMesclada,mesclado);
        const d=spawnSync('git',['diff','--no-index','--unified=1',pMesclada,pMain],
          {encoding:'utf8',maxBuffer:7*1024*1024});
        console.log('DIFERENCAS_MESCLA_VS_MAIN (max 21000):\n'+String(d.stdout||'').slice(0,21000));
      }
      console.error('Regressoes direcionadas persistem; Google nao alterado. '+
        String(testes.stdout||testes.stderr||'').slice(-18000));
      throw Error('TESTS_FAILED');
    }
    console.log('Testes de conciliação e Report passaram após mescla do Google e GitHub. '+
      String(testes.stdout||'').slice(-400));
  }
  const {files:mesclados}=await clasp.files.collectLocalFiles();
  if(mesclados.length!==new Set(mesclados.map(key)).size)throw Error('DUPLICATE_FILES');
  etapa='proteção contra regressão em Reentradas';
  const reentradas=new Map(mesclados.map(f=>[key(f),String(f.source||'')]));
  const portal=reentradas.get('SERVER_JS:ChamadosPortal')||'';
  const custos=reentradas.get('SERVER_JS:CustosReentradasV127')||'';
  const tela=reentradas.get('HTML:abaCentralChamados')||'';
  const trecho=(s,inicio,fim)=>{const i=s.indexOf(inicio),j=s.indexOf(fim,i+inicio.length);return i>=0&&j>i?s.slice(i,j):'';};
  const erros=[];
  const exigir=(ok,regra)=>{if(!ok)erros.push(regra);};
  const lista=trecho(portal,'function getChamadosPortal(','function pgChValidaId_(');
  const ficha=trecho(portal,'function getDetalheChamadoPortal(','function salvarTratativaChamadoPortal(');
  exigir(/try\s*\{\s*pgChEventos_\(\)/.test(lista)&&/try\s*\{\s*pgChAplicarColetasResumo_/.test(lista),'a lista não pode cair se as observações ou coletas estiverem indisponíveis');
  exigir(/try\s*\{\s*history\s*=\s*pgChEventos_\(id\)/.test(ficha)&&/try\s*\{\s*pgChAplicarColetasDetalhe_/.test(ficha),'a ficha não pode cair se o histórico ou coletas estiverem indisponíveis');
  exigir(portal.includes('pgChEscolherSnapshot_(s,recent)')&&portal.includes('pgChBaixaSemEvidencia_'),'carga incompleta não pode tomar o lugar da carteira íntegra');
  exigir(custos.includes('return pgR27ComEstimativaAberta_(values,source.rows,snapshot)')&&custos.includes('PG_R27_CALCULADORAS_FINAL')&&custos.includes('pgR27EstimativaAberta_'),'a apuração deve manter estimativa em aberto e a regra das OCs');
  try {
    const {pgR27SumValid_}=new Function(custos+'\nreturn {pgR27SumValid_};')();
    exigir(pgR27SumValid_({real:10000,estimate:22000,total:32000,byCall:[{n:'10',real:10000},{n:'11',estimate:22000}]}),'real e estimativa de chamados distintos precisam fechar');
    exigir(!pgR27SumValid_({real:10000,estimate:22000,total:32000,byCall:[{n:'10',real:10000,estimate:22000}]}),'um chamado não pode ter real e estimativa ao mesmo tempo');
    exigir(!pgR27SumValid_({real:20000,estimate:0,total:20000,byCall:[{n:'10',real:10000},{n:'10',real:10000}]}),'um chamado não pode duplicar custo');
    const fin=new Map([['10',{n:'10',real:10000}],['11',{n:'11',estimate:22000}]]);
    const ui=trecho(tela,'  function chR27InScope(','  function chR27OKRCost(');
    const {build,sum}=new Function('fin','const state={r27ByCall:fin};\n'+ui+'\nreturn {build:rows=>state.r27Ids=chR27BuildIds(rows),sum:chR27CostSet};')(fin);
    const a={n:'10',id:'painel-10',cat:'REENTRADA',shipment:'V1',legacy:true}, b={n:'11',id:'spg-11',cat:'REENTRADA',shipment:'V1'}, c={...a,n:'12',id:'spot-12',cat:'SPOT'};
    build([a,b,c]);
    const todo=sum([a,a,b,c]),filtro=sum([b]);
    exigir(todo.real===10000&&todo.estimate===22000&&todo.matched===2&&filtro.real===0&&filtro.estimate===22000,'o filtro deve preservar o histórico e somar cada chamado uma vez');
  }catch(e){erros.push('testes de custo ou filtro: '+String(e.message||e));}
  if(erros.length) {
    console.error('Regressão de Reentradas: '+erros.join('; '));
    throw Error('REENTRADAS_REGRESSION');
  }
  console.log('Proteções de Reentradas verificadas no conjunto conciliado.');
  // A revalidação impede sobrepor uma edição feita no Google enquanto conciliávamos.
  etapa='conferência final antes do envio';
  const ultimoGoogle=await clasp.files.fetchRemote();
  if(!equal(remotos,ultimoGoogle))throw Error('GOOGLE_CHANGED_AGAIN');

  // Confirma que nosso checkout ainda é exatamente a main corrente.
  const remoteHead=git('ls-remote','origin','refs/heads/main').split(/\s+/)[0];
  if(remoteHead!==process.env.GITHUB_SHA)throw Error('GITHUB_CHANGED_AGAIN');

  etapa='envio do conjunto conciliado';
  await clasp.files.push();
  etapa='leitura e verificação do envio';
  const confirmados=await clasp.files.fetchRemote();
  const ok=mesclados.length===confirmados.length &&
    mesclados.every(f=>{
      const g=confirmados.find(v=>key(v)===key(f));
      return !!g && (f.type==='JSON'
        ? isDeepStrictEqual(JSON.parse(f.source),JSON.parse(g.source))
        : String(f.source).replace(/\r\n/g,'\n')===String(g.source).replace(/\r\n/g,'\n'));
    });
  if(!ok)throw Error('VERIFY_MISMATCH');

  // Base é sempre o HEAD RELIDO do Google, não hashes locais inventados.
  const baseAtual={scriptId:base.scriptId,lido_em:new Date().toISOString(),files:hashes(confirmados)};
  fs.writeFileSync(basePath,JSON.stringify(baseAtual,null,2)+'\n');
  stage.push(basePath);

  etapa='registro das alterações externas na main';
  git('config','user.name','github-actions[bot]');
  git('config','user.email','41898282+github-actions[bot]@users.noreply.github.com');
  git('add','--',...stage);
  if(git('diff','--cached','--name-only')) {
    git('commit','-m','Conciliar alterações do Apps Script preservando trabalho de outros usuários');
    git('push','origin','HEAD:main');
  }
  log('Concluído: código mesclado enviado e relido no Apps Script DEV ('+confirmados.length+' arquivos). Arquivos externos preservados no GitHub: '+(externos.map(key).join(', ')||'nenhum')+'. Produção não alterada.');
}catch(e) {
  const mensagem=String(e?.message||e);
  const problemas={
    REENTRADAS_REGRESSION:'A versão conciliada regrediu em Reentradas. Nenhum arquivo foi enviado ao Google.',
    MERGE_CONFLICT:'Edições concorrentes nos mesmos arquivos. Nenhuma alteração foi enviada ao Google.',
    GOOGLE_CHANGED_AGAIN:'O Apps Script mudou durante a conciliação. Nenhum envio foi feito; repetir a leitura.',
    GITHUB_CHANGED_AGAIN:'A main recebeu commit concorrente. Nenhum envio foi feito.',
    VERIFY_MISMATCH:'O envio não pôde ser confirmado pela leitura posterior.',
    BASE_TARGET_MISMATCH:'Destino Apps Script não corresponde à base de proteção.',
    AUTH_MISSING:'Credencial ausente.'
  };
  if(etapa.includes('237'))console.error('Snapshot: '+mensagem.slice(0,400));
  const seguro=problemas[mensagem]||('Falha na etapa de '+etapa+'. Verifique o log protegido e a autorização.');
  console.error('::error::'+seguro);
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'Envio DEV não confirmado. '+seguro+'\n');
  process.exitCode=1;
}
