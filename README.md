# MultiTela

## Baixar
- **Instalador (recomendado, atualiza sozinho):** [MultiTela-Setup.exe](https://github.com/jpmarsal1998/multitela/releases/latest)
- **Versão .zip (sem instalar):** na mesma página, arquivo `MultiTela-x.y.z-win.zip`
- Todas as versões: [Releases](https://github.com/jpmarsal1998/multitela/releases)


Vários jogos e contas lado a lado, cada conta com **login e cookies isolados**, sem limite de telas.

## Interface (1.13)

- **Barra de jogos (esquerda):** um ícone por jogo, com o número de contas jogando e um ponto laranja quando alguma tem aviso. Embaixo: todos os jogos juntos, avisos e configurações. Botão direito no ícone: nova conta, renomear, abrir todas/espera.
- **Lista de contas:** clique seleciona (moldura roxa no painel) ou abre quem está em espera; duplo clique amplia; botão direito ou ⋯ abre o menu da conta (ampliar, recarregar, espera, minimizar, modo leve, editar, login, proxy, testar IP, duplicar, excluir). Filtros Todas / Jogando / Avisos. Arraste uma conta para mudar a ordem na tela.
- **Busca (Ctrl+K):** acha contas e ações ("config", "recarregar todas", "layout destaque"…). Enter abre.
- **Barra de cima:** Grade / Destaque / Janelas, colunas, proporção, "Leve nos escondidos", CPU, RAM e FPS, abrir todas / todas em espera.
- **Painéis:** a faixa mostra nome e FPS; os botões aparecem ao passar o mouse. Com problema, a moldura fica laranja com "Recarregar agora".
- **Barra de baixo:** contas abertas, proxies, avisos (clique para ver), último aviso e versão.
- **Editor da conta:** abas Geral, Login, Proxy e Avançado. Enter salva.
- **Configurações:** perfis de um clique (Máximo, Equilibrado, Economia) e as opções por seção.
- **Minimizar:** botão ao lado do ⏸ na lista e na faixa de cada painel. A conta continua rodando (em modo leve, se "Leve nos escondidos" estiver ligado).
- **Janela de desempenho:** clique em CPU/RAM/FPS na barra de cima (ou Ctrl+K → "desempenho"). Abre uma janelinha que fica por cima do jogo com FPS médio, processador, processo de vídeo, memória, o gargalo do momento em uma frase e o FPS/RAM de cada conta. Ela lembra onde você deixou.
- **Abertura mais leve:** ao iniciar (ou "Abrir todas"), as contas começam a carregar uma de cada vez, a cada ~1 s, em vez de todas juntas.
- **Atalhos:** Alt+1 a 9 amplia o painel, Ctrl+Tab troca de jogo, Ctrl+K busca, Esc volta. Funcionam com o jogo em foco.

## Bot
- Em cada conta: ✎ > aba **Bot**. Dois modos: **Piloto automático** (padrão) e **Roteiro**. Os dois rodam só no seu PC, sem custo.

### Piloto automático
- Não precisa configurar botão: ele reconhece botões úteis pelo nome (coletar, resgatar, receber, entregar missão, equipar melhor…), abre os menus um a um, fecha janelas e volta para a tela onde você estava.
- **Aprende:** guarda quais menus renderam e visita esses primeiro; os que nunca rendem são vistos cada vez menos. Botão que não faz nada 3 vezes fica 24 h de lado. Menu com bolinha de aviso passa na frente.
- Evoluir e batalhar vêm desmarcados porque gastam recursos ou energia.
- **Nunca faz** (além da trava de compra e venda): resetar, desmontar, descartar, sacrificar, renascer, gastar diamante/gema, loja, PvP, chat, configurações, sair da conta. "Sempre clicar em" libera um nome específico dessa lista; a trava de compra e venda não tem exceção.
- Não é um modelo de IA: são regras com memória. Ele não entende estratégia nem compara itens por conta própria.
- Limites por rodada: 120 cliques e 10 minutos.

### Roteiro (ações pré-definidas)
- Escreva um roteiro, escolha de quanto em quanto tempo repetir e ligue.
- **Gravar meus cliques:** com o jogo aberto, clique no botão e jogue normalmente. Cada clique vira uma linha no fim do roteiro. O que é bloqueado entra como comentário.
- Comandos (blocos com recuo, como no Python):
  ```
  clicar "Recompensas"
  tentar clicar "Coletar tudo"      # se não achar, segue
  clicar "Coletar" 2                # o segundo botão igual
  digitar 10 em "Quantidade"
  esperar 3                         # segundos
  esperar aparecer "Vitória" 60     # até 60 s
  se aparecer "Mochila cheia":
      clicar "Desmontar"
  senão:
      clicar "Caçar"
  se "Energia" > 50:                # lê o número logo depois do nome
      clicar "Masmorra"
  repetir 5:
      clicar "Treinar"
  repetir enquanto aparecer "Coletar":
      clicar "Coletar"
  a cada 4 horas:                   # este bloco só roda de 4 em 4 horas
      clicar "Baú grátis"
  todo dia às 09:00:                # uma vez por dia, na primeira rodada depois das 9h
      clicar "Recompensa diária"
  parar
  ```
- "a cada" e "todo dia" são conferidos quando a rodada começa a passar por eles: deixe "Repetir a cada" menor que esses intervalos.
- **Copiar ajustes para as outras contas deste jogo:** leva modo, roteiro e o que o piloto aprendeu, sem ligar nem desligar o bot.
- `clicar` procura o botão por até 5 s. Se não achar, **a rodada para ali**, para não clicar fora de ordem; use `tentar clicar` quando o botão nem sempre existe.
- O nome vale sem acento, maiúscula ou número: "Coletar" acha "Coletar (3)". Se servir para vários botões diferentes, o app pede o nome completo.
- Joga dentro do painel já logado, com a conta aberta, minimizada ou na bandeja. Em espera, não. Limites por rodada: 500 ações e 30 minutos.
- **Trava:** recusa cliques em market, comprar, vender, leilão, troca, recarga, Pix e pagamento, inclusive "Confirmar" dentro de uma janela desses assuntos. NPC de compra e venda também fica bloqueado. Ela reconhece palavras (`src/bot/trava.js`): um botão com nome inesperado pode passar, então acompanhe as primeiras rodadas. Também barra requisições com esses nomes durante a rodada, mas não o que o jogo envia por WebSocket.
- O bot só digita números, não preenche senha e não abre outros sites.
- Botões só com imagem, sem nenhum nome, e jogos desenhados só em canvas não funcionam.
- ⚠️ Confira se o jogo permite bots. Use por sua conta e risco.

## Contas por jogo (barra lateral)
- Cole o endereço do jogo (opcional: nome do jogo e da conta) e clique **+ Adicionar conta**.
- As contas ficam agrupadas por jogo, com "N jogando · M salvas".
- **+ Conta** no grupo cria outra conta do mesmo jogo, com login separado.
- Em cada conta: **Ver** (só ela na tela; clique de novo para voltar), **✎** (editar),
  **_** (minimizar: continua rodando escondida) e **⏻** (abrir ou colocar **em espera**).
- **Em espera = 0 MB de memória.** O login continua salvo. No painel aparece "▶ Abrir jogo".
- No ✎: nome, jogo, endereço, **número do painel**, tirar/pôr na tela, texto de queda,
  proxy, Testar IP, Destacar, Limpar login e Excluir.
- Duplo clique no nome do jogo renomeia o grupo.

## Login do MultiTela (para passar a amigos)
- Com o Supabase configurado (veja **CONFIGURAR-LOGIN.md**), o app só abre com usuário e senha.
- Você cria, bloqueia e apaga usuários pelo site do Supabase, sem versão nova.
- **Manter conectado**: entra sozinho nas próximas vezes. A senha não fica salva, só um código de sessão criptografado.
- **Sair**: aba Tela, embaixo.
- As contas dos jogos ficam só no PC de cada um: o instalador sai limpo.

## Jogos separados (barra de jogos, à esquerda)
- Cada jogo ganha um botão com o ícone do site; o número verde mostra quantas contas estão jogando.
- Clicar num jogo mostra **só as telas daquele jogo**. Os outros jogos **continuam rodando** escondidos.
- **▦ Todos** junta tudo na mesma tela, como antes.
- Abrir/Ver uma conta de outro jogo troca para aquele jogo sozinho.

## Modo leve (🪶)
- Botão 🪶 na conta ou na barra do painel: some com imagens, o desenho do jogo, fundos e animações; ficam só textos e números.
- A conta passa a desenhar 5 vezes por segundo: quase não gasta CPU nem placa de vídeo, e o jogo continua rodando.
- **🪶 Leve todos / 🎮 Completo todos** na aba Tela.
- Jogos que desenham tudo no canvas (sem texto na página) ficam em branco no modo leve.

## Layout por jogo
- Com um jogo escolhido na barra de jogos, **Grade / Destaque / Janelas** vale só para aquele jogo.
- Em **▦ Todos**, a escolha vale para todos os jogos.

## Verificação anti-robô (Cloudflare, reCAPTCHA)
- No FPS **Automático** o app não mexe em nada dentro da página, e as páginas de verificação nunca são tocadas.
- Se a verificação falhar com um FPS escolhido (60, 144...), deixe aquele jogo em **Automático** (✎ → FPS desta conta), faça a verificação e volte.
- Proxy ruim ou de datacenter também faz a verificação falhar: teste sem proxy.
- Desde a 1.8.0 o app usa um Chrome atual (a Cloudflare recusa navegadores desatualizados).

## Modo de desempenho (aba Tela)
- **⚡ Desempenho** (padrão): usa mais RAM (~35 MB a mais por tela) para o JavaScript dos jogos limpar a memória com menos frequência e cada site rodar no próprio processo, espalhado pelos núcleos do processador.
- **🪶 Economizar RAM**: para PCs com pouca memória.
- Trocar o modo pede para reiniciar o app.

## Entrar com Google / Facebook / Discord
- O botão do jogo abre uma janelinha de login; ao terminar ela fecha e o jogo já entra logado.
- Cada conta tem a própria sessão: dá para usar um Google diferente em cada conta.
- A janela de login é um navegador limpo (sem nenhum script do app), só com a sessão da conta.
- Se o Google mostrar "Não foi possível fazer o login", clique em **Tentar novamente**; se continuar, feche a janelinha e clique de novo no botão do jogo.

## Login automático e autoinicialização (✎ de cada conta)
- **Login automático**: guarde usuário e senha da conta e marque "Entrar sozinho". Quando a tela de login
  do jogo aparecer (ao abrir, ao reconectar ou se a sessão cair), o app preenche e clica em Entrar.
  - Fica de olho o tempo todo: logo depois de carregar (ou de uma reconexão do assistente) confere a cada 2 s,
    depois a cada 10 s, então também entra de novo se o jogo deslogar no meio.
  - Procura na página e dentro de iframes, só no site do próprio jogo (ou no domínio de login de "Avançado").
  - Login em duas etapas (e-mail → Continuar → senha) também funciona.
  - Página de entrada antes do login (ex.: "Já tenho conta"): o app clica no botão e depois preenche. Reconhece "Já tenho conta", "Fazer login", "Entrar na conta", "Sign in", "Log in", "Iniciar sesión"… ("Entrar" sozinho não, porque o jogo tem botões "Entrar" na dungeon, guilda etc.). Se o seu jogo usar outro texto, escreva-o em "Se o login não funcionar → Botão que abre o login".
  - Confere se deu certo (a tela de login some: "Login feito ✓"). 3 tentativas sem sucesso: pausa por 15 min,
    para não bloquear a conta, e o status da conta mostra "🔑 Login automático pausado".
  - "Entrar agora" testa na hora. Em "Avançado" dá para indicar os campos se o site for diferente.
  - A senha aparece no campo e fica guardada no PC.
  - Não funciona em login desenhado dentro do jogo (canvas) nem com captcha.
- **Manter ativo (anti-AFK)** (1.13.4), em Avançado ou no ⋯ da conta: se ninguém mexer na conta por 1–15 min,
  o app mexe o mouse dentro do jogo (ou aperta uma tecla: Shift, Espaço, setas, WASD), para o jogo não
  desconectar por inatividade. Não mexe no seu mouse e nunca clica. Se você mexer na conta, o tempo recomeça.
  Botão direito no ícone do jogo → "Manter ativo em todas deste jogo". A lista mostra "ativo" e a hora do
  último movimento. Desligado por padrão. ⚠️ Alguns jogos proíbem anti-AFK nas regras: use por sua conta e risco.
- **Abrir sozinha quando o MultiTela iniciar**: desmarcado = a conta começa em espera.
- Aba Tela: **Iniciar com o Windows** (e, se quiser, já escondido na bandeja).

## Tela
- **Layout**: Grade, Destaque (uma tela grande + as outras ao lado) ou Janelas (cada jogo na sua janela do Windows).
- **Proporção**: Livre, 16:9, 16:10, 4:3 ou 21:9 (o jogo não estica).
- **Zoom (− / +)**: por padrão é o zoom leve do navegador (muda o tamanho da interface do site). Na aba Tela, **"Zoom vale para o jogo inteiro"** faz o zoom valer também para o desenho do jogo (mapa, personagens), como uma foto; fica mais pesado para a placa de vídeo com zoom abaixo de 100% e várias contas. Ao desligar essa opção, as contas com zoom recarregam uma vez.
- **⤢ Ajuste automático**: zoom para o jogo caber no painel (use "Largura p/ ajuste" = largura em que o jogo foi feito).
- **Sem bordas**: tira as barras e os espaços entre os painéis.
- **Bandeja**: esconde o app perto do relógio do Windows; os jogos continuam rodando.

## Reconexão automática (caixa "Reconectar")
Recarrega sozinho se a página cair, travar por 30 s ou ficar sem internet
(tentativas em 5 s, 10 s, 20 s, 40 s e depois a cada 60 s).
Opcional: em ✎, "Recarregar se aparecer o texto…" (ex.: `Desconectado`). O app procura esse texto a cada 20 s.
Também recarrega sozinho quando o jogo mostra uma tela de "Sem conexão com a internet".
Se o jogo mostrar "Conexão perdida. Reconectando…" por mais de ~1 min, a conta também é recarregada.
Com proxy, antes de recarregar ele refaz a ligação com o proxy (igual a tirar e colocar o proxy de novo).

## Assistente (aba Tela)
A cada 15 s confere cada jogo aberto e mostra um aviso no status da conta (e uma notificação do Windows):
- **Tela vazia**: a tela ficou toda preta ou sem nada desenhado por 30 s. O app recupera sozinho;
  com proxy, a conta é **recriada** (igual a tirar e colocar a senha do proxy de novo).
- **Não carregou**: ficou carregando por mais de 45 s. Também recupera sozinho.
- **Parou de se mover**: a imagem (ou, escondida, o desenho do jogo) parou por 2 min depois de já ter se mexido.
- **Não responde**: a página travou.
Opcional: "Recarregar parado" após 2, 5 ou 10 min. As recuperações automáticas esperam 1, 2, 4… até 10 min entre tentativas.

## Proxy (IP diferente por conta)
Em ✎ → Proxy: HTTP/HTTPS (com usuário e senha) ou SOCKS5 (sem senha).
O botão **Testar IP** mostra o IP que aquela conta está usando. A senha aparece no campo e fica guardada no PC. Ao abrir, cada conta com proxy faz uma conexão de teste antes de carregar o jogo.
Se falhar, o "Testar IP" explica o motivo (senha recusada, proxy fora do ar…). Dá para colar a linha inteira do Webshare (`ip:porta:usuário:senha`) no campo Servidor.

## Taxa de quadros (aba Tela)
- **Automático** (padrão): os jogos acompanham a taxa do seu monitor (60, 144, 240 Hz…).
- **60 / 144 / 240 / 280 / 320 Hz**: abaixo do monitor, limita os jogos e economiza CPU/placa de vídeo.
  Acima do monitor (ou **Sem limite**), o app roda sem sincronia de tela e pede para reiniciar.
- **Personalizado…**: digite qualquer valor (10 a 1000).
- **Fixar FPS no valor escolhido**: roda sem sincronia de tela e entrega exatamente o valor, qualquer que seja o monitor (reinicia uma vez).
- **FPS por conta** (✎ da conta): cada conta pode ter o próprio valor (ex.: contas de fundo em 30) ou seguir o geral. Acima do monitor, a conta roda na taxa do monitor (o máximo que a tela mostra), sem afetar as outras; para passar disso marque **Fixar FPS**.
- O FPS real de cada conta aparece ao lado da memória, e a média no rodapé.
- **Juntar anúncios e iframes no processo do jogo** (Configurações → Desempenho, ligado): anúncios e pedaços de outros sites dentro do jogo (login, chat) rodam no processo do jogo em vez de abrir um processo cada. No teste com 4 contas e 2 iframes cada: de 12 para 8 processos e de 1,27 GB para 0,92 GB de memória, com o mesmo FPS. O isolamento entre os sites fica menor. Precisa reiniciar para mudar.
- **2 telas ou mais: máx. 60 FPS** (ligado; com 2 ou mais telas aparecendo, cada uma roda até 60 FPS, e a opção mostra se está valendo agora): muitas telas a 120/144 FPS sobrecarregam a parte do Chrome que monta a imagem (ela usa um núcleo só) e todas caem juntas, mesmo com o processador sobrando.
- **Jogos escondidos** (padrão **Modo leve**): outro jogo da barra, telas minimizadas e app na bandeja continuam rodando no modo leve (5 FPS, sem imagens) e voltam ao normal quando aparecem. Também dá para escolher 10, 30 ou 60 FPS.
- **Diagnóstico de desempenho** (aba Tela): mostra se a placa de vídeo está sendo usada, quanto o processo de vídeo e o jogo mais pesado usam de 1 núcleo, e o FPS das telas visíveis. Se algo passar de 80% de 1 núcleo, aquele é o gargalo.
- Se a placa de vídeo parar de ser usada (o processo de vídeo travou ou a placa está bloqueada), aparece um aviso com **Reiniciar**; dá para marcar **Forçar placa de vídeo**.
- Dica com muitas telas: desligue o ⤢ (ajuste automático); ele faz cada jogo desenhar em tamanho grande e depois encolher.
- **CPU**: cada quadro custa CPU. 90 FPS gasta ~50% mais que 60. Para gastar menos, use 60 e deixe as contas de fundo em 30.

## Segundo plano e destaque
- Minimizar uma conta, ir para a **Bandeja** ou minimizar o Windows não pausa os jogos.
- **Botão direito numa tela**: ela ocupa a tela toda. Botão direito de novo ou **Esc**: volta.
  (Dá para desligar na aba Tela. Jogos que usam o botão direito não são afetados.)

## Atualizações
O rodapé mostra a versão e se está atualizada. O app procura versão nova ao abrir e a cada 3 horas,
baixa sozinho e mostra **"Reiniciar e atualizar"**. As versões ficam nas Releases do GitHub
(`jpmarsal1998/multitela`). Para lançar uma versão: aumente `version` no `package.json` e envie para o `main`;
o GitHub Actions (`.github/workflows/release.yml`) monta o instalador no Windows e publica.

## Rodar a partir do código
    npm install
    npm start

## Gerar o instalador do Windows
    npm run dist:win      (no Windows; no Linux precisa de wine)
    npm run dist:zip      (versão .zip, funciona em qualquer sistema)
