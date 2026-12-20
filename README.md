# Atmosphere

Sua atividade digital como uma composição visual viva: o que você ouve (Last.fm, Spotify), o que assiste (Letterboxd), o que lê (Goodreads), a hora e o clima, tudo numa única tela que se tinge com a cor da capa que está tocando.

Sem dependências: só Node 20+. Nenhum dado de exemplo: sem conta configurada, cada serviço mostra discretamente o que falta.

## Rodar

```sh
cp .env.example .env
# edite o .env (veja abaixo)
node server.js
```

Abra http://localhost:3000. Testes: `npm test`.

## Configuração (`.env`)

| Serviço | O que preencher | Observação |
|---|---|---|
| Last.fm | `LASTFM_API_KEY`, `LASTFM_USERNAME` | Chave grátis em https://www.last.fm/api/account/create |
| Spotify | `SPOTIFY_CLIENT_ID`, `ADMIN_TOKEN`, `PUBLIC_URL` | API oficial, OAuth com PKCE (sem client secret). Veja abaixo. |
| Letterboxd | `LETTERBOXD_USERNAME` | Usa o feed RSS público do perfil. A API oficial do Letterboxd é restrita a apps aprovados por eles; se você tiver acesso, dá para trocar o provedor. |
| Goodreads | `GOODREADS_USER_ID` | A API do Goodreads foi encerrada em 2020. Usa o RSS das prateleiras do perfil público: **recurso não oficial**, pode mudar sem aviso. |
| Clima | `LOCATION_NAME` ou `LOCATION_LAT` + `LOCATION_LON` | Open-Meteo, sem chave. Sem nada aqui, o navegador pede sua localização. |

Tudo o que é segredo fica só no servidor. O navegador nunca recebe chaves, tokens ou o `.env`; ele só fala com `/api/*` e `/img`.

### Conectar o Spotify

1. Em https://developer.spotify.com/dashboard crie um app e adicione o Redirect URI `http://127.0.0.1:3000/auth/spotify/callback` (o Spotify não aceita `localhost`; em produção use `https://seu-dominio/auth/spotify/callback`).
2. No `.env`: `SPOTIFY_CLIENT_ID=...`, `PUBLIC_URL=http://127.0.0.1:3000` e um `ADMIN_TOKEN` longo.
3. Suba o servidor e abra `http://127.0.0.1:3000/auth/spotify/start?key=SEU_ADMIN_TOKEN`. Depois de autorizar, os tokens ficam em `data/tokens.json` (permissão 0600, fora do git) e são renovados sozinhos.

Aparecem: o que toca agora, histórico recente, artistas mais ouvidos (com foto, que surge ao passar o mouse sobre o nome) e álbuns das faixas mais ouvidas. Se você usa Last.fm **e** Spotify, as audições repetidas são unificadas.

Observação: apps novos do Spotify ficam em "modo de desenvolvimento", em que só usuários adicionados ao app (em *User Management*) conseguem autorizar. Adicione o seu e-mail ali.

### Hospedar na Vercel (ou outro serviço serverless)

Nesses serviços não dá para gravar arquivos, então os tokens do login (Spotify) vão para o **Upstash Redis**:

1. Na Vercel: Storage → Marketplace → Upstash Redis → crie um banco gratuito e conecte ao projeto. Isso cadastra `KV_REST_API_URL` e `KV_REST_API_TOKEN` sozinho (também aceitamos `UPSTASH_REDIS_REST_URL`/`_TOKEN`).
2. Cadastre também `ADMIN_TOKEN`, `PUBLIC_URL=https://seu-dominio` e as chaves dos serviços em Settings → Environment Variables, e faça um novo deploy.
3. O Redirect URI no Spotify deve ser `https://seu-dominio/auth/spotify/callback`.
4. Abra `https://seu-dominio/auth/spotify/start?key=SEU_ADMIN_TOKEN` e autorize.

Sem essas variáveis do Redis, o servidor usa o arquivo `data/tokens.json` (ótimo localmente). O estado do login (anti-CSRF e PKCE) vai num cookie assinado com o `ADMIN_TOKEN`, então funciona mesmo quando o retorno cai em outra instância.

### Conectar o Last.fm por login (opcional)

Necessário só se seu perfil for privado. Defina `LASTFM_SHARED_SECRET`, `PUBLIC_URL` e um `ADMIN_TOKEN` longo, e abra:

```
http://localhost:3000/auth/lastfm/start?key=SEU_ADMIN_TOKEN
```

Sem `ADMIN_TOKEN`, as rotas `/auth/*` ficam fechadas. Para desconectar qualquer serviço: `curl -X POST -H "x-admin-token: ..." http://localhost:3000/auth/<servico>/disconnect`.

## Segurança

- Proxy de imagens (`/img`) só aceita HTTPS dos hosts de capas/pôsteres (Last.fm, Letterboxd, TMDB, Spotify, Goodreads/Amazon).
- Login OAuth com `state` num cookie assinado (HttpOnly, SameSite=Lax, 10 min, apagado ao voltar) e PKCE no Spotify.
- Cabeçalhos CSP estritos, limite de requisições por IP, cache com "último valor bom" se um serviço cair.
- O `ADMIN_TOKEN` na URL de `/auth/<servico>/start` pode ficar no histórico do navegador; use-o apenas em máquina sua, ou envie-o no cabeçalho `x-admin-token`.
- Se publicar na internet, ponha atrás de HTTPS e defina `TRUST_PROXY=1` se houver proxy reverso.

## Adicionar um serviço

1. Crie `providers/<servico>.js` exportando o contrato descrito no topo de `providers/index.js`: `id`, `name`, `kind` (`audio`, `screen` ou `reading`), `ttl`, `setup`, `isConfigured()` e `fetch()` devolvendo `{ now, recent, top, highlights }` com itens `{ title, subtitle, meta, image, url, at, rating }`.
2. Se tiver login OAuth, exporte também `auth: { configured, start, complete, disconnect }`. O servidor cria sozinho `/auth/<id>/start`, `/callback` e `/disconnect`, com state e PKCE; guarde os tokens com `lib/tokens.js`. Modelo: `providers/spotify.js`.
3. Acrescente-o à lista em `providers/index.js` e, se as imagens vierem de outro host, ao `lib/images.js`.
4. Pronto. A interface monta a cena pelo `kind` e o rodapé lista o serviço sozinho.

## Estrutura

```
server.js            rotas, proxy de imagens, login genérico, estáticos
lib/                 env, cache, http, xml, cofre de tokens, allowlist de imagens
providers/           lastfm, spotify, letterboxd, goodreads, weather + registro
public/              index.html, style.css, app.js, sky.js
tests/               parsers, OAuth/PKCE, servidor real, proxy, cache
```

## Verificação

Os testes cobrem parsers, assinatura do Last.fm, PKCE/troca/renovação de token do Spotify, as rotas de login e o proxy de imagens com respostas de serviço simuladas **apenas nos testes**. As chamadas reais às plataformas dependem das suas chaves e contas e precisam ser conferidas rodando o site com o seu `.env`.
