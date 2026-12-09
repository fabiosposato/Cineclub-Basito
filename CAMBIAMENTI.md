# Cineclub: cosa è cambiato

Ciao Fabio! Qui trovi cosa abbiamo sistemato nell'app, perché, e cosa devi fare tu su Firebase per metterla online.
Il lavoro è sul branch `rifacimento`.

---

## Perché l'abbiamo rifatta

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

---

## Cosa abbiamo fatto

### Account veri e inviti
- Ognuno ha il **suo account** (email e password) e il suo nome nel cineclub, legato all'account. Non si può più votare
  per un altro.
- **Il login dura per sempre** sul dispositivo, finché non si fa "Esci". Sull'iPhone l'app installata ha uno spazio
  separato da Safari: lì si accede una volta, poi resta.
- **Nuovi membri tramite link d'invito**: da admin apri Impostazioni (ingranaggio), "Crea link d'invito", e lo mandi
  nel gruppo WhatsApp. Chi lo apre scrive nome, email e password ed è dentro. Il link vale 7 giorni e lo puoi revocare.
- Chi ha già un account (per esempio creato da te in Firebase Console) apre il link e usa "Accedi".
- **Password dimenticata?** manda un'email per sceglierne una nuova (funziona solo con email vere, vedi sotto).

### Ruolo admin
- Gli admin sono salvati nel database e **controllati dalle regole Firestore**, non solo dall'app.
- Da admin puoi: riordinare i membri (decide la rotazione dei turni), togliere qualcuno, nominare altri admin, creare e
  revocare inviti, aggiungere o eliminare settimane, cambiare il turno di una settimana, votare per conto di chi non
  usa l'app.
- Tutti i membri possono proporre il film, scrivere le note della serata, segnare "Visto" e votare.

### Dati più sicuri
- Ogni settimana e ogni voto sono un documento separato: niente più sovrascritture, i voti in contemporanea funzionano.
- L'app non scrive mai finché non ha letto i dati veri. Niente più dati demo.
- Cache offline: l'app si apre subito con gli ultimi dati anche senza rete.
- Le operazioni sul calendario non toccano più lo storico: "Svuota settimane future vuote" toglie solo settimane
  future senza film né voti; cambiando l'ordine dei membri si ricalcolano solo i turni futuri ancora vuoti.

### Calendario e voti
- La settimana corrente è evidenziata; quelle passate stanno in un "Archivio" richiudibile.
- **Si vota solo dopo la visione**: quando il film è segnato "Visto ✓".
- Si può aggiornare o rimuovere il proprio voto.

### App installabile
- Manifest e icone PNG veri (anche per iPhone), service worker: l'app si installa sulla Home e si apre subito.
- Tolto il blocco dello zoom; i campi non fanno più zoomare l'iPhone quando li tocchi.

### Codice
- Il file unico da 2000 righe è diviso in `index.html`, `js/app.js`, `js/firebase-config.js`, `css/`, `sw.js`,
  `manifest.json`, `icons/`, `firestore.rules`.
- Tolte le vecchie versioni `indexold*.html` e `CineclubUpdated3.html`: restano comunque nella storia di git.
- Il `README.md` spiega funzioni, account, struttura dei file, come rigenerare il CSS e come pubblicare.

---

## Come l'abbiamo provata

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

Quello che non si poteva provare da qui è il collegamento al Firebase vero: lo farai tu col primo avvio qui sotto.
Se qualcosa non va, il primo sospettato sono le regole non pubblicate o l'email admin diversa tra
`js/firebase-config.js` e `firestore.rules`.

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

## Cosa devi fare tu su Firebase Console

1. **Regole**: Firestore Database, Regole, incolla tutto il contenuto di `firestore.rules` e pubblica.
2. **Login**: Authentication, Sign-in method, controlla che "Email/Password" sia attivo.
3. **API key**: su console.cloud.google.com, progetto `cineclub-basito`, API e servizi, Credenziali, apri la
   "Browser key" e in "Restrizioni delle applicazioni" scegli "Siti web" aggiungendo
   `https://fabiosposato.github.io/*` (e `http://localhost/*` se vuoi provarla in locale).
4. **Email in italiano** (facoltativo): Authentication, Templates, cambia la lingua delle email in italiano.

### Primo avvio
1. Apri l'app e accedi con `iobasito@cineclub.local`.
2. L'app vede che il cineclub non esiste ancora e ti chiede di crearlo (nome del club e tuo nome). Diventi admin.
3. Da Impostazioni crea il link d'invito e mandalo nel gruppo.
4. Quando sono entrati tutti, sistema l'ordine dei turni e aggiungi le settimane dal calendario.

**Attenzione:** `@cineclub.local` non è un'email vera, quindi "Password dimenticata?" non ti arriverà mai. Segnati
bene la password; se la perdi, la puoi reimpostare solo da Firebase Console (Authentication, Users).

I dati della versione vecchia non vengono portati nella nuova: si riparte puliti.
