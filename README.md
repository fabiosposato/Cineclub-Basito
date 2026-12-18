# 🎬 Cineclub Basito

Web app installabile (PWA) per organizzare le serate cinema tra amici: calendario a turni settimanali, proposte dei
film, voti da 1 a 10 e classifica. Ogni gruppo di amici ha la sua **stanza** (per esempio "Amici", "Lavoro",
"Università"), con calendario e voti separati. I dati stanno su Firebase (Firestore + Authentication), il sito è
statico e gira su GitHub Pages: https://fabiosposato.github.io/Cineclub-Basito/

---

## Funzioni

- **Stanze.** Una persona può stare in più stanze con lo stesso account e passa dall'una all'altra toccando il nome
  della stanza in alto. Ogni stanza ha i suoi membri, turni, film, voti e inviti.
- **Calendario a settimane.** Ogni settimana ha una persona di turno che propone il film. I turni seguono l'ordine
  dei membri della stanza. La settimana corrente è evidenziata, quelle passate finiscono nell'Archivio.
- **Proposta del film.** Chiunque nella stanza cerca il film su TMDB mentre scrive (copertina, anno, titolo
  originale) e lo sceglie, oppure lo scrive a mano come titolo libero. Poi può scegliere **giorno e ora** della serata (con
  il selettore di data e ora del telefono), aggiungere note e cambiare lo stato: *Da proporre*, *In programma*,
  *Visto ✓*.
- **Copertine e scheda film.** Le settimane con un film scelto da TMDB mostrano copertina, anno e generi; un tocco
  apre la scheda con regista, attori, durata e trama (in sola lettura, uguale per tutti). Le miniature compaiono
  anche nei voti e in classifica. I film scritti a mano restano senza copertina.
- **Trailer.** Nella scheda film, sotto la trama, l'anteprima del trailer da YouTube (prima in italiano, se no in
  inglese): si guarda lì dentro toccando ▶, oppure con "Apri su YouTube". YouTube si carica solo al tocco, nella
  versione senza cookie, e il video si ferma chiudendo la scheda. Se TMDB non ha un trailer il riquadro non c'è.
- **Aggiungi al calendario.** Quando la serata ha un giorno, il pulsante **Calendario** sulla settimana la aggiunge a Google Calendar oppure
  scarica un file `.ics` che si apre con il calendario di iPhone, Outlook e gli altri. Con l'ora l'evento dura
  due ore e mezza; senza ora è un evento di tutto il giorno.
- **Consigliami.** La quarta scheda propone 3 film per la stanza aperta, nel blocco **Per te**: si sblocca
  quando hai proposto almeno 2 film scelti dalla ricerca, segnati *Visto ✓*, di settimane già passate. I consigli
  vengono dalle raccomandazioni di TMDB per i tuoi ultimi 5 film e non mostrano mai un film già presente in una
  settimana della stanza (di chiunque e in qualsiasi stato). Un tocco apre la scheda film.
  Nel blocco **Cerca con una descrizione** si scrive che film si ha voglia di vedere: un'IA lo trasforma in generi,
  parole chiave e periodo, e TMDB trova 3 film. Al massimo 3 richieste al giorno per persona, in tutte le stanze.
  I film trovati si salvano sull'account (si ritrovano su ogni dispositivo) e restano finché non li togli con ✕;
  quelli già in calendario nella stanza aperta hanno l'etichetta "Già in calendario". Le ricerche nuove non
  ripropongono film già salvati.
- **Date da confermare.** Chi fissa o sposta la data della serata la propone: risulta già "ci sono" e gli altri
  rispondono **Ci sono / No / Forse** dalla card, dal riquadro che compare aprendo l'app o (su Android e computer)
  dai pulsanti della notifica. La data si conferma da sola quando i "ci sono" arrivano ad almeno metà dei membri
  (con 4 membri ne bastano 2); chi gestisce la stanza può confermarla comunque, dalla card o dal modale. Le date
  già presenti prima di questa funzione valgono come confermate.
- **Profilo e la mia lista.** L'ultima voce del menu in basso: in cima c'è **La mia lista**, privata, con i film che
  si vogliono vedere (copertine e titoli da TMDB). Si aggiungono cercandoli, dalla scheda di un film
  (**＋ Aggiungi alla mia lista**) o con **⤓ Importa**: si incolla un elenco (per esempio una nota del telefono, anche
  una checklist) e l'app cerca ogni titolo su TMDB; i film non trovati entrano lo stesso, senza copertina. Quelli
  spuntati nella checklist vanno nei **Visti**. Un film passa nei Visti da solo quando il club segna Visto la serata
  con quel film, oppure con **✓ L'ho visto**. Nel **Proponi film** i "da vedere" compaiono sotto la ricerca
  (**Dalla tua lista**). Sotto la lista ci sono username, email, notifiche, password ed Esci.
- **Letterboxd.** In Importa, **📄 Carica file** accetta lo ZIP esportato da Letterboxd (watchlist -> Da vedere,
  watched -> Visti) o altri CSV: non toglie mai niente, al massimo aggiorna (da vedere -> visti, titolo libero -> film
  con copertina), sempre con la revisione prima di salvare. **⤒ Esporta** crea due file da importare su Letterboxd.
- **Notifiche.** Dal profilo ognuno attiva le notifiche sui suoi dispositivi e sceglie quando riceverle: film
  proposto o cambiato, data della serata fissata o spostata, film segnato Visto. Arrivano a tutti i membri della
  stanza tranne chi ha fatto la modifica, e solo per modifiche vere (risalvare uguale non manda nulla). Su iPhone
  funzionano solo con il Cineclub aggiunto alla schermata Home.
- **Voti.** Quando il film è segnato *Visto ✓* ognuno dà il suo voto da 1 a 10 (anche mezzi punti) con un commento
  facoltativo. Il voto si può cambiare o rimuovere. Un voto per persona per film.
- **Classifica.** Media voti per film, podio, miglior curatore (media dei film proposti) e qualche statistica
  divertente: il critico severo, il generoso, sempre presente.
- **App installabile.** Si aggiunge alla schermata Home su Android e iPhone, si apre a schermo intero e mostra gli
  ultimi dati anche senza rete.

---

## Account, username e ruoli

### Username
Ognuno ha un **username unico**, lo stesso in tutte le stanze: due persone non possono avere lo stesso nome (non
contano maiuscole e minuscole, "Fabio" e "fabio" sono lo stesso). Lo si sceglie alla registrazione e lo si cambia da
**Profilo** (l'ultima voce del menu in basso); mentre si scrive l'app dice subito se è libero. Il super admin può
cambiare lo username di chiunque.

Chi aveva già un account prima degli username unici riceve in automatico il nome che usava nel cineclub. Se quel nome
nel frattempo l'ha preso qualcun altro, al primo accesso l'app chiede di sceglierne uno nuovo.

### Ruoli
| | Membro | Subadmin | Super admin |
|---|:-:|:-:|:-:|
| Proporre il film, scegliere giorno e ora, scrivere le note, segnare "Visto" | ✓ | ✓ | ✓ |
| Votare e cambiare il proprio voto | ✓ | ✓ | ✓ |
| Cambiare il proprio username e la propria email | ✓ | ✓ | ✓ |
| Aggiungere o eliminare settimane (anche passate), cambiare il turno di una settimana | | ✓ | ✓ |
| Votare per conto di un membro (chi non usa l'app) | | ✓ | ✓ |
| Riordinare i membri, togliere qualcuno, rinominare la stanza | | ✓ | ✓ |
| Creare e revocare inviti | | ✓ | ✓ |
| Nominare e togliere i subadmin | | | ✓ |
| Creare ed eliminare stanze, vedere tutte le stanze | | | ✓ |
| Cambiare lo username di chiunque | | | ✓ |

- **Il super admin** è uno solo: l'account con email `mattifabi@gmail.com`, e solo quando quell'email è
  **verificata** (altrimenti chiunque potrebbe registrarsi con un'email non sua). Vede tutte le stanze, anche quelle
  in cui non partecipa, e ha il pannello 🛡 in alto. L'email è scritta in due posti che devono coincidere:
  `SUPER_ADMIN_EMAIL` in `js/firebase-config.js` e la funzione `isSuperAdmin` in `firestore.rules`.
- **I subadmin** si nominano stanza per stanza: un subadmin di "Lavoro" non ha poteri su "Amici". Li nomina solo il
  super admin, dalle impostazioni della stanza (👑 accanto al nome). Un subadmin non può togliere sé stesso né gli
  altri subadmin dalla stanza.
- **I membri** usano la stanza: film, date, voti.

I permessi non sono solo nell'interfaccia: li controllano le regole Firestore sul server.

### Creare una stanza (super admin)
1. Pannello 🛡, **Nuova stanza**: scrivi il nome. Con "Partecipo anch'io" entri nei turni e voti, altrimenti la
   gestisci soltanto.
2. Apri la stanza, ingranaggio, **Crea link d'invito**, mandalo al gruppo.
3. Quando sono entrati tutti, nomina i subadmin (👑) e sistema l'ordine dei turni.

Dal pannello si vedono anche tutte le stanze con membri e subadmin, tutti gli utenti, e si elimina una stanza (🗑):
spariscono calendario, voti e inviti di quella stanza, gli account restano.

### Invitare gli altri
1. Da super admin o subadmin apri le impostazioni della stanza (ingranaggio in alto) e premi **Crea link d'invito**.
2. Manda il link nel gruppo. Chi lo apre sceglie username, email e password ed entra subito in quella stanza.
3. Il link vale 7 giorni e si può usare più volte; dalla stessa schermata lo puoi **revocare**.

Chi ha già un account apre il link e sceglie **Accedi**: entra nella nuova stanza senza perdere le altre. I link creati
prima delle stanze (quelli con solo il codice, `#invito=CODICE`) portano nella stanza originale; quelli nuovi hanno la
forma `#invito=STANZA.CODICE`.

### Login ed email
- Si accede una volta per dispositivo: la sessione resta finché non si preme **Esci** (dal Profilo).
- Su iPhone l'app installata sulla Home ha uno spazio separato da Safari: lì si accede di nuovo, una volta.
- **Cambiare email:** Profilo, **Cambia email**, scrivi la nuova email e la password attuale. Firebase manda un link
  alla nuova casella: l'email cambia solo quando lo apri, poi si accede con quella nuova. Un'email cambiata così
  risulta già verificata.
- **Password dimenticata?** sulla schermata di accesso manda un'email per sceglierne una nuova. Funziona solo con
  caselle vere: per gli account con un'email inventata (per esempio `@cineclub.local`) la password si reimposta da
  Firebase Console (Authentication, Users), oppure prima si cambia l'email con una vera.

### Togliere, bloccare, eliminare
- **Togliere dalla stanza:** impostazioni della stanza, ✕ accanto al nome, **Salva stanza**. La persona perde subito
  l'accesso a quella stanza (le altre restano); i suoi voti passati restano nello storico. Con un invito ancora valido
  però potrebbe rientrare: per evitarlo bloccala o chiudi la stanza.
- **Bloccare:** chi è stato tolto compare in **Usciti dalla stanza**; **⛔ Blocca** e poi **Salva stanza**. Non può
  rientrare nemmeno con un link valido. Si sblocca dalla lista **Bloccati**.
- **Chiudere la stanza:** casella **Stanza chiusa ai nuovi ingressi** nella sezione Inviti (vale subito). Nessuno entra
  più, nemmeno con i link già mandati; chi è dentro resta. Togliendo la spunta i link ancora validi tornano a funzionare.
- **Eliminare l'account (solo super admin):** pannello 🛡️, 🗑 accanto all'utente. Prima va tolto da tutte le stanze.
  Toglie l'accesso, libera lo username e cancella i suoi consigli salvati e le impostazioni delle notifiche; voti e
  serate passate restano come "Ex membro". Lo fa il servizio Cloudflare con l'account di servizio. Se la persona si
  registra di nuovo con la stessa email è un account nuovo: per tenerla fuori, stanza chiusa.

### Chi ha le notifiche (solo super admin)
Nel pannello 🛡️, sotto ogni utente: quanti dispositivi hanno le notifiche attive e quali ha scelto, oppure
"🔕 spente". "Attive" vuol dire accese su quel dispositivo: se poi la persona le blocca dal telefono, il servizio
toglie quel dispositivo al primo invio che non va a buon fine.

### Promemoria (solo super admin)
Sulla card di una serata non ancora vista c'è **🔔 Avvisa**: rimanda la notifica con lo stato attuale (film, data,
"Ci sei?") ai membri, secondo le scelte di ciascuno. Se la data è da confermare va solo a chi non ha ancora risposto.
Al massimo una volta ogni 30 minuti per serata.

### Turni
L'ordine dei membri nelle impostazioni è l'ordine di rotazione. Quando lo cambi, l'app ricalcola il turno solo delle
settimane future ancora vuote (senza film né voti); le settimane passate o già proposte non si toccano.
"Svuota settimane future vuote" toglie solo quelle settimane, lo storico resta.

Per registrare serate già fatte, nelle impostazioni della stanza **Aggiungi una settimana passata** crea una settimana
prima della più vecchia (o quella scorsa, se il calendario parte da questa), con il turno di chi precede nella
rotazione. Si apre dall'Archivio per scegliere turno, film e stato.

---

## Struttura dei file

```
index.html            pagina unica: schermate, viste e modali
js/app.js             tutta la logica (accesso, stanze, username, calendario, voti, classifica, pannelli)
js/tmdb.js            ricerca dei film, copertine e scheda film (parla con il servizio Cloudflare)
js/consigliami.js     scheda Consigliami, blocco "Per te"
js/consigli-logica.js logica pura dei consigli: titoli normalizzati, film che sbloccano, esclusioni
js/notifiche.js       notifiche push: attivazione per dispositivo, scelte, richiesta di invio dopo un salvataggio
js/serate.js          date da confermare: risposte sulle card, riquadro "Ci sei?", conferma di chi gestisce, motivo del
                      voto, data alternativa, numero dei "già visto"
js/voti-logica.js     quando si apre e si chiude il voto di un film (solo logica, provata dai test)
js/serate-logica.js   logica pura delle date da confermare (stato, conteggio, soglia della metà)
js/firebase-config.js config Firebase, email del super admin, stanza originale, emulatori, WORKER_URL
css/input.css         sorgente Tailwind (tema e componenti)
css/app.css           CSS compilato, quello che carica la pagina (non modificarlo a mano)
firestore.rules       regole di sicurezza da pubblicare su Firebase
firebase.json         configurazione per firebase deploy e per gli emulatori
sw.js                 service worker (cache dell'app per avvio veloce e offline)
manifest.json         dati per l'installazione come app
icons/                icone SVG e PNG (192, 512, maskable, apple-touch)
CAMBIAMENTI.md        cosa è cambiato rispetto alle versioni precedenti
worker/index.js       servizio Cloudflare: fa da tramite verso TMDB e custodisce il token
worker/test/          test del servizio (node --test)
worker/GUIDA-CLOUDFLARE.md  come pubblicare il servizio, passo per passo
test/regole.test.mjs  test delle regole Firestore sui dati TMDB (con l'emulatore)
test/consigli.test.mjs test della logica dei consigli (node --test)
test/serate.test.mjs  test della logica delle date da confermare (node --test)
```

### Dati su Firestore
```
users/{uid}                           username (name) e username minuscolo (nameKey)
usernames/{username minuscolo}        uid del proprietario: garantisce che ogni username sia unico
users/{uid}/savedSuggestions/{tmdbId} consigli con descrizione salvati (titolo, anno, copertina, generi,
                                      motivo, descrizione d'origine): li vede e li toglie solo il proprietario
users/{uid}/notifications/settings    notifiche: film, date, seen (scelte) e tokens (dispositivi, massimo 10);
                                      solo il proprietario
rooms/{stanza}                        clubName, members [ordine dei turni], admins [subadmin]
rooms/{stanza}/profiles/{uid}         prova d'ingresso con l'invito (nei profili vecchi anche il nome di allora)
rooms/{stanza}/invites/{codice}       inviti (scadenza, revocato, nome della stanza)
rooms/{stanza}/weeks/{id}             settimane: data di inizio, turno, film, giorno e ora, note, stato
                                      e, se il film è scelto da TMDB, tmdbId, posterPath, releaseYear, genres;
                                      dateStatus ('proposta' | 'confermata') e confirmedBy (uid, o 'auto')
rooms/{stanza}/weeks/{id}/rsvp/{uid}  risposta "Ci sei?": answer (si | no | forse), date e time a cui si riferisce,
                                      reason facoltativo (visto | data)
rooms/{stanza}/weeks/{id}/altRsvp/{uid}  risposta a una data alternativa: answer (si | no), date e time della proposta
                                      (la proposta è su weeks/{id}: altDate, altTime, altBy)
users/{uid}                           name, nameKey e shareSeen (conta nei "già visto" del club, spento di base)
rooms/{stanza}/ratings/{week_uid}     un voto per persona per settimana
```

I quattro campi TMDB della settimana sono facoltativi (le settimane vecchie non li hanno):

| Campo | Contenuto |
|---|---|
| `tmdbId` | id del film su TMDB, `null` per un titolo libero |
| `posterPath` | percorso della copertina, per esempio `/abc123.jpg` (mai l'indirizzo intero); vuoto se manca |
| `releaseYear` | anno di uscita, `null` se non c'è |
| `genres` | fino a 5 generi in italiano |

L'indirizzo della copertina si costruisce nel browser: `https://image.tmdb.org/t/p/` + misura (`w92` miniature,
`w185` card, `w342` scheda) + `posterPath`. Su Firestore non si salvano copie delle risposte di TMDB.

La stanza originale, creata quando l'app aveva un cineclub solo, è `rooms/cineclub-basito` (`LEGACY_ROOM_ID` in
`js/firebase-config.js`).

La config Firebase in `js/firebase-config.js` è in chiaro di proposito: non è un segreto, la leggerebbe comunque
chiunque apra il sito. La sicurezza la fanno le regole Firestore, Authentication e la restrizione della API key al
dominio.

---

## Configurazione Firebase

1. **Regole:** dalla cartella del progetto `firebase deploy --only firestore:rules` (serve `npm i -g firebase-tools`
   e `firebase login`), oppure Firestore Database, Regole, incolla il contenuto di `firestore.rules` e pubblica.
   Ripeti ogni volta che il file cambia.
2. **Login:** Authentication, Sign-in method, attiva "Email/Password".
3. **API key:** console.cloud.google.com, progetto `cineclub-basito`, API e servizi, Credenziali, "Browser key",
   Restrizioni delle applicazioni: "Siti web" con `https://fabiosposato.github.io/*`,
   `https://cineclub-basito.firebaseapp.com/*` e `https://cineclub-basito.web.app/*` (più `http://localhost/*` per
   provarla in locale). I due domini di Firebase servono: i link delle email (verifica, cambio email, password
   dimenticata) aprono una pagina lì, e senza quei domini la chiave viene rifiutata e la pagina dice "link scaduto
   o già usato".
4. **Email in italiano** (facoltativo): Authentication, Templates, lingua italiano. Lì ci sono anche i testi delle
   email di verifica e di cambio email.

---

## Servizio Cloudflare e TMDB

La ricerca dei film passa da un **Worker Cloudflare** (`worker/index.js`, piano gratuito): il sito gli manda l'ID
token Firebase dell'utente, il Worker lo verifica e chiede i dati a TMDB con il suo token. Il token TMDB vive
**solo** come segreto su Cloudflare: mai nel repo, nei commit o nel codice del browser. Nel browser c'è solo
l'indirizzo pubblico del Worker, `WORKER_URL` in `js/firebase-config.js`; finché è vuoto la ricerca è spenta e il
titolo si scrive a mano.

Configurazione del Worker (nomi esatti, pannello Cloudflare):

| Tipo | Nome | Valore |
|---|---|---|
| Secret | `TMDB_READ_TOKEN` | Read Access Token di TMDB |
| Text | `FIREBASE_PROJECT_ID` | `cineclub-basito` |
| Text | `ALLOWED_ORIGINS` | `https://fabiosposato.github.io,http://localhost:8000` |
| Text | `AI_MODEL` | modello Workers AI scelto con [`worker/prove-ia.md`](worker/prove-ia.md) |
| Text | `DAILY_AI_LIMIT` | `3` |
| Binding Workers AI | `AI` | |
| Binding KV | `QUOTA` | namespace `cineclub-quota` (contatori giornalieri, ultime notifiche) |
| Secret | `FIREBASE_SERVICE_ACCOUNT` | JSON dell'account di servizio Firebase (solo per le notifiche) |

Endpoint: `GET /` (prova, senza accesso), `GET /search?q=` (massimo 8 film), `GET /movie/:id` (dettagli),
`GET /recommendations?ids=1,2,3` (massimo 5 id: i consigliati di TMDB per quei film; prima quelli consigliati
da più film, poi a turno da ciascun film, senza guardare i voti; massimo 20), `POST /suggest` (descrizione in
testo → IA → TMDB → 3 film; conta nel limite di 3 al giorno), `POST /notify` (dopo un salvataggio: avvisa gli
altri membri), `POST /rsvp` (dopo una risposta "Ci sei?": conferma la data quando i sì arrivano ad almeno metà dei
membri), `POST /alt` (data alternativa: controlla le risposte e sposta la serata se accettano tutti quelli che c'erano;
"decide" è la scelta di chi ha proposto il film o di un admin), `POST /seen-count` (quante persone hanno già visto un
film: solo il numero). Gli errori sono JSON `{ "error": codice }`. La guida passo per passo è in
[`worker/GUIDA-CLOUDFLARE.md`](worker/GUIDA-CLOUDFLARE.md). Quando `worker/index.js` cambia, va incollato di nuovo
nell'editor di Cloudflare.

Dati in italiano (`language=it-IT`), senza contenuti per adulti. L'attribuzione richiesta da TMDB è in fondo alle
impostazioni della stanza (ingranaggio). I dettagli dei film e i consigli restano sul telefono per 24 ore (i consigli
per stanza e per utente), le copertine nella cache del service worker (al massimo 150). I consigli non si salvano su
Firestore.

Consigli con descrizione: all'IA arriva solo il testo scritto dall'utente (mai nomi, email o identificativi).
L'IA restituisce generi, parole chiave e periodo; il Worker li controlla con uno schema rigido e cerca i film con
`/discover/movie` di TMDB, allentando i filtri (prima le parole chiave, poi gli anni) se restano meno di 3 film. Il
motivo di ogni consiglio ("Thriller, parola chiave noir, voto 7,4") si costruisce senza IA. I film trovati si salvano
sull'account in `users/{uid}/savedSuggestions` (unica eccezione al "niente risposte di TMDB su Firestore": pochi
campi, scelti dall'utente). Il limite giornaliero
si conta in KV con la chiave `ai:<uid>:<giorno UTC>`; se l'IA o TMDB falliscono, il consiglio viene restituito.

Notifiche: dopo un salvataggio il sito chiama `POST /notify` con stanza, settimana e cosa pensa sia cambiato. Il
Worker non si fida: con l'account di servizio legge stanza e settimana da Firestore, controlla che chi chiama sia
membro, confronta con l'ultima versione notificata (KV `notify-week:<stanza>:<settimana>`) e manda solo i
cambiamenti veri, con Firebase Cloud Messaging, a chi li ha scelti. Una correzione entro 10 minuti dall'ultima
notifica che ha suonato sostituisce quella notifica senza suonare (stesso `tag`, `silent`). I token scaduti si tolgono da soli. Al massimo
40 salvataggi con notifica al giorno per utente. Il testo della notifica si costruisce dai dati di Firestore,
mai da quello che manda il sito. La chiave pubblica per le notifiche è `VAPID_KEY` in `js/firebase-config.js`.

Date da confermare: una data proposta manda "📅 Marco propone giovedì 17 dicembre alle 21:00 · Ci sei?" con i
pulsanti **Ci sono** / **No** (Android e computer). I pulsanti rispondono senza aprire l'app: portano una chiave
firmata dal Worker (HMAC di persona, stanza, settimana, data e ora) che vale solo per quella proposta; se nel
frattempo la data cambia, la risposta viene rifiutata e la notifica dice di aprire l'app. Su iPhone il tocco apre
l'app con il riquadro "Ci sei?". Dopo ogni "sì" il Worker conta le risposte alla data attuale dei membri e, a metà
raggiunta, segna la settimana `confermata` (`confirmedBy: 'auto'`) e manda a tutti "✅ Serata confermata". Le
regole non lasciano confermare a un membro: solo chi gestisce la stanza e il Worker.

---

## Sviluppo

### Provarla in locale con gli emulatori (consigliato)
Gli emulatori di Firebase fanno girare sul tuo computer un Firestore e un Authentication finti, con le stesse regole
di `firestore.rules`: si prova tutto senza toccare i dati veri. Servono Node e Java (JDK 11 o più recente).

```
npm i -g firebase-tools
firebase emulators:start --only auth,firestore
```

Poi, in un altro terminale, un server statico qualsiasi (i moduli JavaScript non partono aprendo il file con doppio
clic), per esempio `npx serve .` oppure `python -m http.server 8000`, e apri la pagina aggiungendo **`?emulatori`**
all'indirizzo, per esempio `http://localhost:8000/index.html?emulatori`. Senza `?emulatori` l'app si collega al
Firebase vero.

L'interfaccia degli emulatori (http://127.0.0.1:4000) mostra dati e account. Per provare il super admin registra
`mattifabi@gmail.com`, poi in Authentication segna l'email come verificata (oppure apri il link di verifica che
l'emulatore stampa nel terminale) ed esci e rientra.

### Test
- Servizio Cloudflare: `node --test "worker/test/*.test.mjs"` (Node 20 o più recente, nessuna dipendenza).
- Logica dei consigli: `node --test test/consigli.test.mjs`.
- Regole Firestore sui dati TMDB: `firebase emulators:exec --only firestore "node --test test/regole.test.mjs"`.

Con gli emulatori (`?emulatori`) i token di Firebase non sono firmati e il Worker vero li rifiuta: in locale la
ricerca dei film risponde "Sessione scaduta". Per provarla in locale apri la pagina senza `?emulatori` (dati veri)
da `http://localhost:8000`, che è tra le `ALLOWED_ORIGINS`.

### Rigenerare il CSS
Le classi Tailwind usate in `index.html` e `js/` finiscono in `css/app.css`, che va rigenerato dopo ogni modifica
alle classi. Si usa l'eseguibile standalone di Tailwind v4 (niente Node richiesto): scaricalo da
https://github.com/tailwindlabs/tailwindcss/releases (`tailwindcss-windows-x64.exe` su Windows,
`tailwindcss-macos-arm64` su Mac), poi dalla cartella del progetto:

```
tailwindcss -i css/input.css -o css/app.css --minify
```

### Pubblicare una nuova versione
1. Se hai cambiato classi, rigenera `css/app.css`.
2. In `sw.js` aumenta `VERSION` (per esempio da `cineclub-v10` a `cineclub-v11`): così telefoni e browser scaricano i
   file nuovi invece di tenere quelli in cache.
3. Se hai cambiato `firestore.rules`, ripubblicale (vedi sopra). Se app e regole cambiano insieme, pubblica le regole
   nello stesso momento in cui pubblichi l'app.
4. Commit e push sul branch `main`: GitHub Pages pubblica da solo in un paio di minuti
   (Settings, Pages, "Deploy from a branch", `main`, cartella `/ (root)`).
