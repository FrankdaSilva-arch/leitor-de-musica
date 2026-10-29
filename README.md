# Leitor de Música

App web (PWA) para tocar os MP3 guardados no iPhone, com tema escuro e detalhes em roxo. É feito só com HTML, CSS e JavaScript: não precisa de build nem de dependências.

## O que ele faz

- **Biblioteca:** importa MP3, M4A, WAV etc. pelo app Arquivos ou pelo iCloud Drive. Lê título, artista, álbum e capa das tags ID3 e agrupa por Músicas, Artistas ou Álbuns.
- **Player:** play/pause, anterior/próxima, aleatório, repetir (todas ou uma), favoritar, barra de posição e fila "A seguir". Arraste para baixo para fechar.
- **Mini player** fixo acima das abas enquanto uma música toca.
- **Playlists:** Favoritos, criar, renomear e apagar playlists, adicionar várias músicas de uma vez, remover (com Desfazer) e reordenar arrastando no modo Editar.
- **Busca** em tempo real por título, artista ou álbum, ignorando acentos, com buscas recentes.
- Controles na **tela bloqueada** e na Central de Controle (Media Session), e retoma a última música onde parou.
- Funciona **offline** depois de instalado. As músicas ficam guardadas no próprio aparelho (IndexedDB): nada é enviado para servidor nenhum.

## Rodar no computador

```bash
node tools/serve.mjs
```

Abra http://localhost:5173. O terminal também mostra o endereço da rede local (`http://192.168.x.x:5173`), que dá para abrir no Safari do iPhone se ele estiver no mesmo Wi-Fi. Por esse endereço o app funciona, mas sem modo offline, porque o iPhone exige HTTPS para isso.

## Instalar no iPhone

1. Publique a pasta em um endereço **HTTPS** (GitHub Pages, Netlify, Cloudflare Pages, Vercel: qualquer hospedagem de site estático serve).
2. Abra o endereço no **Safari**, toque em **Compartilhar → Adicionar à Tela de Início**.
3. Abra o app pelo ícone e toque em **+** para escolher as músicas no app Arquivos.

Bom saber:
- O app instalado na Tela de Início guarda os dados separados do Safari: importe as músicas pelo app instalado.
- Sites que não estão na Tela de Início podem ter os dados apagados pelo iOS depois de alguns dias sem uso. Instalado, isso não acontece.
- No iPhone o volume é controlado só pelos botões do aparelho, por isso o controle de volume some lá.

## Arquivos

| Arquivo | Para quê |
| --- | --- |
| `index.html` | Estrutura das telas e ícones (SVG) |
| `css/app.css` | Visual: cores, vidro fosco, animações |
| `js/app.js` | Telas, player, fila, playlists, busca e importação |
| `js/id3.js` | Leitura das tags ID3 v1/v2.2/v2.3/v2.4 e da capa |
| `js/db.js` | Armazenamento local (IndexedDB) |
| `sw.js` | Modo offline. Mude `VERSION` a cada nova publicação |
| `manifest.webmanifest` | Nome, cores e ícones do app instalado |
| `tools/make-icons.mjs` | Gera os PNG em `icons/` (`node tools/make-icons.mjs`) |
| `tools/serve.mjs` | Servidor local de desenvolvimento |
