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

// Identificativo del cineclub su Firestore (documento rooms/{ROOM_ID}).
export const ROOM_ID = "cineclub-basito";

// Email dell'account Firebase che crea il cineclub al primo avvio e ne diventa admin.
// Deve coincidere con quella scritta in firestore.rules (funzione isBootstrapAdmin).
export const BOOTSTRAP_ADMIN_EMAIL = "iobasito@cineclub.local";
