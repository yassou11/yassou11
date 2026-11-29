# Shop Profit

Suivi de rentabilité multi-boutiques : **Shopify** (ventes, remboursements, encaissements, coût d'achat) + **Google Ads** (dépenses, impressions, clics) + tes charges saisies à la main. Aucune donnée n'est imposée : tout démarre vide.

## Lancer

```bash
npm install
node server.js            # http://localhost:3000
# avec des clés Google : node --env-file=.env server.js   (modèle : .env.example)
npm test
```
Node ≥ 22.13 (SQLite intégré, aucune dépendance native). Le bouton « Essayer la démo » crée une boutique d'exemple, uniquement à ta demande.

## Utilisation

- **Période libre** : le calendrier en haut à droite permet de choisir des raccourcis (aujourd'hui, 7 jours, ce mois-ci…) ou une plage de jours à la main. Les variations affichées comparent avec la période précédente de même durée.
- **Plusieurs boutiques** : menu en haut à gauche, avec « ★ Toutes les boutiques » (total consolidé + comparatif).
- **Semaines** : récap lundi → dimanche, détail au survol ou au clic, export CSV pour garder une trace.
- **Suivi quotidien** : Adspend, Impressions, CPM, Clics, CTR, CPC, Sales #, Sales, Cash collected, CPA, P/L, R-ROI, C-ROI, Notes. Adspend/impressions/clics viennent de Google Ads ; sinon les cases sont éditables. Cash collected = encaissé − remboursé (Shopify). P/L = cash − adspend.
- **Récap** (base TTC) : Vente · Ads · Produit · Marge brut = Vente − Ads − Produit − charges fixes − frais de paiement · TVA = collectée (Vente × t/(1+t)) − déductible saisie · Impôt = IS × max(0, marge brut − TVA) · Marge net = marge brut − TVA − impôt, plus tous les ratios en % de la vente.
- **Aucun taux imposé** : frais de paiement, TVA, IS, coût produit par défaut valent 0 tant que tu ne les renseignes pas (Réglages). L'app te l'indique.
- **Charges** (Outils, Applications, autres, TVA déductible) : facultatives, récurrentes ou non, proratisées au nombre de jours de la période.
- **Coûts fournisseur en dollars** : Réglages → « Devise de tes coûts fournisseur » = Dollars US + taux (1 € = 1,15 $) ; tes coûts manuels et paliers saisis en $ sont convertis en €.
- **Coût produit** (ligne par ligne) : coût manuel (SKU) > **paliers par quantité** (onglet Produits : coût total pour 1, 2, 3… pièces, ex. 8,60 / 12,80 / 16,90 ; au-delà, coût moyen par pièce du dernier palier) > coût Shopify (« Coût par article ») > % par défaut des Réglages (ex. 33,33 pour une marge ×3).

## Connexions

**Shopify** (par boutique) : depuis 2026 les applis se créent dans le **Dev Dashboard** (dev.shopify.com) : Créer une appli → Version avec les droits `read_orders` (+ `read_all_orders` au-delà de 60 jours), `read_products`, `read_inventory` → Release → Install app sur ta boutique → Settings : copier **Client ID** et **Client secret** dans l'onglet Connexions. L'app échange ces identifiants contre un jeton de 24 h, renouvelé à chaque synchro (client credentials grant) ; ça ne marche que si l'appli et la boutique sont dans la même organisation du Dev Dashboard. L'ancien jeton `shpat_…` reste accepté pour les anciennes applis. Ces droits sont en lecture seule, garantis par Shopify.

**Google Ads, méthode simple : import d'un export (aucune connexion, aucun risque pour le compte)** : dans Google Ads, Campagnes → période voulue → Segmenter → Heure → Jour → colonnes Coût / Impr. / Clics → Télécharger en .csv, puis Connexions → « Google Ads · import d'un export ». Les exports français ou anglais (UTF-8 ou UTF-16 « Excel .csv »), les lignes de titre et de total, et le détail par campagne sont gérés. Un nouvel import remplace les jours déjà importés (rien n'est doublé). **Ce n'est pas automatique** : refais un export (par exemple les 7 derniers jours) quand tu veux mettre à jour.

**Google Ads, connexion automatique (avancé)** :
1. **Google Cloud** (console.cloud.google.com) : créer un projet, activer **Google Ads API**, configurer l'écran de consentement OAuth (type Externe, ton adresse en utilisateur test) puis créer un ID client OAuth « Application Web » avec l'URI de redirection `BASE_URL/api/google/callback` (en local : `http://localhost:3000/api/google/callback`). Passer l'appli en « Production » évite que la connexion expire au bout de 7 jours.
2. **Accès à l'API pour de vrais comptes** : Google fait évoluer ce mécanisme. D'après sa documentation (résumé de recherche, pages officielles non relues ici), l'accès « test » (comptes de test uniquement) est donné en activant l'API, puis un niveau « Explorer » / « Basic » se demande depuis la page *Vue d'ensemble* de l'API dans la console Cloud, et l'ancien jeton développeur du Centre API d'un compte manager serait supprimé. Lis ce que ta console affiche, c'est elle qui fait foi. Si ton compte te donne encore un jeton développeur, mets-le dans `GOOGLE_ADS_DEVELOPER_TOKEN` ; sinon laisse-le vide (il est facultatif).
3. Dans `.env` : `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET`, puis `node --env-file=.env server.js`.
4. Dans l'app (Connexions) : « Se connecter avec Google » → choix du compte publicitaire (les comptes manager sont déroulés en comptes enfants) → période d'historique → import. Ensuite synchro automatique (Google Ads toutes les 5 min).

**À savoir sur les droits Google Ads** : l'app n'envoie que des requêtes de lecture, mais Google ne propose pas de droit OAuth « lecture seule » : l'autorisation technique permet aussi d'écrire. Pour une garantie totale, connecte un utilisateur Google Ads ayant le rôle **« Lecture seule »** (Administration → Accès et sécurité).

Les versions d'API sont configurables (`SHOPIFY_API_VERSION`, `GOOGLE_ADS_API_VERSION`) car elles sont retirées périodiquement.

## Sécurité

Tokens chiffrés en base (AES-256-GCM, clé dérivée de `APP_SECRET`, obligatoire en production), mots de passe scrypt, cookie de session signé HttpOnly, écritures JSON uniquement, limitation des tentatives de connexion, domaine Shopify validé. Mets l'app derrière HTTPS en ligne (`BASE_URL=https://…`).

## Limites connues

- Les connexions réelles à Shopify et Google Ads n'ont pas pu être testées contre de vrais comptes ; le calcul est testé (`npm test`) et l'interface a été vérifiée dans un navigateur.
- Les dates des commandes sont en UTC (une commande de fin de journée peut basculer au jour suivant).
- Une pub saisie à la main pour un jour déjà rempli par Google Ads est refusée (pas de double compte) ; une charge « Publicité » mensuelle, elle, s'ajoute à Google Ads.
