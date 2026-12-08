# 🎬 Cineclub — Web App & PWA

Una web app leggera e installabile (Progressive Web App) pensata per organizzare le serate cinema settimanali tra amici, gestire i turni di proposta dei film in modo flessibile e votare i titoli visti con tanto di classifica finale.

---

## ✨ Funzionalità principali

- **Calendario settimanale a rotazione:** Gestione per settimane (anziché a giorno fisso) per adattarsi facilmente a chi lavora su turni.
- **Proposta film:** Chi è di turno inserisce il titolo proposto, eventuali note logistiche (giorno/ora della serata) e lo stato della visione.
- **Voti & Mini-gioco:** Dopo la visione, ogni partecipante seleziona il proprio nome, assegna un voto da `1` a `10` e può aggiungere un breve commento.
- **Classifica e statistiche automatiche:** Calcolo in tempo reale della media voti per film, podio dei migliori titoli e badge simpatici (es. *Critico Severo*, *Il Generoso*).
- **Installabile come app (PWA):** Aggiungibile alla schermata Home su Android (via Chrome) e iOS (via Safari) per un'esperienza a schermo intero.

---

## 🛠️ Stack & Architettura

- **Frontend:** Single-file app (`index.html`) realizzata con HTML5, CSS / Tailwind CSS e JavaScript vanilla (nessun bundler o build step richiesto).
- **Persistenza attuale:** `localStorage` del browser (salvataggio locale sul dispositivo).
- **Hosting:** Pensata per essere servita come sito statico su **GitHub Pages**.

---
