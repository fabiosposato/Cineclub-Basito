# Prove nella stanza di prova (prima di fidarsi)

Serve: una stanza nuova ("Prova") e due tuoi account (A = tu admin, B = secondo account, anche un amico fidato). Fai tutto **prima** di dare la novità agli altri. Dopo ogni riga guarda il risultato atteso.

## Preparazione
1. Pubblica `firestore.rules` e il Worker (vedi CAMBIAMENTI.md), poi fai il merge.
2. Crea la stanza "Prova" con A, invita B.
3. In una settimana: A mette un film e una data futura, conferma la data.

## 1. Motivo del voto
- B risponde "Forse" → appare "Perché?" con 👀 / 🗓️. **Atteso:** il tocco si colora; ritoccandolo si toglie; la risposta resta "Forse".
- B risponde "No" → stesso comportamento.

## 2. Spostamento, tutti d'accordo
- A e B rispondono "Ci sono". A propone un'altra data/ora.
- **Atteso:** B riceve notifica "🔄 A propone di spostare…" e vede "Va bene / Non va bene".
- B tocca "Va bene". **Atteso:** la data cambia da sola, A riceve "📅 Serata spostata", le risposte "Ci sono" restano valide sulla nuova data.

## 3. Spostamento, qualcuno dice no
- Nuova proposta di A; B tocca "Non va bene".
- **Atteso:** la proposta resta aperta; chi ha proposto il film / admin vede "Sposta lo stesso" e "Tieni la data vecchia" e riceve "Decidi tu" (una sola volta).
- Prova "Tieni la data vecchia" → la proposta sparisce. Rifai e prova "Sposta lo stesso" → la data cambia.
- Prova "Ritira la proposta" e, in un'altra proposta, cambia a mano la data della serata → la proposta si azzera.

## 4. "Già visto"
- B: Forse/No + 👀 "Ho già visto il film". **Atteso:** A, sulla card, vede "1 persona ha già visto" (mai il nome).
- B attiva in Profilo l'opzione di condividere i film visti e segna il film come visto in "La mia lista" → il numero non raddoppia per la stessa persona.
- A sceglie un film già visto in un'altra settimana → nota "Il club l'ha già visto".

## 5. Voti
- **Atteso:** si apre di default il film della serata in corso; "Apri i voti ✓" lo rende votabile.
- Un film di una serata passata, con la serata successiva già iniziata, sta in "🔒 Archivio": B lo vede in sola lettura, A (admin) può ancora modificare.
- Sposta la data della serata successiva e controlla che la chiusura si sposti con lei.
- **Controllo importante:** guarda i film vecchi del club reale: devono finire in archivio senza sorprese.

## 6. Telefoni
- Notifiche di "alt", "altno" e "moved" arrivano su Android e iPhone (app aggiunta alla Home). Se su iPhone non arrivano, le altre (film, data) arrivano?

## Se qualcosa va storto
- Worker: Cloudflare → Deployments → torna alla versione precedente.
- Regole: Firebase → Firestore → Regole → Cronologia → ripubblica la precedente.
- App: revert della PR #17 e nuova pubblicazione.

## Test automatici delle regole (da computer, con firebase-tools e Java)
`firebase emulators:exec --only firestore "node --test test/regole.test.mjs"`
Atteso: nessun test fallito (non sono mai stati eseguiti qui).
