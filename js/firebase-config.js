// Configurazione web di Firebase.
//
// Questi valori NON sono segreti: Firebase li progetta per stare nel codice che gira nel browser
// e chiunque apra la pagina li può leggere. La sicurezza la fanno le regole Firestore
// (firestore.rules) e Firebase Authentication, non il fatto di nascondere questa config.
// Per sicurezza in più: restringi la API key al dominio GitHub Pages da Google Cloud Console.
export const firebaseConfig = {
    apiKey: "AIzaSyDlqiJ-__vpWY6VmZ0zOteISSs9EeXQLVs",
    authDomain: "cineclub-basito.firebaseapp.com",
    projectId: "cineclub-basito",
    storageBucket: "cineclub-basito.firebasestorage.app",
    messagingSenderId: "316060227199",
    appId: "1:316060227199:web:ae7afcaf28bd373cf5514a"
};

// Email del super admin: vede e gestisce tutte le stanze. Conta solo quando è verificata.
// Deve coincidere con quella scritta in firestore.rules (funzione isSuperAdmin).
export const SUPER_ADMIN_EMAIL = "mattifabi@gmail.com";

// La prima stanza, creata quando l'app aveva un cineclub solo. Serve ai vecchi link d'invito
// (#invito=CODICE, senza stanza) e a recuperare i nomi scelti prima degli username unici.
export const LEGACY_ROOM_ID = "cineclub-basito";

// Indirizzo pubblico del servizio Cloudflare (worker/index.js), per esempio
// "https://cineclub.tuonome.workers.dev". Non è un segreto: il token TMDB resta su Cloudflare.
// Finché è vuoto la ricerca dei film è spenta e il titolo si scrive a mano, come prima.
export const WORKER_URL = "https://cineclubbasito.mattifabi.workers.dev";

// Chiave pubblica per le notifiche push (Firebase Console > Impostazioni progetto > Cloud Messaging >
// Certificati web push > "Coppia di chiavi"). Non è un segreto. Finché è vuota le notifiche sono spente.
export const VAPID_KEY = "BNrRZa4hvHEkHtEHtkSC4NjNdSflvekAmv1TBtWAPxsJYrkpbJQHAXng_WXfRDT6Gns6BlzqG_E4VtIU42x2Qvg";

// Solo per le prove in locale: aprendo l'app con ?emulatori nell'indirizzo si collega agli
// emulatori Firebase sul proprio computer invece che al progetto vero.
export const EMULATORS = new URLSearchParams(location.search).has("emulatori")
    ? { auth: "http://127.0.0.1:9099", firestoreHost: "127.0.0.1", firestorePort: 8080 }
    : null;
