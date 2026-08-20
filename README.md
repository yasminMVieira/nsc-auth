# nsc-auth

Login por código de e-mail, compartilhado entre os apps da Paróquia N. S. do Caminho.

A pessoa digita o e-mail, recebe um código de 6 dígitos e ganha uma sessão.
O pacote cuida de gerar o código, guardar só o hash, expirar, limitar tentativas,
frear varredura por origem, assinar a sessão e proteger rotas.

O pacote **não conhece** o modelo de usuário de nenhum app. Cada projeto entrega
as funções de busca, o que permite bancos de usuários totalmente separados.

## Instalando

```bash
npm install github:yasminMVieira/nsc-auth
```

## Usando

```ts
import { criarAuth } from 'nsc-auth';
import User from './models/User';

export const auth = criarAuth({
  jwtSecret: process.env.JWT_SECRET!,   // mínimo 32 caracteres
  nomeDoGrupo: 'PASCOM NSC',            // aparece no e-mail

  buscarPorEmail: async (email) => {
    const doc = await User.findOne({ email });
    return doc && { id: String(doc._id), name: doc.name, email: doc.email, status: doc.status, doc };
  },
  buscarPorId: async (id) => {
    const doc = await User.findById(id);
    return doc && { id: String(doc._id), name: doc.name, email: doc.email, status: doc.status, doc };
  },
});
```

E no app Express:

```ts
app.set('trust proxy', 1);      // sem isto o freio por origem vale para o mundo todo
app.use('/api', auth.router);   // request-code, verify-code e me

app.get('/api/algo', auth.requireAuth, auth.requireApproved, handler);
app.post('/api/outro', auth.requireAuth, auth.requireAdmin, handler);
```

## Regras de situação

Por padrão o pacote assume os selos usados no site dos acólitos:

- `temAcesso`: status `aprovado` ou `admin`
- `bloqueado`: status `inativo` ou `recusado`
- `ehAdmin`: status `admin`

Se o seu app usar outros nomes, passe as três funções na configuração.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `JWT_SECRET` | assina a sessão e deriva o hash dos códigos. `openssl rand -hex 32` |
| `RESEND_API_KEY` | envio por HTTPS, funciona em qualquer hospedagem |
| `MAIL_FROM` | remetente, de um domínio verificado no Resend |
| `MAIL_REPLY_TO` | para onde vão as respostas, já que o remetente não recebe |
| `GMAIL_USER` e `GMAIL_PASS` | alternativa por SMTP, usada só se não houver `RESEND_API_KEY` |

## Mexendo no pacote

```bash
npm run rebuild
```

Instala o necessário, compila e remove de novo as dependências de build. Esse
último passo evita que o app que consome o pacote enxergue duas cópias do
express e do mongoose, o que confunde o TypeScript.
