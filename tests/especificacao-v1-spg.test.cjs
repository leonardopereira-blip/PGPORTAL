const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const c=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','EspecificacaoPortalV1.gs'),'utf8'),c);
test('API_SPG separa cliente, capa e avaliação e consolida ficha por SKU sem duplicar',()=>{
  const cab=vm.runInContext('PG_ESPEC_V1_CAMPOS_',c);
  const linhas=[['0001','Avaliações','LIVRO','Sim','Capa Padrão','ALUNO'],
    ['0002','','AVALIACAO','Não','Capa personalizada','ALUNO|PROFESSOR'],
    ['0002','','AVALIACAO','Não','Capa personalizada','ALUNO|PROFESSOR'],
    ['0003','','LIVRO','',''],
    ['0004','','LIVRO','Sim','Capa personalizada','PROFESSOR'],
    ['0004','','LIVRO','Não','Capa personalizada','PROFESSOR']];
  const cols=cab.map((h,i)=>[h,...linhas.map(l=>l[i])]);
  const r=JSON.parse(JSON.stringify(c.pgEspecV1Indice_(cols)));
  assert.deepEqual(r,{'0001':['Sim','Não','Sim','LIVRO','Aluno'],'0002':['Não','Sim','Sim','AVALIACAO','Aluno e professor'],
    '0003':['','','Não','LIVRO',''],'0004':['','Sim','Não','LIVRO','Professor']});
  cols[0][0]='Gráfica';
  assert.throws(()=>c.pgEspecV1Indice_(cols),/Cabeçalhos/);
});
