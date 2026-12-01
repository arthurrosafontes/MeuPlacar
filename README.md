# MeuPlacar

Aplicativo PWA para acompanhar placares ao vivo, agenda, escalações, tabelas e estatísticas de esportes (Futebol, NBA, NFL) e e-sports (CS2 e Valorant).

- **App no ar (GitHub Pages):** https://arthurrosafontes.github.io/MeuPlacar/
- **Guia completo de configuração e uso:** [LEIA-ME.md](./LEIA-ME.md)

## Estrutura do projeto

```text
.
├── .github/workflows/
│   └── atualizar.yml        # Coleta de dados (~5 min) e deploy no GitHub Pages
├── public/                  # Raiz publicada no GitHub Pages (PWA)
│   ├── apple-touch-icon.png # Ícone do PWA na raiz para iPhone/iOS Safari
│   ├── icons/               # Ícones do manifest (192px, 512px, maskable)
│   ├── index.html           # Shell do app
│   ├── styles.css           # Tema escuro mobile-first
│   ├── app.js               # Interface e lógica do PWA
│   ├── api.js               # Leitura dos dados estáticos e ao vivo (ESPN)
│   ├── config.js            # Competições e tiers configurados
│   ├── manifest.webmanifest # Metadados PWA
│   └── sw.js                # Service Worker (cache offline)
├── scripts/
│   └── fetch-data.mjs       # Coletor de dados (ESPN, football-data.org, PandaScore, VLR)
├── .gitignore
├── LEIA-ME.md
└── README.md
```
