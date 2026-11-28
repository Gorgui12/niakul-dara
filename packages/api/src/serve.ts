import { main } from "./main.js";

/** Démarrage non interactif (E2E, CI) : la configuration vient ENTIÈREMENT de l'environnement, rien n'est généré. */
await main(process.env);
