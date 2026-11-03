# Shop Profit

SaaS de suivi de rentabilité multi-boutiques : connexion directe à **Shopify** (commandes, prix de vente, coût d'achat) et **Google Ads** (dépenses), plus saisie manuelle des autres dépenses du mois.

## Lancer

```bash
npm install
cp .env.example .env   # puis exporter les variables (ou utiliser `node --env-file=.env server.js`)
node --env-file=.env server.js   # http://localhost:3000
npm test
```

Sans aucune clé, clique sur **Boutique démo** pour voir l'app avec des données fictives. Node ≥ 22.13 (SQLite intégré, aucune dépendance native).

## Ce qui est automatique

| Donnée | Source |
|---|---|
| Commandes, CA HT, remboursements, annulations | Shopify Admin GraphQL |
| Prix de vente par produit | Shopify |
| Coût d'achat | Champ « Coût par article » de Shopify (surchargeable par SKU) |
| Dépenses Google Ads (jour par jour) | Google Ads API, lecture seule |
| Autres dépenses (Meta, TikTok, outils…) | Saisie manuelle par mois |

Synchro manuelle (bouton) + automatique toutes les 6 h.

**Profit = CA HT − coût produits − frais de paiement − livraison − pub − autres charges**
Ordre de priorité du coût produit : surcharge manuelle (SKU) > coût Shopify > « % de coût par défaut » des Réglages.
Frais de paiement et livraison sont des hypothèses par boutique (Réglages). Le ROAS seuil = CA / marge avant pub : en dessous, la pub te fait perdre de l'argent.

## Connexions

**Shopify** (par boutique) : Admin → Paramètres → Applications → Développer des applications → créer une app, droits `read_orders` (+ `read_all_orders` au-delà de 60 jours), `read_products`, `read_inventory`, puis coller le jeton `shpat_…` dans l'onglet Connexions.

**Google Ads** (configuration serveur, une fois) :
1. Jeton développeur Google Ads → `GOOGLE_ADS_DEVELOPER_TOKEN`
2. Google Cloud : identifiants OAuth « Application Web », URI de redirection `BASE_URL/api/google/callback` → `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
3. Dans l'app : saisir l'ID client Google Ads, puis « Se connecter à Google ».

Les versions d'API sont configurables (`SHOPIFY_API_VERSION`, `GOOGLE_ADS_API_VERSION`) car elles sont retirées périodiquement.

## Sécurité

Tokens chiffrés en base (AES-256-GCM, clé dérivée de `APP_SECRET`, obligatoire en production), mots de passe scrypt, cookie de session signé HttpOnly, écritures JSON uniquement, limitation des tentatives de login, domaine Shopify validé. Mets l'app derrière HTTPS (`BASE_URL=https://…`).

## Limites connues

- Les connexions Shopify/Google Ads n'ont pas pu être testées contre de vrais comptes (pas d'identifiants ici) ; la logique de calcul est testée, et le mode démo valide l'interface.
- Les dates des commandes sont en UTC (peut décaler une commande de fin de mois).
- Si tu saisis une dépense « Publicité » manuelle pour Google Ads alors qu'il est synchronisé, elle sera comptée en double.
