/* Configuration de la sauvegarde du jeu de cartes (connexion Discord via Supabase).
   Remplis ces deux valeurs avec celles de ton projet Supabase :
   Project Settings → API → "Project URL" et clé "anon public".
   La clé "anon" est faite pour être publique : ce sont les règles RLS
   (supabase/schema.sql) qui protègent les données de chaque joueur.
   Ne mets JAMAIS ici la clé "service_role" ni le secret Discord. */
window.AC_CONFIG = {
  supabaseUrl: "",      // ex. "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: ""   // ex. "eyJhbGciOi..."
};
