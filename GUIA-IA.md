# Guia para a IA que for mexer neste projeto

Leia tudo antes de propor mudança. A dona é a Sophia; ela não programa e usa o iPhone. Fale em português simples.

## O que é
App do Vôlei Gran Felicitá (lista de presença, pagamento, portaria) + robô de WhatsApp, a **Felice**.
Tudo roda na máquina da Oracle `bot-volei`. O ramo certo é **`oracle`** (o `main` e a parte de Netlify do README são antigos).

| Arquivo | O que faz |
|---|---|
| `public/logic.js` | Regras do app: jogos, lista, pagamento, férias (`PAUSA_ATE`) |
| `server.js` | Servidor do app (porta 3077, pm2 `volei`) |
| `src/page.html` | Tela do app. Depois de mudar, rodar `node build.js` |
| `lib/atendente.js` | **A Felice**: instruções, boas-vindas, cadastro, senha, encerramento, chamada ao Gemini |
| `lib/comprovante.js` | Lê o comprovante do Pix |
| `bot/robo.mjs` | Robô do WhatsApp (Baileys): entrega mensagens e avisos nos grupos. Serviço `volei-bot` |
| `scripts/` | Instalar, atualizar, ver situação |

Caminho de uma mensagem: WhatsApp → `robo.mjs` → `POST /api/atendente` (só aceita da própria máquina) → `lib/atendente.js` → API do Gemini → resposta.
Os textos das regras são montados pela função `fatos()` a cada mensagem, lendo o app. Mudou no app, muda a resposta.

## Onde mudar o quê (em `lib/atendente.js`)
- Boas-vindas: `BOAS_VINDAS` e `APRESENTA`
- Encerramento: `PERGUNTA_FIM` e `TCHAU`. Tempo até perguntar: `ATD_QUIETO` em `bot/robo.mjs`
- Jeito de falar e perguntas do cadastro: `INSTRUCOES`
- Regras que ela explica: `fatos()`
- Mensagem depois do cadastro: final da função `cadastrar()`
- Modelos do Gemini: `MODELS`

## Regras do negócio
- Jogos: segunda e quinta. Quarta é fechada: só quem tem a quarta ativada. **Nunca** citar a quarta em cadastro nem pra quem não tem.
- Cadastro novo entra sempre sem a quarta. Perguntar só o nome; se já existir, UM sobrenome. Sobrenome igual = já tem cadastro; diferente = cadastra.
- Senha: 3 últimos números do CPF + 1 letra.
- Pagamento de cadastro novo: R$ 5 por jogo, na véspera; ou o mês inteiro = R$ 5 x (segundas + quintas do mês) - R$ 5. Convidado: R$ 5 por jogo. Quarta não é cobrada. Morador e comissão não pagam. Cadastro antigo: R$ 5 por mês.
- Pode dizer o nome de quem é da comissão (nunca o telefone). As regras completas estão no grupo do vôlei no WhatsApp (o verde).
- Chamar a comissão só em último caso. A Felice manda WhatsApp para Sophia e Fábio (`AVISAR` em `lib/atendente.js`), no celular salvo no cadastro deles no app.

## Não faça
1. Não reescreva arquivos inteiros. Mostre só o trecho a trocar, dizendo o arquivo, o texto antigo e o novo.
2. Não crie outro robô, nem `index.js`/`index.mjs` em `~/volei-bot-v2`, nem outro serviço.
3. Não dê à IA senha de admin nem acesso livre a `/api/action`. Quem decide cadastro e senha é o código, não a IA.
4. Não mande ao Gemini CPF inteiro, senhas, nível dos jogadores nem o estado completo do app.
5. Senha só vai para o celular salvo no próprio cadastro (`reenviarSenha`). Não afrouxe isso.
6. O robô não responde dentro dos grupos.
7. Não apague `data.json`, `uploads/`, `~/volei-bot-v2/auth_info`, `~/volei-bot-v2/state.json`, `~/.volei-*`.
8. Não peça para colar chave ou senha no chat nem em arquivo do GitHub: o repositório é público. A chave do Gemini fica em `~/.volei-atendente.json`.

## Como colocar uma mudança no ar
Sempre passe primeiro o comando de `ssh`, depois o resto.
1. Editar o arquivo no GitHub, ramo `oracle`, e confirmar (Commit changes).
2. Na máquina: `cd ~/volei-gran-felicita && git pull --ff-only && node --check lib/atendente.js && node --check bot/robo.mjs && node --check server.js && bash scripts/robo-atualizar.sh`
3. Conferir: `bash scripts/robo-ver.sh`

Atenção: nessa máquina o `public/logic.js` pode ter a data das férias alterada à mão. Se o `git pull` reclamar, não descarte sem olhar `git diff public/logic.js`.

## Se quebrar
`cd ~/volei-gran-felicita && bash scripts/voltar.sh` volta a Felice e o robô para a versão que funcionava (não mexe em jogadores nem pagamentos).
Desligar só a Felice: `bash scripts/atendente.sh desligar`. Ligar: `ligar`.
