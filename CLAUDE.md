# Instrucoes para o Claude

Siga integralmente as regras de `AGENTS.md` (as mesmas usadas pelo ChatGPT/Codex) e o fluxo descrito em `FLUXO_TESTES.md`.

@AGENTS.md

## Resumo para o Claude

- Envie as alteracoes implementadas direto para `main`; o workflow `atualizar-testes.yml` atualiza o `/dev`.
- Para so republicar o `/dev`, atualize `PUBLICAR_DEV.json` com novo `solicitado_em` (UTC) e o motivo.
- Producao (`exec`): somente com pedido explicito do usuario na conversa, atualizando `PUBLICAR_EXEC.json` (workflow `publicar-exec.yml`). Nunca execute `publicar.cmd`.
- Depois do push, acompanhe o workflow do commit (`gh run list` / `gh run watch`) e informe o resultado; sem acesso ao resultado, diga que a atualizacao nao foi confirmada.
