# Configurar o login do MultiTela (Supabase, grátis)

Faça uma vez. Depois disso você cria e bloqueia os usuários dos seus amigos pelo site do Supabase,
sem precisar de versão nova do app.

## 1. Criar o projeto
1. Entre em **supabase.com** → **Start your project** → crie a conta (pode ser com o GitHub).
2. **New project**: nome `multitela`, crie uma senha do banco (guarde, mas o app não usa), região **South America (São Paulo)**.
3. Espere uns 2 minutos até o projeto ficar pronto.

## 2. Fechar o cadastro público (importante)
**Authentication → Sign In / Providers → Email**:
- desligue **Allow new users to sign up** (assim ninguém cria conta sozinho; só você);
- **Confirm email** pode ficar desligado.
Salve.

## 3. Pegar os dados para o app
**Project Settings → API Keys** (ou o botão **Connect** no topo):
- **Project URL** — algo como `https://abcdefgh.supabase.co`
- a chave **anon public** ou **publishable** (`sb_publishable_...` ou um texto longo `eyJ...`)

Mande esses **dois** para mim (ou coloque em `src/auth-config.json`). Eles são públicos por natureza.
**Nunca** mande nem coloque no app a chave **service_role** / **secret**.

## 4. Criar um usuário para um amigo
**Authentication → Users → Add user → Create new user**:
- Email: `nomedoamigo@multitela.app` (o amigo digita só `nomedoamigo` no app)
- Password: a senha que você vai passar para ele
- marque **Auto Confirm User**

## 5. Bloquear ou remover alguém
**Authentication → Users** → clique no usuário → **Delete user** (ou **Ban user**, se aparecer).
O app dele trava em até 30 minutos (ou na hora, ao reabrir).
Para trocar a senha de alguém: apague e crie de novo com a senha nova.

## Como funciona no app
- O amigo abre o MultiTela, digita usuário e senha uma vez; com **Manter conectado** ele não digita de novo.
- A senha nunca fica salva no PC dele; fica só um código de sessão criptografado.
- Sem internet, o app continua funcionando por até 3 dias.
- As contas dos jogos de cada pessoa ficam só no PC dela. O instalador não leva as suas.
