# Notificações no Celular (Web Push + Cloudflare Workers Grátis)

Guia passo a passo para ativar notificações nativas do **MeuPlacar** no **iPhone (iOS 16.4+)** e **Android**, 100% de graça, usando o plano gratuito da Cloudflare (100.000 requisições/dia + verificação ao vivo a cada 1 minuto).

---

## Passo 1: Gerar suas chaves VAPID (1 vez só)

As chaves VAPID assinam suas notificações para a Apple (iPhone) e Google (Android) entregarem no seu celular.

Rode este comando em qualquer terminal com Node.js (ou no [Cloudflare Playground / StackBlitz](https://node.new)):

```bash
node -e '
const crypto = require("crypto");
const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pubJwk = publicKey.export({ format: "jwk" });
const privJwk = privateKey.export({ format: "jwk" });
const x = Buffer.from(pubJwk.x, "base64url");
const y = Buffer.from(pubJwk.y, "base64url");
const pubRaw = Buffer.concat([Buffer.from([0x04]), x, y]).toString("base64url");
console.log("VAPID_PUBLIC_KEY=" + pubRaw);
console.log("VAPID_PRIVATE_KEY=" + JSON.stringify(privJwk));
'
```

Guarde os dois valores gerados (`VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY`).

---

## Passo 2: Criar conta grátis na Cloudflare e o KV

1. Crie uma conta gratuita em https://dash.cloudflare.com/sign-up (não precisa de cartão de crédito).
2. No menu lateral, vá em **Storage & Databases → KV → Create a namespace**.
3. Dê o nome **`MP_KV`** e clique em **Add**.

---

## Passo 3: Criar o Worker na Cloudflare (sem precisar instalar nada)

1. No menu lateral da Cloudflare, vá em **Compute (Workers) → Workers & Pages → Create → Create Worker**.
2. Dê o nome **`meuplacar-push`** e clique em **Deploy**.
3. Clique em **Edit code**, apague o código de exemplo e cole todo o conteúdo do arquivo [`worker/push-worker.js`](./worker/push-worker.js).
4. Clique em **Deploy** (canto superior direito).
5. Copie a URL do seu Worker (algo como `https://meuplacar-push.SEU-SUBDOMINIO.workers.dev`).

---

## Passo 4: Configurar os Secrets, o KV e o Cron (1 min)

Ainda na página do Worker `meuplacar-push`, vá na aba **Settings**:

1. **Bindings → Add → KV Namespace:**
   - Variable name: `MP_KV`
   - KV namespace: selecione `MP_KV` → **Save**.
2. **Variables and Secrets → Add** (adicione 3 segredos marcando **Encrypt**):
   - `VAPID_PUBLIC_KEY` = valor gerado no Passo 1
   - `VAPID_PRIVATE_KEY` = JSON gerado no Passo 1
   - `VAPID_SUBJECT` = `mailto:arthur.rosa.fontes@gmail.com`
3. **Trigger Events → Cron Triggers → Add Cron Trigger:**
   - Digite `* * * * *` (roda a cada 1 minuto para checar gols e estatísticas ao vivo) → **Add Trigger**.

---

## Passo 5: Conectar o MeuPlacar ao seu Worker

1. Abra [`public/config.js`](./public/config.js) e preencha `PUSH_CONFIG`:
   ```js
   export const PUSH_CONFIG = {
     workerUrl: 'https://meuplacar-push.SEU-SUBDOMINIO.workers.dev',
     vapidPublicKey: 'COLE_AQUI_SUA_VAPID_PUBLIC_KEY',
   };
   ```
2. Faça `git commit` e `git push` (ou me peça aqui no chat passando os dois valores que eu coloco e subo para você!).

---

## Passo 6: Ativar no iPhone (ou Android)

1. **No iPhone:** abra `https://arthurrosafontes.github.io/MeuPlacar/` no **Safari** → botão **Compartilhar** → **Adicionar à Tela de Início** (o iOS só libera Web Push quando o app é aberto pelo ícone instalado na Tela de Início).
2. Abra o **MeuPlacar** pelo ícone na Tela de Início.
3. Adicione seus **Times favoritos** na aba **Ajustes**.
4. Na seção **Notificações no celular**, toque em **Ativar** e aceite a permissão do iPhone.
5. Escolha quais eventos/estatísticas quer receber e toque em **🔔 Enviar notificação de teste** — a notificação deve aparecer na hora com o escudo do MeuPlacar!
