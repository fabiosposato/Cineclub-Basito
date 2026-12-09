# 🎬 Cineclub Basito

Web app installabile (PWA) per organizzare le serate cinema tra amici: calendario a turni settimanali, proposte dei
film, voti da 1 a 10 e classifica. I dati stanno su Firebase (Firestore + Authentication), il sito è statico e gira su
GitHub Pages: https://fabiosposato.github.io/Cineclub-Basito/

---

## Funzioni

- **Calendario a settimane.** Ogni settimana ha una persona di turno che propone il film. I turni seguono l'ordine
  dei membri deciso dall'admin. La settimana corrente è evidenziata, quelle passate finiscono nell'Archivio.
- **Proposta del film.** Chiunque può scrivere titolo e note della serata (giorno, ora, dove) e cambiare lo stato:
  *Da proporre*, *In programma*, *Visto ✓*.
- **Voti.** Quando il film è segnato *Visto ✓* ognuno dà il suo voto da 1 a 10 (anche mezzi punti) con un commento
  facoltativo. Il voto si può cambiare o rimuovere. Un voto per persona per film.
- **Classifica.** Media voti per film, podio, miglior curatore (media dei film proposti) e qualche statistica
  divertente: il critico severo, il generoso, sempre presente.
- **App installabile.** Si aggiunge alla schermata Home su Android e iPhone, si apre a schermo intero e mostra gli
  ultimi dati anche senza rete.

---

## Account e ruoli

### Primo avvio (una volta sola)
1. Su Firebase Console devono essere pronte le regole e il login email/password (vedi [Configurazione Firebase](#configurazione-firebase)).
2. Apri l'app e accedi con l'account admin `iobasito@cineclub.local`.
3. L'app vede che il cineclub non esiste e ti chiede di crearlo: nome del club e tuo nome. Diventi admin.

L'email dell'admin iniziale è scritta in due posti che devono coincidere: `BOOTSTRAP_ADMIN_EMAIL` in
`js/firebase-config.js` e la funzione `isBootstrapAdmin` in `firestore.rules`.

### Invitare gli altri
1. Da admin apri le Impostazioni (ingranaggio in alto) e premi **Crea link d'invito**.
2. Manda il link nel gruppo. Chi lo apre scrive nome, email e password ed entra subito.
3. Il link vale 7 giorni e si può usare più volte; dalla stessa schermata lo puoi **revocare**.

Chi ha già un account (per esempio creato a mano su Firebase Console) apre il link e sceglie **Accedi**: alla prima
entrata gli viene chiesto il nome da usare nel cineclub.

### Login
- Si accede una volta per dispositivo: la sessione resta finché non si preme **Esci** (dal pulsante col proprio nome).
- Su iPhone l'app installata sulla Home ha uno spazio separato da Safari: lì si accede di nuovo, una volta.
- **Password dimenticata?** sulla schermata di accesso manda un'email per sceglierne una nuova. Non funziona con
  l'account admin `@cineclub.local`, che non è una casella vera: quella password si reimposta solo da Firebase
  Console (Authentication, Users).

### Ruoli
| | Membro | Admin |
|---|:-:|:-:|
| Proporre il film, scrivere le note, segnare "Visto" | ✓ | ✓ |
| Votare e cambiare il proprio voto | ✓ | ✓ |
| Cambiare il proprio nome | ✓ | ✓ |
| Aggiungere o eliminare settimane, cambiare il turno di una settimana | | ✓ |
| Votare per conto di un membro (chi non usa l'app) | | ✓ |
| Riordinare i membri, nominare altri admin, togliere qualcuno | | ✓ |
| Creare e revocare inviti | | ✓ |

I permessi non sono solo nell'interfaccia: li controllano le regole Firestore sul server.

### Togliere un membro
Impostazioni, ✕ accanto al nome, **Salva gruppo**. La persona perde subito l'accesso ai dati; i suoi voti passati
restano nello storico. Se ci sono inviti ancora attivi conviene revocarli, perché con un invito valido si può rientrare.
L'account resta su Firebase: per cancellarlo del tutto, Firebase Console, Authentication, Users.

### Turni
L'ordine dei membri nelle Impostazioni è l'ordine di rotazione. Quando lo cambi, l'app ricalcola il turno solo delle
settimane future ancora vuote (senza film né voti); le settimane passate o già proposte non si toccano.
"Svuota settimane future vuote" toglie solo quelle settimane, lo storico resta.

---

## Struttura dei file

```
index.html            pagina unica: schermate, viste e modali
js/app.js             tutta la logica (accesso, calendario, voti, classifica, impostazioni)
js/firebase-config.js config Firebase, ROOM_ID, email dell'admin iniziale
css/input.css         sorgente Tailwind (tema e componenti)
css/app.css           CSS compilato, quello che carica la pagina (non modificarlo a mano)
firestore.rules       regole di sicurezza da pubblicare su Firebase
sw.js                 service worker (cache dell'app per avvio veloce e offline)
manifest.json         dati per l'installazione come app
icons/                icone SVG e PNG (192, 512, maskable, apple-touch)
CAMBIAMENTI.md        cosa è cambiato rispetto alla versione precedente
```

### Dati su Firestore
```
rooms/{ROOM_ID}                       clubName, members [ordine dei turni], admins
rooms/{ROOM_ID}/profiles/{uid}        nome di ogni membro
rooms/{ROOM_ID}/invites/{codice}      inviti (scadenza, revocato)
rooms/{ROOM_ID}/weeks/{id}            settimane: data di inizio, turno, film, note, stato
rooms/{ROOM_ID}/ratings/{week_uid}    un voto per persona per settimana
```

La config Firebase in `js/firebase-config.js` è in chiaro di proposito: non è un segreto, la leggerebbe comunque
chiunque apra il sito. La sicurezza la fanno le regole Firestore, Authentication e la restrizione della API key al
dominio.

---

## Configurazione Firebase

1. **Regole:** Firestore Database, Regole, incolla il contenuto di `firestore.rules` e pubblica. Ripeti ogni volta
   che il file cambia.
2. **Login:** Authentication, Sign-in method, attiva "Email/Password".
3. **API key:** console.cloud.google.com, progetto `cineclub-basito`, API e servizi, Credenziali, "Browser key",
   Restrizioni delle applicazioni: "Siti web" con `https://fabiosposato.github.io/*` (più `http://localhost/*` per
   provarla in locale).
4. **Email in italiano** (facoltativo): Authentication, Templates, lingua italiano.

---

## Sviluppo

### Provarla in locale
Serve un server statico qualsiasi (i moduli JavaScript non partono aprendo il file con doppio clic), per esempio:

```
npx serve .
```
oppure `python -m http.server 8000`, poi apri l'indirizzo che stampa. Attenzione: si collega al Firebase vero.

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
2. In `sw.js` aumenta `VERSION` (per esempio da `cineclub-v1` a `cineclub-v2`): così telefoni e browser scaricano i
   file nuovi invece di tenere quelli in cache.
3. Se hai cambiato `firestore.rules`, ripubblicale su Firebase Console.
4. Commit e push sul branch `main`: GitHub Pages pubblica da solo in un paio di minuti
   (Settings, Pages, "Deploy from a branch", `main`, cartella `/ (root)`).
