# Guida: pubblicare il servizio dei film su Cloudflare

Il Cineclub non parla direttamente con TMDB: passa da un piccolo servizio su **Cloudflare Workers** (piano gratuito),
che custodisce il token TMDB e risponde solo a chi ha fatto l'accesso al Cineclub. Questa guida si segue tutta dal
sito di Cloudflare, senza installare nulla. Ci vogliono circa 15 minuti.

> **Prima di tutto: rigenera il token TMDB.** Il token è già stato incollato in una chat, quindi va considerato
> bruciato. Su themoviedb.org: avatar in alto a destra, **Impostazioni**, **API**, rigenera il **Read Access Token**
> (API Read Access Token) e copialo **intero**: è una stringa lunga, che comincia con `eyJ`. Se il Worker poi
> risponde `upstream`, il motivo più probabile è un token copiato a metà.

---

## 1. Crea l'account e apri i Workers

1. Vai su https://dash.cloudflare.com/sign-up e crea l'account (email e password), poi conferma l'email.
2. Nel menu a sinistra apri **Compute (Workers)** (in alcune versioni si chiama **Workers & Pages**).
3. Se Cloudflare ti chiede di scegliere un sottodominio `*.workers.dev`, scegline uno (per esempio `cineclub-fabio`).
   Diventa parte dell'indirizzo del servizio.

**Se in qualunque momento Cloudflare ti chiede una carta di pagamento, fermati e dimmelo.** Il piano gratuito non
dovrebbe chiederla, ma non lo do per scontato.

## 2. Crea il Worker e incolla il codice

1. **Create** (oppure **Create application**), poi **Create Worker** (o "Start with Hello World!").
2. Nome: `cineclub`. Premi **Deploy**: per ora pubblica un esempio, lo sostituiamo subito.
3. Premi **Edit code**. Si apre l'editor nel browser.
4. Cancella tutto il contenuto del file `worker.js` (o `index.js`) e incolla **tutto** il file
   [`worker/index.js`](index.js) del repo (su GitHub apri il file e usa il pulsante "Copy raw file").
5. Premi **Deploy** in alto a destra.

L'anteprima a destra nell'editor può mostrare errori finché non hai inserito le impostazioni del punto 3: è normale.

## 3. Inserisci segreto e variabili

Torna alla pagina del Worker `cineclub`, scheda **Settings**, sezione **Variables and Secrets**, **Add**. Usa
esattamente questi nomi (maiuscole comprese):

| Tipo | Nome | Valore |
|---|---|---|
| **Secret** | `TMDB_READ_TOKEN` | il Read Access Token di TMDB (quello rigenerato) |
| Text | `FIREBASE_PROJECT_ID` | `cineclub-basito` |
| Text | `ALLOWED_ORIGINS` | `https://fabiosposato.github.io,http://localhost:8000` |

Il token TMDB si inserisce **solo qui**, come *Secret* (dopo il salvataggio Cloudflare non lo mostra più a nessuno).
Mai in chat, mai nel repo, mai in un messaggio. Premi **Deploy** (o **Save and deploy**).

`ALLOWED_ORIGINS` dice da quali siti il servizio accetta richieste. `http://localhost:8000` serve solo per le prove
sul computer: se non lo usi puoi toglierlo.

Per i consigli con descrizione servono altre impostazioni: sono nel punto 3b.

## 3b. Consigli con descrizione: IA e contatori

Servono per il blocco "Cerca con una descrizione". Senza, il resto dell'app funziona e quel blocco risponde
"Il servizio dei consigli non risponde".

1. **Crea l'archivio dei contatori (KV).** Nel menu a sinistra **Storage & Databases** → **Workers KV** (o **KV**)
   → **Create** (o "Create a namespace"). Nome: `cineclub-quota`. Lì il Worker conta quanti consigli ha usato ognuno
   oggi; i contatori si cancellano da soli dopo 2 giorni.
2. **Collega l'archivio al Worker.** Pagina del Worker `cineclubbasito` → **Settings** → **Bindings** → **Add
   binding** → **KV namespace**. Nome della variabile: `QUOTA` (maiuscolo). Namespace: `cineclub-quota`. Salva.
3. **Collega l'IA.** Sempre in **Bindings** → **Add binding** → **Workers AI**. Nome della variabile: `AI`. Salva.
4. **Scegli il modello** seguendo [`worker/prove-ia.md`](prove-ia.md) (10 minuti nel playground di Cloudflare).
5. **Aggiungi due variabili** in **Settings** → **Variables and Secrets** → **Add**, tipo *Text*:

   | Nome | Valore |
   |---|---|
   | `AI_MODEL` | il nome esatto del modello scelto, per esempio `@cf/meta/llama-3.1-8b-instruct` |
   | `DAILY_AI_LIMIT` | `3` |

6. **Deploy.**

Limiti gratuiti: l'IA ha 10.000 "neuroni" al giorno per tutto l'account. Quando finiscono, i consigli con
descrizione rispondono "esauriti per oggi" fino all'una di notte (mezzanotte UTC); non si paga nulla. KV ne concede
1.000 scritture al giorno: ogni consiglio ne usa una (due se qualcosa va storto e il consiglio viene restituito).

## 3c. Notifiche push

Servono perché i membri ricevano sul telefono un avviso quando qualcuno propone un film, fissa la data o segna
un film come visto. Senza, il resto funziona e nel profilo le notifiche risultano "non ancora attive".

1. **Chiave pubblica per le notifiche (VAPID).** Firebase Console → ⚙️ **Impostazioni progetto** → scheda
   **Cloud Messaging** → sezione **Configurazione web** / **Certificati web push** → **Genera coppia di chiavi**.
   Copia la chiave che compare (una stringa lunga che inizia di solito con `B`) e scrivila tra le virgolette di
   `VAPID_KEY` in `js/firebase-config.js`. Non è un segreto: si può anche mandare in chat.
   Nella stessa scheda controlla che **API Firebase Cloud Messaging (V1)** risulti **abilitata**.
2. **Account di servizio (questo invece è un segreto).** Firebase Console → ⚙️ **Impostazioni progetto** → scheda
   **Account di servizio** → **Genera nuova chiave privata** → conferma. Si scarica un file `.json`.
   - Apri il file con un editor di testo e copia **tutto** il contenuto.
   - Su Cloudflare, pagina del Worker → **Settings** → **Variables and Secrets** → **Add** → tipo **Secret**,
     nome `FIREBASE_SERVICE_ACCOUNT`, valore: il contenuto del file. Salva e Deploy.
   - Poi **cancella il file scaricato** (o tienilo in un posto sicuro). Mai nel repo, mai in chat: chi ha quel file
     può leggere e modificare tutto il database.
3. Il collegamento `QUOTA` (punto 3b) serve anche qui: il Worker ci ricorda l'ultima versione notificata di ogni
   settimana, così chi risalva senza cambiare nulla non manda notifiche doppie.

Se le notifiche non arrivano, nei registri del Worker (Observability) cerca "account di servizio" o "Firestore".

Lo stesso account di servizio serve al super admin per **eliminare un account** (🗑 nel pannello 🛡️) e per i
**promemoria** (🔔 Avvisa). Il Worker riconosce il super admin dall'email verificata `mattifabi@gmail.com`; se un
giorno cambia, aggiungi la variabile `SUPER_ADMIN_EMAIL` (e cambia anche `firestore.rules` e `js/firebase-config.js`).

## 4. Copia l'indirizzo nel Cineclub

1. In alto nella pagina del Worker trovi l'indirizzo pubblico, del tipo `https://cineclub.cineclub-fabio.workers.dev`.
2. Nel repo apri `js/firebase-config.js` e scrivilo tra le virgolette di `WORKER_URL`:
   ```js
   export const WORKER_URL = "https://cineclub.cineclub-fabio.workers.dev";
   ```
3. Fai il commit (anche dal sito di GitHub, con la matita "Edit this file"). L'indirizzo non è un segreto.

Finché `WORKER_URL` è vuoto l'app funziona come prima: il titolo si scrive a mano, senza ricerca.

## 5. Prova che risponda

Apri nel browser l'indirizzo del Worker seguito da niente, per esempio
`https://cineclub.cineclub-fabio.workers.dev/`. Deve comparire:

```json
{"ok":true,"service":"cineclub"}
```

Se apri `.../search?q=dune` vedrai invece `{"error":"unauthorized"}`: è giusto, perché la ricerca risponde solo
all'app, con l'accesso fatto. La prova vera è nell'app: apri una settimana, scrivi un titolo e guarda se compaiono
le copertine.

Cosa vogliono dire gli errori:

| Errore | Significa | Cosa fare |
|---|---|---|
| `unauthorized` (401) | manca l'accesso o è scaduto | nell'app: esci e rientra. Se succede sempre, controlla `FIREBASE_PROJECT_ID` |
| `forbidden_origin` (403) | la richiesta arriva da un sito non in elenco | controlla `ALLOWED_ORIGINS` (niente spazi strani, niente `/` finale necessaria) |
| `bad_request` (400) | richiesta non valida (per esempio una sola lettera) | niente, l'app lo gestisce |
| `not_found` (404) | film inesistente su TMDB | niente |
| `upstream` (502) | TMDB non risponde o rifiuta il token | ricontrolla `TMDB_READ_TOKEN` (intero, rigenerato). Se è giusto, TMDB è giù: riprova più tardi |
| `rate_limited` (429) | l'utente ha già usato i 3 consigli con descrizione di oggi | niente: si azzera a mezzanotte UTC (l'una di notte in Italia) |
| `ai_quota` (503) | finiti i neuroni gratuiti dell'IA per oggi | niente: si azzera a mezzanotte UTC |

## 6. Registri e aggiornamenti

- **Registri:** pagina del Worker, scheda **Observability** (o **Logs**, "Begin log stream"). Lì vedi le richieste
  e i messaggi di errore del Worker, per esempio "Manca il segreto TMDB_READ_TOKEN". Il Worker non scrive mai il
  token nei registri.
- **Aggiornare il Worker** quando `worker/index.js` cambia nel repo: **Edit code**, cancella tutto, incolla il file
  nuovo, **Deploy**. Segreto e variabili restano.

## 7. Limiti gratuiti

- Il piano gratuito dei Workers concede 100.000 richieste al giorno: per un cineclub di amici sono moltissime.
  Oltre il limite il servizio risponde con un errore fino al giorno dopo; non si paga nulla e non parte nessun
  addebito.
- Ogni richiesta ha 10 ms di tempo di calcolo (l'attesa di TMDB non conta). La verifica dell'accesso costa
  meno di 1 ms nelle prove fatte sul computer; su Cloudflare non l'abbiamo potuto misurare.
- I consumi si vedono nella pagina del Worker, scheda **Metrics**, e in **Account Home**, **Workers & Pages**,
  **Plans**/**Usage**.
- La cache del Worker (ricerche 10 minuti, dettagli 24 ore) non funziona nell'anteprima dell'editor: lì ogni
  richiesta va su TMDB. Non è un problema.
