# Voti e calendario: archivio più chiaro

- **Voti:** "In votazione" mostra direttamente il film aperto (niente più menu a tendina). "Archivio" mostra l'elenco dei film chiusi, con la media: tocchi un film per vedere le pagelle, con "← Archivio" per tornare.
- **Calendario:** l'archivio sta in cima, prima della settimana in corso, ed è chiuso di base. Ci finiscono le serate passate e i film già segnati come visti.
- Solo app: niente regole né Worker da ripubblicare. **Non verificato qui:** il test del browser aggiornato (`run14.py`) non è stato eseguito.

# Voti: schede "In votazione" e "Archivio"

Nella scheda Voti ci sono due pulsanti in alto: **🟢 In votazione** (il film della serata in corso) e **🔒 Archivio** (i film con il voto chiuso, in sola lettura; admin e super admin li possono ancora modificare). Un film compare solo da quando la serata è iniziata. Solo app: niente regole né Worker da ripubblicare.

**Non verificato qui:** il test del browser aggiornato (`run14.py`) non è stato eseguito.

# Solo chi ha proposto il film modifica la serata, e togliere la conferma la azzera

- **Modifica serata:** film, giorno, ora e note li cambiano solo chi ha proposto il film di quella settimana, gli admin e il super admin. Gli altri membri possono solo aprire i voti e proporre una data alternativa (che gli altri accettano o no). Il pulsante "Modifica" non compare più agli altri; le regole di Firestore lo vietano anche se qualcuno prova a scavalcare l'app.
- **Togliere la conferma:** se un admin toglie la spunta senza cambiare la data, prima l'app chiede conferma, poi le risposte "Ci sei?" si azzerano e tutti rispondono di nuovo. Prima restavano valide e la data si riconfermava da sola.

**Cosa devi fare tu:** pubblicare `firestore.rules` (Firebase, Firestore, Regole). Il Worker non cambia.

**Non verificato qui:** i test del browser non sono stati eseguiti per questa modifica; i test delle regole vanno lanciati con l'emulatore.

# Cineclub: cosa è cambiato

Ciao Fabio! Qui trovi cosa abbiamo aggiunto nell'app, perché, e cosa devi fare tu.
L'ultimo giro di lavoro è sul branch `notifiche`; più sotto ci sono i giri precedenti.

---

## Spostare una serata, "già visto" e voti più chiari

### Cosa c'è di nuovo
- **Perché non ci sei:** dopo "Forse" o "No" compare, senza obbligo, "Perché?": **Ho già visto il film** oppure
  **Non riesco quella sera**. Il voto non cambia; si può dire anche dopo, e lo stesso tocco due volte toglie il motivo.
- **Data alternativa** (solo su una serata già confermata): da "Non riesco quella sera", o da **Proponi un'altra
  data**, si sceglie un altro giorno e un'altra ora. La proposta arriva a chi aveva detto "Ci sono"; rispondono
  **Va bene** / **Non va bene**. Chi propone accetta di suo.
  - **Se accettano tutti** la serata si sposta da sola e lo sanno tutti. Chi c'era resta "Ci sono" sulla nuova data;
    gli altri (Forse, No) e chi non aveva risposto votano la data nuova.
  - **Se anche uno solo rifiuta** (o nessuno aveva detto "Ci sono") la proposta resta aperta e decide chi ha proposto
    il film di quella settimana, oppure un admin / il super admin: **Sposta lo stesso** o **Tieni la data vecchia**.
    Chi decide riceve una notifica (una volta sola).
  - Chi propone può **ritirarla**; se qualcuno cambia la data della serata a mano la proposta cade. Una sola
    proposta aperta per serata.
- **Quanti hanno già visto il film:** chi propone vede solo un numero ("2 persone hanno già visto questo film"), mai i
  nomi. Conta chi ha risposto "Ho già visto il film" e chi ha acceso, nel **Profilo**, "Conta anche i film che ho segnato
  come visti nella mia lista" (spento di base): le liste restano private, il conteggio lo fa il servizio Cloudflare e
  restituisce solo il totale. Scegliendo un film compare anche "Il club l'ha già visto: sett. N" se è già successo.
- **Voti ai film:** di base si apre il film della serata in corso. Il voto si apre all'ora della serata e si chiude
  all'ora della serata successiva (se non ha ancora una data resta aperto); è aperto un solo film per volta. Dopo la
  chiusura il film passa nell'**Archivio**, in sola lettura (si vedono le pagelle). Admin e super admin possono
  modificare anche l'archivio. Se la serata si sposta, si sposta anche la chiusura.

### Cosa devi fare tu (in quest'ordine, da computer)
1. **Regole di Firebase:** incolla `firestore.rules` nella console e **Pubblica**. Serve per il motivo del voto, le
   risposte alla data alternativa e l'impostazione "già visto". Prima di farlo, le novità non funzionano.
2. **Worker su Cloudflare:** incolla `worker/index.js` e **Deploy**. Serve allo spostamento automatico, alla decisione
   finale e al conteggio dei "già visto". Se manca, tutto il resto funziona e le risposte restano salvate, ma la serata
   non si sposta da sola.

Se unisci prima del passo 1, le funzioni nuove mostrano "non salvato"; il resto dell'app non si rompe.

### Come l'abbiamo provata
- **Worker (test automatici):** 14 test nuovi: proposta notificata solo a chi c'era, una volta sola e solo da chi l'ha
  fatta; spostamento quando tutti accettano (risposte riscritte, notifica a tutti); rifiuto -> decidono solo
  proponente del film / admin / super admin; nessuno aveva detto sì; richieste non valide; conteggio dei "già visto"
  senza doppi e senza nomi.
- **Logica (test automatici):** motivi, conteggio della data alternativa, finestra di apertura e chiusura dei voti
  (all'ora esatta, al minuto prima, serata spostata, settimane vecchie senza data).
- **App nel browser (run14):** riquadro all'apertura, risposta, decisione, motivi, proposta e ritiro, cambio data che
  azzera la proposta, selettore dei voti (aperto/archivio), admin sull'archivio, interruttore nel Profilo, avviso alla
  scelta del film; console pulita.
- **Non verificato qui:** le regole di Firebase non si possono provare senza l'emulatore (le ho riviste a mano). Il
  blocco dei voti dopo la chiusura è nell'app, non nelle regole: chi modifica l'app a mano potrebbe ancora scrivere un
  voto; per un gruppo di amici basta.

---

## Letterboxd: importa ed esporta

### Cosa c'è di nuovo
- **Importa da Letterboxd:** nell'Importa c'è **📄 Carica file**. Si carica lo ZIP che Letterboxd fa scaricare
  (Settings → Data → Export your data) oppure i suoi file: `watchlist.csv` va nei **Da vedere**, `watched.csv` nei
  **Visti**; le cartelle dei cancellati vengono ignorate. Vanno bene anche il file esportato da qui (con l'id TMDB,
  abbinamento esatto) e altri CSV con titolo e anno (IMDb, liste di Letterboxd).
- **Non si toglie niente, al massimo si aggiorna:** film nuovo -> aggiunto; già tra i da vedere ma visto su
  Letterboxd -> passa nei Visti; già nei Visti -> resta com'è (un visto non torna mai da vedere); un titolo senza
  copertina con lo stesso nome -> diventa il film con la copertina. Prima di salvare c'è la solita revisione, con
  "Cambia", "Visto?" e "Tutti visti"; reimportare lo stesso file non cambia nulla.
- **Esporta per Letterboxd** (⤒ Esporta nel Profilo): due file, `cineclub-da-vedere` e `cineclub-visti`, nel formato
  di importazione di Letterboxd (tmdbID, Title, Year). Sul telefono si condividono ("Salva su File"), dal computer si
  scaricano. Letterboxd mostra un riepilogo prima di salvare e aggiunge senza cancellare; nella finestra ci sono i
  passaggi.

### Cosa devi fare tu
Niente: solo app.

### Come l'abbiamo provata
- **Logica:** 6 test nuovi (CSV con virgolette e a capo, tipo di file dal nome, export di Letterboxd, liste con righe
  prima dell'intestazione, andata e ritorno del nostro file, "aggiornare senza togliere").
- **App nel browser (run13):** ZIP vero di Letterboxd con watchlist, watched, cartella deleted e ratings; titolo libero
  sostituito, da vedere -> visti, visti intatti, doppioni uniti, non trovati senza copertina; seconda importazione che
  non cambia nulla; file senza titoli spiegato; esportazione scaricata; reimportazione del nostro file.

---

## Importa: elenchi di ogni tipo e "Cambia" con la ricerca

### Cosa c'è di nuovo
- **Pulizia delle righe più robusta:** caselle di ogni forma anche attaccate al titolo (`[v]Seven`, `[ ]`, `[x]`,
  `(x)`, `☐`, `☑️`, `✅`, `✔︎`, `√`), numeri (`1.`, `2)`, `3 -`), puntini, frecce, emoji davanti; in fondo spunte,
  "(visto)", "- già visto", "(da vedere)", stelline e voti ("8/10"). Spuntato o "visto" -> Visti; casella vuota o
  "da vedere" -> Da vedere. Titoli come "300: L'alba di un impero", "(500) giorni insieme", "[REC]", "1917" restano
  interi.
- **Più tentativi di ricerca:** se il titolo non si trova, l'app riprova senza le parti tra parentesi, poi solo con la
  parte prima di " - ", poi senza simboli, e infine senza l'anno attaccato ("Heat 1995").
- **"Cambia" con la barra di ricerca:** si apre già compilata con il testo usato; lo correggi e premi Invio (o Cerca)
  per vedere nuovi risultati, senza tornare al testo. "Tieni … senza copertina" usa quello che hai scritto nella barra.
  Esc chiude solo il pannello.
- I doppioni dentro lo stesso elenco sono segnalati ("Doppione: è già scelto più sopra").
- Riconosciute anche croci (✗ ✘ ✖) e caselle `{x}`, `<x>`. Nella revisione **✓ Tutti visti / Nessuno visto** segna
  tutte le righe insieme (utile quando copiando una checklist le spunte spariscono).

### Cosa devi fare tu
Niente: solo app.

### Come l'abbiamo provata
- **Logica:** 7 test nuovi (caselle, numeri ed emoji davanti, titoli con numeri e parentesi che restano interi,
  spunte/parole/voti in fondo, righe che non sono film, ricerche di riserva, checklist incollata dal telefono).
- **App nel browser (run12):** `[v]Seven` trovato e nei Visti, "- da vedere" tolto, barra di "Cambia" compilata e
  con Invio, Esc che chiude solo il pannello, doppione segnalato, titolo libero preso dalla barra.

---

## Sezione Profilo e "La mia lista"

### Cosa c'è di nuovo
- **Profilo nel menu in basso** (quinta voce): il pulsante col nome in alto non c'è più. Dentro: **La mia lista** e,
  sotto, username, email, notifiche, password ed Esci (le stesse di prima).
- **La mia lista**, privata (la vede solo chi la fa), con le copertine come nel resto dell'app. Due schede:
  **Da vedere** e **Visti**.
  - Si aggiunge un film cercandolo, dalla scheda di un film (**＋ Aggiungi alla mia lista**) oppure importando.
  - Se TMDB non lo trova, si aggiunge lo stesso **senza copertina** (riga ✏️ sotto i risultati).
  - Passa nei **Visti** da solo quando il club segna Visto la serata con quel film (o, per i film senza TMDB, una
    serata con lo stesso titolo scritto a mano). Si può anche segnare **✓ L'ho visto** e rimettere **↺ Da vedere**:
    da lì in poi l'app non lo sposta più da sola.
- **⤓ Importa:** si incolla un elenco, un titolo per riga (note del telefono, messaggi; vanno bene trattini, numeri,
  caselle e l'anno, per esempio "Heat (1995)"). L'app cerca ogni titolo su TMDB e mostra copertina e anno; si può
  cambiare il film scelto, togliere righe e segnare quelli già visti. Nelle checklist le righe spuntate (☑ ✅ ✓ [x])
  vanno nei Visti. I titoli non trovati si aggiungono senza copertina. Fino a 150 titoli alla volta, 1000 nella lista.
- **Proponi film dalla lista:** nel modulo della serata, sotto la ricerca, **Dalla tua lista** mostra i film da
  vedere (non quelli già in calendario): un tocco e il film è scelto.

### Cosa devi fare tu
1. **Pubblicare le regole nuove** su Firebase (prima di unire): senza, la lista non si salva.
2. Facoltativo: aggiornare il Worker su Cloudflare, così l'eliminazione di un account cancella anche la sua lista.

### Come l'abbiamo provata
- **Logica (11 test):** lettura del testo incollato (puntati, numerati, caselle, anni, "Blade Runner 2049" che resta
  com'è, doppioni, una riga con più titoli, limiti), checklist spuntate, scelta del film giusto per anno e titolo,
  chiavi dei titoli liberi, visti del club per id e per titolo, film proponibili.
- **Regole:** 3 test nuovi in `test/regole.test.mjs` (lista solo propria, id coerente, titoli liberi senza copertina).
- **Servizio:** l'eliminazione di un account toglie anche la lista.
- **App nel browser (run12):** menu a cinque voci, profilo, visti del club automatici (anche per titolo), ricerca e
  aggiunta, aggiunta senza copertina, scheda film (aggiungi, L'ho visto, da vedere, togli), riquadro dei titoli
  liberi, importazione di una checklist con cambio film e titolo libero, proposta dalla lista (TMDB e titolo libero)
  e salvataggio della serata. Le prove precedenti passano tutte.

---

## Invito alle notifiche, risposte dopo la conferma, chi ha le notifiche

### Cosa c'è di nuovo
- **Invito ad attivare le notifiche:** in cima all'app, per chi non le ha attive su quel dispositivo, con il tasto
  **Attiva** (chiede subito il permesso del telefono). Con la ✕ sparisce per 30 giorni su quel dispositivo. Su iPhone
  senza app installata spiega come aggiungerla alla schermata Home. Non compare se il browser non le supporta o se
  sono state bloccate. Chi le attiva riceve film e date; "visto" resta spento.
- **Risposte dopo la conferma:** a data confermata restano i tasti Ci sono / No / Forse (fino al giorno della serata)
  con il riepilogo di chi c'è. Cambiare risposta non toglie la conferma. Le serate di prima delle conferme restano
  come prima.
- **Chi ha le notifiche (super admin):** nel pannello 🛡️, sotto ogni utente, "🔔 2 dispositivi · film, date" oppure
  "🔕 spente". Il servizio manda solo conteggi e scelte, mai i codici dei dispositivi.

### Cosa devi fare tu
Aggiornare il Worker su Cloudflare (serve solo per il riepilogo nel pannello 🛡️). Niente regole.

### Come l'abbiamo provata
- **Servizio:** 2 test nuovi su `/admin/notify-status` (solo super admin, niente token nella risposta, richieste non
  valide).
- **App nel browser (run10):** invito, ✕ per 30 giorni, ricomparsa dopo, Attiva dall'invito, invito che sparisce;
  risposte su data confermata salvate e modificabili senza perdere la conferma, niente tasti per serate passate;
  riepilogo notifiche nel pannello 🛡️.

---

## Trailer nella scheda film

### Cosa c'è di nuovo
- Nella scheda film (dal calendario, dalla ricerca e da Consigliami), sotto la trama, c'è il **trailer**: anteprima
  con ▶, si guarda dentro la scheda; sotto c'è "Apri su YouTube".
- Il trailer lo sceglie il servizio da TMDB: prima quello in italiano, poi in inglese; prima i trailer, poi i teaser;
  a parità quello ufficiale e più recente. Se non ce n'è uno, il riquadro non compare.
- YouTube si carica solo quando tocchi ▶ (versione "senza cookie"); chiudendo la scheda il video si ferma.
- Nessuna richiesta in più a TMDB: i video arrivano insieme ai dettagli del film.

### Cosa devi fare tu
Solo aggiornare il Worker su Cloudflare (incolla `worker/index.js`, Deploy). Niente regole, niente chiavi.
Finché non lo aggiorni, la scheda resta com'era.

### Come l'abbiamo provata
- **Servizio:** 2 test nuovi (scelta del trailer per lingua, tipo, ufficiale e data; scarto di video non YouTube,
  chiavi strane, clip e altre lingue).
- **App nel browser:** anteprima con lingua e link, lettore caricato solo al tocco, proporzioni 16:9, video fermato
  con Esc e con la X, niente riquadro senza trailer o con una chiave sospetta, dettagli salvati prima del trailer
  riscaricati.

---

## Stanza chiusa, utenti bloccati, account eliminati, promemoria

### Cosa c'è di nuovo
- **Stanza chiusa ai nuovi ingressi** (impostazioni della stanza, sezione Inviti): nessuno entra più, nemmeno con un
  link già mandato. Chi è dentro resta. Si riapre togliendo la spunta.
- **Blocco:** chi è uscito o è stato tolto compare in "Usciti dalla stanza" con **⛔ Blocca**; un bloccato non rientra
  nemmeno con un link valido. Lo possono fare super admin e subadmin.
- **Eliminare un account** (solo super admin, pannello 🛡️ → 🗑): toglie l'accesso, libera lo username, cancella
  consigli salvati e impostazioni delle notifiche. Voti e serate passate restano come "Ex membro". Funziona solo per
  chi non è più in nessuna stanza (prima va tolto, così i turni si ricalcolano).
- **🔔 Avvisa** (solo super admin, sulla card): rimanda la notifica della serata, per sollecitare o per le serate
  proposte prima che esistessero le notifiche. Con la data da confermare va solo a chi non ha risposto. Una volta ogni
  30 minuti per serata.
- Sulla card della data da confermare ora si vede anche **chi non ha ancora risposto**.

### Cosa devi fare tu
Niente in più: stesse regole da pubblicare e stesso Worker da aggiornare delle notifiche (serve l'account di
servizio anche qui).

### Come l'abbiamo provata
- **Servizio:** 8 test nuovi (solo il super admin con email verificata, non se stesso, accesso tolto e dati puliti,
  account già eliminato, errore di Google senza toccare i dati, username passato a un altro non liberato; promemoria
  con titolo "🔔 Promemoria", doppio tocco fermato, solo a chi non ha risposto, niente per serate viste).
- **App nel browser:** card con chi non ha risposto, tasto 🔔, usciti/bloccati/sblocca, salvataggio, chiusura e
  riapertura con "Crea invito" spento, eliminazione con conferma e rifiuto per chi è ancora in una stanza.
- **Regole:** 5 test nuovi in `test/regole.test.mjs` (ingresso normale, stanza chiusa, bloccato, chi può chiudere,
  niente inviti a stanza chiusa). Le stanze di oggi, senza i campi nuovi, si comportano come prima.

---

## Date da confermare ("Ci sei?")

### Cosa c'è di nuovo
- Chi fissa o sposta la data della serata la **propone**: sulla card compare "Da confermare · 1/2 sì" e lui
  risulta già "Ci sono".
- Gli altri rispondono **✅ Ci sono / ❌ No / 🤔 Forse**:
  - dalla **card** della settimana, dove si vede anche chi ha risposto cosa;
  - dal **riquadro "Ci sei?"** che compare aprendo l'app, se c'è una data che aspetta la tua risposta ("Rispondo più
    tardi" lo chiude fino alla prossima apertura);
  - dalla **notifica**: su Android e computer con i pulsanti Ci sono / No, senza aprire l'app; su iPhone il tocco
    apre l'app direttamente sul riquadro.
- La data si **conferma da sola** quando i "Ci sono" arrivano ad **almeno metà dei membri** (con 4 membri ne
  bastano 2) e arriva a tutti "✅ Serata confermata".
- **Chi gestisce la stanza** può confermarla comunque, con **Conferma data** sulla card o con la casella "Data già
  confermata" nel modale (per esempio quando su WhatsApp avete deciso di farla lo stesso).
- Se la data viene spostata, torna da confermare e si risponde di nuovo.
- Le date già in calendario prima di oggi valgono come confermate.

### Cosa devi fare tu
Niente in più rispetto alle notifiche: stesse regole da pubblicare, stesso Worker da aggiornare.

### Come l'abbiamo provata
- **Servizio:** 5 test nuovi (proposta con "Ci sei?" e chiave per persona, risposta dai pulsanti con conferma a
  metà raggiunta e notifica a tutti, sotto la metà niente, chiave di un altro rifiutata, data cambiata rifiutata,
  risposte vecchie e di non membri ignorate, conferma dell'admin).
- **Logica:** 4 test (stato, conteggio e soglia, proposte in attesa, stato dopo il salvataggio).
- **App nel browser:** riquadro all'apertura, risposta, card con conteggio e nomi, cambio risposta, proposta di un
  membro senza riquadro per sé, conferma dell'admin dalla card e dal modale, apertura dal tocco sulla notifica.
- **Service worker:** pulsanti nella notifica, risposta inviata con la chiave, apertura sul riquadro.
- **Regole:** test pronti in `test/regole.test.mjs`.

---

## Notifiche sul telefono

### Cosa c'è di nuovo
- Nel **profilo** c'è il riquadro **🔔 Notifiche**: **Attiva su questo dispositivo** e tre scelte, che valgono per
  tutti i tuoi dispositivi:
  - qualcuno propone o cambia il film (attiva di base);
  - viene fissata o spostata la data della serata (attiva di base);
  - un film è segnato Visto, per andare a votare (spenta di base).
- Esempi: «🎬 Fabio propone «Dune»: giovedì 17 dicembre alle 21:00 · Amici», «📅 Serata di Marco: venerdì 18
  dicembre alle 21:30». Un tocco apre il Cineclub.
- Arrivano a tutti i membri della stanza **tranne chi ha fatto la modifica**, e solo per **modifiche vere**: chi
  risalva cambiando solo le note non manda nulla.
- **Correzioni veloci senza raffiche:** la notifica parte subito; se la stessa settimana cambia di nuovo entro 10
  minuti, la notifica già arrivata si aggiorna **senza suonare**. Dopo 10 minuti una nuova modifica suona di nuovo.
- **iPhone:** le notifiche funzionano solo se il Cineclub è aggiunto alla schermata Home e aperto da lì. Il
  profilo lo spiega a chi è nel browser.

### Cosa devi fare tu
Guida, punto 3c:
1. Firebase: genera la **chiave per le notifiche web** (VAPID) e mandamela, oppure scrivila in `VAPID_KEY`.
2. Firebase: genera la **chiave privata dell'account di servizio** e incollala su Cloudflare come segreto
   `FIREBASE_SERVICE_ACCOUNT`. Poi cancella il file scaricato.
3. Aggiorna il Worker incollando il nuovo `worker/index.js`.
4. **Pubblica le nuove regole Firestore.**
5. Unisci la PR; poi ognuno attiva le notifiche dal profilo.

### Come l'abbiamo provata
- **Servizio:** 59 test automatici, 9 nuovi per `/notify`: chi riceve cosa secondo le scelte, mai chi salva,
  correzioni entro 10 minuti silenziose,
  niente doppioni, il sito non può inventare cambiamenti, solo membri, token scaduti tolti, limite giornaliero,
  firma dell'account di servizio verificata.
- **App nel browser** (Firebase e servizio simulati): attivazione e disattivazione, scelte salvate, richiesta
  di notifica dopo film e data, niente richiesta se cambiano solo le note, Visto.
- **Service worker:** mostra la notifica e la apre.
- **Regole:** test pronti in `test/regole.test.mjs`.
- **Non provato:** Firebase Cloud Messaging vero e la consegna sui telefoni (Android e iPhone): va provato
  dopo la configurazione.

---

## Consigliami: cerca con una descrizione

### Cosa c'è di nuovo
- Sotto "Per te" c'è **Cerca con una descrizione**: scrivi che film avete voglia di vedere ("un thriller cupo anni
  '90 con una rapina") e premi **Consigliami**. Arrivano 3 film con copertina, anno, generi e il motivo; un tocco
  apre la scheda film.
- **3 richieste al giorno per persona**, valide in tutte le stanze. La riga sotto il campo dice quante ne restano.
  Si azzerano a mezzanotte UTC (l'una di notte in Italia).
- Mai film già in calendario nella stanza aperta, né film che hai già salvato.
- **I film trovati si salvano sul tuo account** e li ritrovi su telefono e PC, sotto "I tuoi consigli salvati".
  Restano finché non li togli con la ✕, uno per uno. Se qualcuno propone uno di quei film nella stanza, resta con
  l'etichetta "Già in calendario".
- **Privacy:** all'IA arriva solo il testo che scrivi, mai nomi o email.

### Cosa devi fare tu
1. Su Cloudflare: crea l'archivio dei contatori e collega IA e archivio al Worker (guida, punto 3b).
2. Scegli il modello dell'IA con [`worker/prove-ia.md`](worker/prove-ia.md) e scrivilo in `AI_MODEL`; aggiungi
   `DAILY_AI_LIMIT` = `3`.
3. Aggiorna il Worker incollando il nuovo `worker/index.js` e premi Deploy.
4. **Pubblica le nuove regole Firestore** (servono per salvare i consigli), poi unisci la PR.

### Come l'abbiamo provata
- **Servizio:** 50 test automatici, 13 nuovi per `/suggest`: validazione, limite di 3 (la quarta riceve 429),
  neuroni esauriti, secondo tentativo con JSON non valido, schema rigido dell'output dell'IA, esclusioni,
  allentamento dei filtri, nessun identificativo inviato all'IA, consiglio restituito in caso di errore, funzione
  di normalizzazione identica a quella del sito.
- **App nel browser** (360 px, servizio simulato): testo troppo corto, contatore, attesa, testo inviato su una riga,
  esclusioni, consigli rimasti, salvataggio sull'account, consigli che restano cambiando scheda e si accumulano,
  esclusione dei già salvati, ✕ per togliere, etichetta "Già in calendario", limite raggiunto (anche dopo la
  ricarica e da un altro dispositivo), neuroni esauriti, offline.
- **Regole:** test per i consigli salvati pronti in `test/regole.test.mjs` (solo il proprietario legge, scrive e
  toglie; dati validati), da lanciare con l'emulatore.
- **Non provato:** l'IA vera di Cloudflare, KV vero, TMDB vero e le regole sull'emulatore. Va provato a mano dopo la
  configurazione.

---

## Consigli "Per te" più vari

Provando con *Dune* e *Il Signore degli Anelli*, i consigli erano tutti legati al Signore degli Anelli: l'ordine
per voto lasciava vincere i consigli molto votati di un film solo.

- **Niente più voti nell'ordine:** contano i film che hai guardato. Prima i film che vanno bene per più tuoi film
  insieme, poi a turno un consiglio da ciascun tuo film (dal più recente), nell'ordine di TMDB.
- **I film della stessa saga restano:** se hai visto il primo, gli altri sono un consiglio sensato.
- I consigli salvati sul telefono con il metodo vecchio vengono ignorati: i nuovi arrivano subito.
- Va aggiornato il Worker su Cloudflare (incollare il nuovo `worker/index.js`). Le regole Firestore non cambiano.
- Provata con 37 test del Worker (2 nuovi: saga che resta, consigli alternati senza voti). Non provata con TMDB vero.

---

## Settimane passate

- Chi gestisce la stanza (subadmin e super admin) può aggiungere **settimane passate** dalle impostazioni della
  stanza: **+ Aggiungi una settimana passata** crea la settimana prima della più vecchia, nell'Archivio. Si apre per
  scegliere turno, film e stato, come le altre.
- Serve a registrare serate già fatte e, per esempio, a sbloccare subito i consigli "Per te" (che contano solo le
  settimane già passate).
- Le regole Firestore non cambiano. Provata nel browser: date e turni giusti, settimana nell'Archivio, film scelto
  dalla ricerca e *Visto ✓*, consigli che si sbloccano.

---

## Consigliami: i consigli "Per te"

### Cosa c'è di nuovo
- In basso c'è una quarta scheda, **Consigliami**. Il blocco **Per te** propone 3 film per la stanza aperta, con
  copertina, anno, generi e il motivo ("Simile a «Dune»"). Un tocco apre la scheda film.
- **Quando si sblocca:** dopo almeno 2 film proposti da te, scelti dalla ricerca, segnati *Visto ✓* e di settimane
  già passate. Prima la scheda dice quanti ne mancano.
- **Mai un film già in calendario:** se qualcuno della stanza propone uno dei film consigliati, sparisce dai consigli
  di tutti e sale il successivo. Valgono anche i titoli scritti a mano nelle settimane vecchie.
- Niente IA e nessun limite giornaliero: sono le raccomandazioni di TMDB per i tuoi ultimi 5 film. Restano sul
  telefono 24 ore, quindi aprire la scheda non consuma richieste.

### Cosa devi fare tu
1. **Aggiorna il Worker su Cloudflare:** Edit code, cancella tutto, incolla il nuovo `worker/index.js`, Deploy.
   Segreto e variabili restano. Senza questo passo la scheda mostra "TMDB non risponde".
2. Unisci la PR. Le regole Firestore **non** cambiano.

### Come l'abbiamo provata
- **Servizio:** 35 test automatici, 6 nuovi per `/recommendations` (unione, ordine, massimo 20, errori parziali,
  cache, accesso).
- **Logica:** 6 test su titoli normalizzati, soglia dei 2 film, esclusioni e motivo.
- **App nel browser** (360 px, Firebase e servizio simulati): soglia, consigli, esclusione per titolo, film scelto
  da un altro che sparisce senza nuove chiamate, cache dopo la ricarica, errore e Riprova, scheda film, 4 schede
  leggibili.
- **Non provato:** TMDB vero per le raccomandazioni.

---

## Ricerca film, copertine e scheda film (TMDB)

### Cosa c'è di nuovo
- **Cerchi il film mentre scrivi.** Nella settimana, al posto del campo di testo, scrivi almeno due lettere e
  compaiono fino a 6 film da TMDB con copertina, anno e titolo originale. Lo scegli col dito o con frecce e Invio.
  Se il film non c'è, l'ultima riga "Usa «...» come titolo libero" tiene il testo così com'è (senza copertina).
- **Il film scelto diventa una scheda** con copertina, titolo, anno, generi e il pulsante **Cambia film**. Se poi
  modifichi il titolo a mano, copertina e dati si tolgono (il film non è più quello).
- **Le card del calendario** mostrano copertina, anno e generi. Un tocco sul film apre la **scheda film**: regista,
  primi 5 attori, durata, frase di lancio e trama (con l'avviso che può contenere anticipazioni; se in italiano non
  c'è, quella inglese). È uguale per tutti e non si modifica.
- **Miniature** anche nei voti e in classifica.
- **Offline:** l'app si apre lo stesso, le copertine già viste restano, la scheda mostra i dati salvati e la ricerca
  dice che sei offline (il titolo si può sempre scrivere a mano).
- I film già in calendario restano senza copertina: niente recupero automatico.

### Perché un servizio su Cloudflare
Per usare TMDB serve un token che non può stare nel sito (il repo è pubblico, chiunque lo leggerebbe). Lo tiene un
piccolo servizio gratuito su Cloudflare, che risponde solo a chi ha fatto l'accesso al Cineclub. Il sito conosce
solo il suo indirizzo.

### Cosa devi fare tu
1. **Rigenera il token TMDB** (è già passato in una chat) e pubblica il servizio seguendo
   [`worker/GUIDA-CLOUDFLARE.md`](worker/GUIDA-CLOUDFLARE.md).
2. Scrivi l'indirizzo del servizio in `WORKER_URL` (`js/firebase-config.js`) e fai il commit. Finché è vuoto
   l'app funziona come prima, senza ricerca.
3. **Pubblica le nuove regole Firestore** (`firestore.rules`) insieme all'app: senza, chi non gestisce la stanza
   non riesce a salvare un film scelto da TMDB (i titoli liberi invece funzionano anche con le regole vecchie).
4. Facoltativo: scarica il logo ufficiale di TMDB dalla pagina loghi di themoviedb.org, salvalo come
   `icons/tmdb.svg` e dimmelo, così lo aggiungiamo accanto all'attribuzione (oggi c'è solo il testo).

### Come l'abbiamo provata
- **Servizio:** 29 test automatici (`node --test`) con TMDB e Google simulati: verifica dell'accesso (token
  scaduti, falsi, di un altro progetto, non firmati), CORS, cache, errori, pulizia dei dati.
- **App nel browser** (Chromium largo come un telefono, 360 px) con Firebase e servizio simulati: ricerca con attesa
  e annullamento, tastiera, scelta e salvataggio, titolo libero, cambio film, card, scheda film, voti, classifica,
  settimane vecchie senza i campi nuovi, offline.
- **Non provato:** il servizio vero su Cloudflare, TMDB vero, le regole sull'emulatore (qui non c'era): il test delle
  regole è pronto in `test/regole.test.mjs`.

---

## Stanze, super admin e username unici

### Cosa c'è di nuovo

#### Stanze
- Adesso ci possono essere **più cineclub separati**, che chiamiamo stanze ("Amici", "Lavoro", "Università"...).
  Ognuna ha i suoi membri, turni, film, voti e inviti.
- La stessa persona può stare in più stanze con un solo account: tocca il nome della stanza in alto per passare
  all'altra.
- Il cineclub che c'era già diventa la prima stanza, con tutti i suoi dati. Non si perde niente.

#### Super admin (tu)
- Il super admin è l'account con email **`mattifabi@gmail.com`**, ma solo quando l'email è verificata: così nessuno può
  spacciarsi per te registrandosi con il tuo indirizzo.
- Hai il **pannello 🛡️** in alto: crei ed elimini stanze, vedi tutte le stanze (anche quelle dove non partecipi) con
  membri e subadmin, vedi tutti gli utenti e **cambi lo username di chiunque**.
- Creando una stanza scegli se partecipare anche tu (turni e voti) o solo gestirla.

#### Subadmin
- In ogni stanza puoi nominare uno o più **subadmin** con la 👑 accanto al nome, nelle impostazioni della stanza.
- Il subadmin gestisce solo la sua stanza: inviti, ordine dei turni, settimane, voti per conto di chi non usa l'app,
  togliere un membro. Non può nominare altri subadmin, né togliere sé stesso o gli altri subadmin.
- Il vecchio account admin (`admin@cineclub.local`) resta subadmin della prima stanza.

#### Username unici
- Ognuno ha **un solo username, uguale in tutte le stanze**, e non ce ne possono essere due uguali (maiuscole e
  minuscole non contano). Mentre lo scrivi l'app ti dice subito se è libero.
- Chi c'era già si ritrova in automatico il nome che usava. Se due persone avevano lo stesso nome, la prima che entra
  lo tiene e all'altra l'app chiede di sceglierne uno nuovo.
- Lo username si cambia da Profilo (il pulsante col proprio nome in alto); il super admin lo cambia a chiunque.

#### Giorno e ora della serata
- Nella settimana ora ci sono un campo **giorno** e un campo **ora** veri, che sul telefono aprono il selettore di
  data e ora. Il giorno si sceglie dentro la settimana; scelto il giorno, l'ora parte dalle 21:00.
- Il calendario mostra la serata così: "Giovedì 11 dicembre, ore 21:00".

#### Aggiungi al calendario
- Quando la serata ha un giorno compare il pulsante **Calendario**: aggiunge l'evento a **Google Calendar** oppure
  scarica un file **.ics** che si apre con il calendario di iPhone, Outlook e gli altri. Sull'iPhone l'opzione per
  iPhone viene per prima.

#### Cambio email
- Da **Profilo, Cambia email** si cambia l'email dell'account: scrivi la nuova email e la password attuale, Firebase
  manda un link alla nuova casella e l'email cambia quando lo apri.

### Come diventi super admin
1. Entra nell'app con l'account che usi adesso (anche se è `admin@cineclub.local`).
2. Vai su **Profilo, Cambia email**, scrivi `mattifabi@gmail.com` e la password attuale, premi invia.
3. Apri l'email che ti arriva su `mattifabi@gmail.com` e premi il link.
4. Torna nell'app, esci e rientra con `mattifabi@gmail.com` e la stessa password. Compare il pannello 🛡️.

Se invece hai già un account separato con `mattifabi@gmail.com`, entra con quello: nel Profilo trovi
"Mandami il link di verifica"; aperto il link, esci e rientra.

Un vantaggio in più: con un'email vera "Password dimenticata?" funziona anche per te.

### Cosa cambia per gli altri
- Niente da fare: al primo accesso si ritrovano il loro nome come username e la stanza di sempre.
- I vecchi link d'invito ancora validi continuano a funzionare e portano nella prima stanza.

### Come l'abbiamo provata
Con gli emulatori di Firebase (un Firestore e un Authentication finti, sul computer, con le stesse regole di
`firestore.rules`):

- **regole**: oltre 70 controlli automatici su chi può leggere e scrivere cosa. Per esempio: un membro non vede le stanze
  degli altri, un subadmin non si nomina altri subadmin e non tocca le altre stanze, nessuno prende uno username già
  preso, chi ha la tua email ma non verificata non ha nessun potere, si entra in una stanza solo con un invito valido;
- **app nel browser** (Chromium a larghezza di telefono), giro completo: recupero del vecchio nome, nome già preso e
  scelta di uno nuovo, super admin che crea una stanza e un invito, registrazione dal link con username già in uso e
  poi libero, nomina del subadmin, subadmin che crea i turni e imposta film, giorno e ora, Google Calendar e file
  .ics, cambio username da parte del super admin, vecchio link d'invito, cambio stanza, cambio email (anche con
  password sbagliata), eliminazione di una stanza con chi c'era dentro che torna nell'altra.

Tutto è passato senza errori.

### Cosa resta da fare online
1. **Pubblicare le nuove regole** (`firebase deploy --only firestore:rules`, oppure copiandole in Firebase Console,
   Firestore Database, Regole). Vanno pubblicate insieme alla nuova versione dell'app: l'app nuova con le regole
   vecchie non riesce a salvare gli username, e l'app vecchia con le regole nuove non riesce più a cambiare i nomi.
2. Seguire i passi di "Come diventi super admin".
3. Facoltativo: in Authentication, Templates, mettere in italiano le email di verifica e di cambio email.

---

## Il rifacimento (versione precedente, branch `rifacimento`)

### Perché l'abbiamo rifatta

Guardando la versione precedente erano venuti fuori questi problemi:

1. **Si potevano perdere i dati.** All'avvio l'app caricava i dati demo (Marco, Giulia, "Prisoners"...). Quando qualcuno
   accedeva con un nome che non era nella lista, l'app salvava su Firestore *prima* di aver letto i dati veri, e
   sovrascriveva il calendario reale con quello demo. Succedeva anche ricaricando la pagina.
2. **Voti persi.** Tutto stava in un solo documento, riscritto per intero a ogni salvataggio: due persone che votavano
   insieme si cancellavano il voto a vicenda.
3. **Un pezzo di HTML finito nel posto sbagliato**: in ogni settimana del calendario compariva il campo
   "Username / Nome Admin".
4. **Chiunque poteva votare al posto di un altro**: il nome si scriveva a mano al login, non era legato all'account.
5. **L'admin era controllato solo nel browser** e le regole Firestore lasciavano scrivere tutto a tutti.
6. **La config Firebase passava nell'URL** (`#cloud=...`) e si perdeva chiudendo la scheda.
7. **La PWA si installava a metà**: niente service worker, icona SVG che iPhone non accetta.
8. "Rigenera settimane" e "Ripristina demo" **cancellavano tutto lo storico** dei voti.


### Cosa abbiamo fatto

#### Account veri e inviti
- Ognuno ha il **suo account** (email e password) e il suo nome nel cineclub, legato all'account. Non si può più votare
  per un altro.
- **Il login dura per sempre** sul dispositivo, finché non si fa "Esci". Sull'iPhone l'app installata ha uno spazio
  separato da Safari: lì si accede una volta, poi resta.
- **Nuovi membri tramite link d'invito**: da admin apri Impostazioni (ingranaggio), "Crea link d'invito", e lo mandi
  nel gruppo WhatsApp. Chi lo apre scrive nome, email e password ed è dentro. Il link vale 7 giorni e lo puoi revocare.
- Chi ha già un account (per esempio creato da te in Firebase Console) apre il link e usa "Accedi".
- **Password dimenticata?** manda un'email per sceglierne una nuova (funziona solo con email vere, vedi sotto).

#### Ruolo admin
- Gli admin sono salvati nel database e **controllati dalle regole Firestore**, non solo dall'app.
- Da admin puoi: riordinare i membri (decide la rotazione dei turni), togliere qualcuno, nominare altri admin, creare e
  revocare inviti, aggiungere o eliminare settimane, cambiare il turno di una settimana, votare per conto di chi non
  usa l'app.
- Tutti i membri possono proporre il film, scrivere le note della serata, segnare "Visto" e votare.

#### Dati più sicuri
- Ogni settimana e ogni voto sono un documento separato: niente più sovrascritture, i voti in contemporanea funzionano.
- L'app non scrive mai finché non ha letto i dati veri. Niente più dati demo.
- Cache offline: l'app si apre subito con gli ultimi dati anche senza rete.
- Le operazioni sul calendario non toccano più lo storico: "Svuota settimane future vuote" toglie solo settimane
  future senza film né voti; cambiando l'ordine dei membri si ricalcolano solo i turni futuri ancora vuoti.

#### Calendario e voti
- La settimana corrente è evidenziata; quelle passate stanno in un "Archivio" richiudibile.
- **Si vota solo dopo la visione**: quando il film è segnato "Visto ✓".
- Si può aggiornare o rimuovere il proprio voto.

#### App installabile
- Manifest e icone PNG veri (anche per iPhone), service worker: l'app si installa sulla Home e si apre subito.
- Tolto il blocco dello zoom; i campi non fanno più zoomare l'iPhone quando li tocchi.

#### Codice
- Il file unico da 2000 righe è diviso in `index.html`, `js/app.js`, `js/firebase-config.js`, `css/`, `sw.js`,
  `manifest.json`, `icons/`, `firestore.rules`.
- Tolte le vecchie versioni `indexold*.html` e `CineclubUpdated3.html`: restano comunque nella storia di git.
- Il `README.md` spiega funzioni, account, struttura dei file, come rigenerare il CSS e come pubblicare.


### Come l'abbiamo provata

L'app è stata provata in un browser vero (Edge, anche a larghezza di telefono) con un Firebase finto che applica le
stesse regole di `firestore.rules`. Il giro completo:

- primo accesso dell'admin e creazione del cineclub;
- creazione delle settimane, link d'invito, registrazione di un nuovo membro dal link;
- proposta del film, "Visto ✓", voto, modifica e rimozione del voto, classifica;
- voto per conto di un altro, riordino dei membri con ricalcolo dei turni, eliminazione di una settimana coi suoi
  voti, archivio delle settimane passate;
- invito revocato, membro tolto dal gruppo, password dimenticata, login che resta dopo aver ricaricato la pagina;
- service worker e installazione.

Tutto funziona, nessuna scrittura viene bloccata dalle regole e la console del browser resta pulita. Durante le
prove abbiamo sistemato tre dettagli: il link d'invito ora funziona anche se l'app è già aperta nella stessa scheda,
il titolo del calendario non si schiaccia più sul telefono, e "critico severo" e "generoso" compaiono solo quando
hanno votato almeno due persone.

---

## La config Firebase nel codice: è sicuro?

Sì. I valori di `firebaseConfig` (apiKey compresa) **non sono segreti**: Firebase li progetta per stare nel codice
della pagina, e chiunque apra il sito li può leggere comunque, anche usando Vercel e le variabili d'ambiente.
La sicurezza la fanno:

1. le **regole Firestore** (`firestore.rules`), che decidono chi legge e scrive cosa;
2. **Firebase Authentication**, che dice chi è l'utente;
3. la **restrizione della API key** al tuo dominio (vedi sotto).

Per questo il link con `#cloud=...` non serve più.

---
