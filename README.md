# AVISMUR — front (PWA)

Application du SMUR d'Avignon, servies par GitHub Pages. Fonctionne hors ligne : les check-lists sont gardées sur l'appareil puis envoyées au retour du réseau.

- `checklists.js` : véhicules et questions de la check-list ambulancier. **C'est ce fichier qu'on modifie** pour ajouter un véhicule ou un élément à vérifier.
- `ambulancier.js` : écran de la check-list ambulancier (brouillon gardé sur l'appareil jusqu'à l'envoi).
- `parc.js` : tableau de bord du parc (ordinateur, écran ≥ 1100 px) : menu Véhicules > Check-list ambulancier → cases empilées à gauche, tableau de tous les éléments des check-lists du jour au centre ; tableau limité aux véhicules disponibles ; clic sur un véhicule → fiche en pavés sans défilement (check-lists, kilométrage, pleins, garage, carrosserie, nettoyages) ; clic sur un pavé → historique détaillé (check-lists jour par jour ou entre deux dates, kilomètres par jour/mois/année, pleins, garage, nettoyages), action `historiquePlage` du backend (Historique.gs).
- `inventaires.js` : inventaires emboîtés des IADE (voir plus bas). `lib/qrcode.js` : génération des QR codes (bibliothèque « qrcode-generator », licence MIT), utilisable hors ligne.
- `infos.js` : page d'accueil, mur d'informations et rappels, notifications push (voir plus bas).
- `app.js` : connexion, file d'attente hors ligne, envoi. Tant qu'il reste des enregistrements, l'envoi est réessayé tout seul (10 s, puis de plus en plus espacé jusqu'à 2 min) et au retour sur l'appli ; une requête sans réponse est abandonnée après 90 s pour ne pas bloquer les suivantes.
- `fraicheur.js` : une ancienne copie ne passe jamais pour à jour. Avec du réseau, l'écran attend la réponse du serveur (« Mise à jour des données… » ; après 10 s, un bouton affiche la copie datée) ; sans réseau, la copie s'affiche avec sa date. Aussi au réveil d'un appareil resté sur la page. Tout nouvel écran qui garde une copie sur l'appareil doit être ajouté à `sources` et `zones` (`Fraicheur.demarrer`, `app.js`).
- `simulation.js` : mode simulation (voir plus bas). Chargé juste après `config.js`.
- `sw.js` : service worker (hors ligne, réception et clic des notifications push).
- `config.js` : URL de l'Apps Script (dépôt `AVISMUR-backend`).

À chaque mise à jour : incrémenter les `?v=` dans `index.html` et `CACHE` dans `sw.js` (mêmes valeurs dans la liste `FICHIERS`).

## Navigation

Bandeau du haut, une fois connecté : nom prénom et fonction de l'agent, et le **menu burger** en haut à droite. La fonction vient du champ `fonction` renvoyé par le serveur (colonne « Fonction » de DB_SMUR) ; tant que le backend ne l'envoie pas, elle est déduite du rôle (Ambulancier, IADE, Encadrement, Administrateur). De même, `nom` et `prenom` sont utilisés s'ils sont renvoyés, sinon l'`identifiant`.

Menu (tiroir à droite, `<dialog id="menu">` dans `index.html`) : les titres de rubrique restent visibles et se déplient en accordéon (une seule rubrique ouverte à la fois ; à l'ouverture du menu, celle de la page en cours) :

- **Accueil** : mur d'informations et rappels (page d'arrivée après la connexion). La check-list du jour reste accessible par Véhicules > Check-list ambulancier, Inventaires > Check-list, ou les liens en bas du mur.
- **Véhicules** (ambulanciers, encadrement, admins) : Check-list ambulancier (tableau de bord du parc sur ordinateur), Commande d'oxygène *(à venir)*, Carburant, Carrosserie, Suivi mécanique. Carburant, Carrosserie et Suivi mécanique affichent les cases des véhicules ; toucher un véhicule ouvre directement l'écran du plein, de la vérification extérieure ou du passage au garage (`Ambulancier.choisirMode()`, `Actions.ouvrirAction()`).
- **Inventaires** (IADE, encadrement, admins) : Check-list (inventaires emboîtés), Suivi matériel, Stupéfiants (pas pour les étudiants), Stérilisation *(à venir)*.
- **Administration** (admins) : Configuration (véhicules et questions des check-lists), Base des articles, Types d'informations (mur d'accueil).
- **Mode simulation** et **Se déconnecter**, en bas du menu.

Chaque lien porte un `data-vue` ; la vue est ouverte par `ouvrirVue()` dans `app.js`. Une sous-rubrique pas encore développée porte la classe `a-venir` et `aria-disabled="true"` (étiquette « À venir ») : pour l'activer, lui donner un `data-vue` et gérer la vue dans `ouvrirVue()`.

Règle pour toute nouvelle fonctionnalité :
1. Lui créer une entrée dans la bonne rubrique du menu (ou une nouvelle rubrique `<section class="rubrique">`).
2. Ajouter au moins un lien depuis une fonctionnalité connexe, pour qu'on puisse y arriver sans passer par le menu.
3. Prévoir le retour : la vue doit permettre de revenir à « Aujourd'hui » ou à la vue d'origine.
4. Masquer l'entrée selon le rôle (l'IADE n'a pas de véhicule, la configuration est réservée aux admins).

Liens connexes à prévoir (fonctionnalités non encore développées) :

| Fonctionnalité | Liens depuis / vers |
|---|---|
| Fiche véhicule (tiroirs, sacs, carrosserie) | Véhicules ↔ Check-list du véhicule ; Matériel |
| Matériel et sacs (inventaire, péremptions, à récupérer) | Fiche véhicule ; Aujourd'hui (alerte de péremption) ; GeoTraceSMUR (localisation) |
| Carburant (plein, AdBlue, ticket) | Fiche véhicule ; compteur kilométrique de la check-list |
| Stupéfiants | Matériel ; Inventaires > Stupéfiants (accès restreint et journalisé) |
| Maintenance | Fiche véhicule ; Matériel ; Aujourd'hui (échéances) |
| Pilotage (cadre, chef d'unité) | Menu (rubrique à créer) ; historiques par véhicule et par agent |

## Stérilisation (`sterilisation.js`)

Menu > Suivi du matériel > Stérilisation, pour tous les agents (les autres entrées de Suivi du matériel restent masquées aux ambulanciers sans le droit MATERIEL) (IADE, élèves IADE, ambulanciers…). Suit les kits et plateaux stérilisés par la stérilisation centrale (ex. « SAMU- KIT ACCOUCHEMENT N°2 ») : **allers-retours** (kit utilisé, ouvert ou abîmé → « À envoyer » → « En stérilisation » → réceptionné stérile) et **péremptions** des kits rangés (✓ à jour, ⏳ dans les 14 jours, ⚠ périmé : symbole et texte, jamais la couleur seule). Un kit stérile périmé passe de lui-même dans « À envoyer ».

Réception : la caméra lit en même temps le **code-barres** de l'étiquette (Code 128 = N° d'emballage) et son **texte** (péremption, date de stérilisation, Id article, nom ; moteur `lib/ocr`). Les deux dates se contrôlent l'une l'autre (péremption = stérilisation + validité, 3 mois), ce qui corrige les confusions de lecture du gras de l'étiquette (1 lu 4, 0 lu 9). Tout est proposé dans une fenêtre modifiable (Annuler / Valider / Valider et scanner le suivant). Sur ordinateur : douchette pour le code-barres, dates écrites à la main. Le kit est identifié par son **Id article** (il ne change pas d'un cycle à l'autre) ; le N° d'emballage change à chaque stérilisation. « ▥ Scanner » retrouve un kit par son étiquette. Fiche d'un kit : utilisé / à envoyer, déplacer, envoyer, réceptionner, historique ; modifier ou supprimer (droit INVENTAIRES).

Hors ligne : kits gardés sur l'appareil, opérations envoyées par la file d'attente (`enregistrerSterilisation`) et appliquées tout de suite à l'affichage. Emplacements et délai d'alerte : `Sterilisation.gs` du backend.

## Stupéfiants (`stupefiants.js`)

Menu > Inventaires > Stupéfiants, pour les IADE, médecins, internes, encadrement et administrateurs (jamais les ambulanciers ni les étudiants, contrôlé aussi par le serveur). Reprend la fiche papier « Traçabilité des produits stupéfiants » : pour chaque produit, l'agent saisit les unités **pleines** du coffre et les **identifiées** (consommées, tracées sur papier) ; les **manquantes** se calculent (dotation du coffre − pleines − identifiées) et tout écart est signalé (symbole et texte, pas seulement la couleur). Puis les contrôles (plein fait, stock conforme à la dotation, relevé nominatif conforme, tampon du service, clé IADE, clé du PSM) et la **signature au doigt** (toile, image PNG envoyée avec la vérification). Tout est obligatoire ; les éléments manquants sont entourés en rouge.

Hors ligne : produits et historique gardés sur l'appareil, saisie en brouillon (par agent et par jour, jamais pré-remplie), envoi par la file d'attente. La signature n'est jamais gardée en brouillon, et la saisie est oubliée à la déconnexion. Onglet **Fiche de la semaine** : reprend la mise en page de la fiche papier (en-tête voie orale / injectable, stock service et stock coffre, puis un bloc par jour : pleines, nom et identifiées, manquantes, relevé nominatif, signature, plein fait, stock conforme, clés, tampon), avec navigation de semaine en semaine et « Imprimer / PDF ». La fiche est un seul dessin SVG au format A4 (`dessinerFiche()`), identique à l'écran et à l'impression, toujours sur une page. Le plein est informatif : « non » ne rend pas le coffre non conforme. Un coffre non conforme envoie une notification (lien `#stupefiants`) aux IADE et à l'encadrement. Produits et dotations : `Stupefiants.gs` du backend.

Menu : la ligne « Stupéfiants » montre le contrôle du jour (`etatDuJour()`) avec l'heure et le nom : verte avec une coche si le coffre est conforme, rouge avec une croix sinon. Neutre tant qu'aucun contrôle du jour n'est reçu par le serveur (pas encore fait, en attente d'envoi, ou inconnu hors ligne).

## Mode simulation (`simulation.js`)

Menu > « Mode simulation », tout en bas (sous « Se déconnecter ») : ouvert à tous, sauf si le super utilisateur (administrateur principal) décoche « Proposé à tous les agents » juste dessous. L'agent part d'une journée vierge et peut tout faire (check-lists, inventaires, pleins, fiche régulation, informations…) sans rien enregistrer pour de vrai. Seuls les agents eux aussi en simulation voient ces saisies ; en quittant le mode, tout ce que l'agent a fait est effacé. Le paramétrage (véhicules, inventaires, articles, matériel) reste réel. Détail côté serveur : README du backend, `Simulation.gs`.

- Tant que le mode est actif : toute l'appli passe dans les tons ambre (variables CSS redéfinies sur `body.mode-simulation`) et un bandeau flottant « MODE SIMULATION » reste en haut de l'écran, avec « Quitter » et les autres agents en simulation.
- En entrant, l'agent choisit **simulation d'utilisation** (paramétrage réel et conservé) ou **simulation totale** (proposée seulement à qui a des droits d'administration : paramétrage simulé, rien n'est conservé ; bandeau « MODE SIMULATION TOTALE »).
- Chaque requête porte `simulation: true` et `simulationMode: 'usage' | 'totale'` (`requete()` dans `app.js`). En simulation totale, la configuration et les modifications d'inventaires en attente sur l'appareil (`avismur_config`, `avismur_inv_modifs`) sont elles aussi mises à part.
- Stockage de l'appareil : en simulation, les clés de l'appli (`avismur_…`) sont lues et écrites sous `avismur_sim__avismur_…` (y compris la file d'attente et les brouillons), effacées à l'entrée et à la sortie. Les clés communes (connexion, réglages de l'appareil, paramétrage en attente) sont listées dans `PARTAGEES` : **toute nouvelle clé de préférence d'affichage doit y être ajoutée**, sinon elle est mise à part en simulation.
- Activation seulement en ligne, une fois partis les enregistrements réels en attente. Arrêt automatique le lendemain, à la déconnexion, ou si un autre agent se connecte sur l'appareil.

## Écrans d'administration : rangement commun

Tous les écrans d'administration suivent les mêmes règles (classes CSS communes `onglets-page`, `barre-enregistrer`, `adm-entete`, `adm-recherche`) :

- **En-tête** : titre, puis les actions principales alignées à droite (« + Nouveau », actualiser…).
- **Recherche toujours visible**, filtres secondaires repliés derrière un bouton « Filtres (n) » qui indique le nombre de filtres actifs (Suivi du matériel, Base des articles).
- **Compteurs par localisation** (haut du suivi du matériel) : dans les locaux, au biomédical, en SAV (fournisseur, constructeur, maison mère), égarés / oubliés dans un service, et ailleurs (hôpital, prêtés). Un compteur à zéro est masqué, dans les deux rangées. Déduits des saisies existantes (localisation, à récupérer, départs), même hors ligne ; un appareil ne compte qu'une fois ; un appui filtre la liste.
- **Pastilles modifiables** (liste du suivi du matériel) : un appui sur le statut (droit MATERIEL) ou sur la localisation ouvre les choix, un second appui enregistre, même hors ligne. « Dans les locaux » retire aussi « À récupérer ».
- **Envoyer au biomed** (icône roue dentée avec flèche de la liste, tous les agents) : motif (réparation, maintenance, contrôle), étape de départ (à amener, envoyé, à récupérer) et publication sur le mur. Départ en cours : l'icône reste allumée et ouvre le suivi, avec le bouton de l'étape suivante.
- **Une ligne par élément**, détail déplié au toucher (véhicules et questions de la Configuration, sous-inventaires, fiches).
- **Actions sensibles à part** : suppression, réinitialisation, déconnexion… dans une zone séparée ou repliée (« Autres actions », « Avancé »).
- **Onglets** quand un écran a plusieurs parties : Gestion des inventaires (Contenu, Réglages, Étiquette, Exemplaires), Configuration (Véhicules, Par véhicule, Check-lists).
- **Enregistrement explicite** (Configuration) : une barre collée en bas apparaît dès qu'il y a une modification, avec « Annuler » et « Enregistrer ».

## Mon compte (menu, sous Accueil)

Pour tous les agents (`profil.js`, backend `Profil.gs`) : changer son mot de passe, son numéro de portable (confirmé par un code SMS), son adresse mail, choisir de partager son numéro avec les autres utilisateurs (annuaire du personnel) et avec l'application (SMS d'alerte ou de rappel), activer ou désactiver les notifications push sur l'appareil et retirer un ancien appareil.

Hors ligne : le profil connu est affiché ; le mail et les choix de partage partent dans la file d'attente, le téléphone et le mot de passe nécessitent le réseau. « Désactiver » les notifications est mémorisé sur l'appareil : elles ne se réactivent pas seules à la connexion suivante.

## Annuaire du personnel (menu, sous Mon compte)

`annuaire.js`, backend `Annuaire.gs`. Recherche par nom, fonction ou numéro, filtres par métier, case « Seulement avec numéro ». Un numéro n'apparaît que si son titulaire l'a choisi dans Mon compte ; trois icônes (appel, SMS, WhatsApp) sont proposées uniquement si le numéro est partagé, et une icône cloche (notification) si l'agent a activé les notifications push : elle ouvre la saisie d'un message libre (`messages.js`, backend `Messages.gs`), envoyé en notification (vide : notification test). Le destinataire confirme (« Bien reçu ») ou répond, depuis la notification ou la clochette ; l'expéditeur en est notifié et voit l'état dans la clochette (7 jours). Chacun peut supprimer ses messages (✕ dans la clochette, « Supprimer ce message », ou tous les confirmés d'un coup), pour lui seulement ; un message reçu doit d'abord être confirmé. Hors ligne, messages, réponses et accusés partent au retour du réseau ; entre 22 h et 8 h, un avertissement indique le jour où elle sera distribuée (à partir de 8 h). L'agent qui ne partage pas son numéro voit un lien vers Mon compte. Hors ligne : dernière liste reçue, effacée de l'appareil à la déconnexion.

Chaque lien du menu a une icône (`.tiroir-icone`, SVG en ligne dans `index.html`), à prévoir pour toute nouvelle entrée.

## Mur d'informations (page d'accueil)

Chaque agent peut publier une information, une alerte ou un rappel (bouton « Nouvelle information ») :

- **Type** : Consigne, Véhicule, Panne, Accident, Matériel à rendre, Matériel à récupérer, Information… Liste gérée par les administrateurs (menu Administration > Types d'informations : nom, pictogramme, ordre, importance proposée par défaut, archivage). Un type déjà utilisé n'est jamais supprimé, il est archivé.
- **Importance**, avec un code couleur : **urgente** (rouge, en tête du mur, notification qui reste affichée), **importante** (orange), **normale** (bleu). Proposée selon le type, modifiable.
- **Période** : début (aujourd'hui par défaut), fin facultative (sans fin, l'information reste jusqu'à ce que quelqu'un y mette fin). Raccourcis « Aujourd'hui seulement », « Une semaine », « Sans date de fin ».
- **Destinataires** : Ambulanciers, IADE, Encadrement (tous cochés par défaut).

Classement : **Urgent**, puis **En cours** (importantes d'abord, puis celles dont c'est le dernier jour, puis les plus récentes), **À venir** (par date de début), **Terminées cette semaine** (repliées). Filtres : « Pour moi » (selon le métier de l'agent ; « Tout le service » par défaut pour l'encadrement) et par type.

**Mettre fin** : tout le monde peut mettre fin à une information jugée obsolète (« Clôturer », avec confirmation) ; le nom de la personne est noté.

**Commentaires** : l'auteur d'un commentaire peut en corriger le texte (« Modifier » ; la mention « (modifié) » s'affiche ensuite, sans nouvelle notification) ou le retirer. Le droit COMMUNICATION permet de retirer ceux des autres, pas de les modifier. Fonctionne aussi hors ligne, même sur un commentaire pas encore envoyé.

**Miniature** : encadré replié, la première photo jointe s'affiche en petit (« +2 » s'il y en a d'autres). Réduite et gardée sur l'appareil (40 au plus), effacée à la déconnexion.

**N° biomed** : une information liée à un appareil affiche sous son titre, en petit et en italique, le n° biomed complet (même encadré replié, même hors ligne). Il vient de la fiche de l'appareil, sinon de la ligne « N° biomed : … » du texte ; rien si l'appareil n'en a pas.

**Départs et retours** (`departs.js`) : appareil envoyé au biomédical (ou ailleurs), véhicule au garage. Même cycle : à amener → parti → revenu, ou annulé (tout agent, motif obligatoire).

- Le dossier s'ouvre avec le signalement, l'envoi en maintenance ou le passage au garage, même si aucune information n'est publiée. Un seul départ en cours par appareil ou véhicule.
- L'information publiée porte le bouton de l'étape suivante. « Clôturer » n'apparaît pas tant que ce n'est pas revenu ; l'information se clôt au retour. Retour prévu dépassé : pastille « Retour en retard ».
- Appareil : étape facultative « à récupérer » entre « parti » et « revenu » (prêt, à aller chercher). Serveur : `Departs.gs` à jour nécessaire.
- « À amener plus tard » : date de départ facultative, affichée partout avec l'étape ; date passée sans départ : « Date de départ dépassée ». « Changer la date » (ou « Ajouter une date ») la déplace sans annuler le départ ; l'ancienne reste dans l'historique.
- Icône de statut en tête de l'encadré, même replié : horloge (à amener), flèche (parti), flèche de retour (à récupérer), coche (revenu), croix (annulé), point d'exclamation (date dépassée). Aussi pour la stérilisation et les commandes suivies.
- Véhicule : l'appli demande toujours avant de changer la disponibilité.
- Véhicule remis disponible, ou appareil remis en service depuis un autre écran : l'appli propose d'enregistrer le retour.
- Les étapes et les commentaires du mur restent visibles dans l'historique du véhicule et la main courante de l'appareil, sous l'entrée d'origine. 

**Panne et appareil** : quand on publie une panne, l'appareil est proposé d'après le titre (« Touch 7 N°3 »), ou cherché par nom, n° interne ou n° biomed. Jamais choisi d'office, et facultatif. S'il est choisi, la panne est notée dans sa main courante (`signalerMateriel`) et l'information y est rattachée ; « À amener au service biomédical » le passe « En panne » et ouvre son départ. Une panne publiée sans appareil porte le bouton « Rattacher à un appareil » (action `rattacherInfo`, `Infos.gs` à jour nécessaire). Hors ligne compris : tout passe par la file d'attente.

**Hors ligne** : le dernier mur reçu est gardé sur l'appareil ; une publication ou une fin passe par la file d'attente (« En attente d'envoi » sur la carte). Une publication pas encore envoyée peut être annulée.

### Notifications push

Chaque publication est notifiée aux appareils des destinataires (pas à l'auteur). Un rappel dont la période commence plus tard est notifié le jour du début, vers 7 h. Toucher la notification ouvre l'appli sur l'information (lien `…/#info=<id>`).

- L'agent active les notifications une fois par appareil (encart « Recevez les alertes sur cet appareil » en haut du mur). L'appareil se réabonne ensuite seul à chaque ouverture ; la déconnexion le désabonne.
- **Android** (Chrome) et ordinateur : fonctionne dans le navigateur ou l'appli installée.
- **iPhone** (iOS 16.4 ou plus) : uniquement avec l'appli installée sur l'écran d'accueil (Partager > Sur l'écran d'accueil) ; l'encart l'explique.
- Notifications bloquées : l'encart indique de les autoriser dans les réglages du navigateur.

Standard Web Push, sans Firebase ni serveur supplémentaire : l'envoi est fait par l'Apps Script (Push.gs).

## Inventaires emboîtés (IADE)

Un inventaire est un arbre de contenants : sac > sacoche > pochette, intercalaire, tiroir… Chaque contenant a :

- une **photo** qui sert de plan, avec un **point numéroté** par sous-inventaire (toucher le point ouvre le sous-inventaire ; il passe au vert avec un ✓ une fois vérifié) ;
- une **liste d'articles à cocher**, une ligne par article, avec « Tout cocher » et la **quantité** dans un champ numérique, préremplie avec la quantité attendue (une quantité inférieure est notée manquante, ex. « Seringue (4/6) ») ;
- des **séparations** pour regrouper la liste (ex. « Seringues », « Cathéters ») : bouton « Ajouter une séparation », ou ligne commençant par `#` dans la saisie des articles. Chaque section a son bouton « Tout cocher » ; celui de l'en-tête coche toutes les sections d'un coup ;
- des **dates de péremption**, masquées par défaut : le bouton « Péremptions » les affiche, et un repère (⏳ bientôt, ! périmé, ? date à saisir) signale les articles concernés même quand elles sont masquées. Saisie au clavier numérique : `0327` → 03/2027, `15032027` → 15/03/2027 ;
- des **flacons ouverts**, pour les articles réglés « Flacon ouvrable » dans la base : « Flacon ouvert ? » demande la date inscrite sur le flacon ; « Pas de date inscrite » fait partir la durée du jour du constat. À l'échéance (1 mois, par exemple), l'article est signalé en rouge comme un périmé (orange une semaine avant) dans la check-list, les gommettes, le tableau de bord, l'accueil des inventaires et Péremptions › Flacons ouverts. « Flacon changé » remet à zéro. Un flacon suivi par article et par contenant ; enregistré tout de suite, hors ligne compris (envoyé au retour du réseau) ;
- une case **« Contenant scellable »** (Gestion des inventaires) pour les contenants fermés par un scellé (plomb) une fois vérifiés ; ils portent l'étiquette « Scellable » ;
- un **lien direct** `…/AVISMUR/#inv=<id>`, porté par son **QR code** et sa **puce NFC**. L'id ne change jamais : l'étiquette reste valable si le contenant est renommé.

**Pharmacie** (péremptions seules) : pas de case à cocher, les quantités sont indicatives et rien n'est noté manquant (les contrôles et les « mois restants » restent demandés). Les gommettes prennent la couleur du cas le plus urgent, sous-contenants compris : rouge (périmé), orange (proche), gris (date à saisir), vert sinon.

**Vérifier** : ouvrir l'inventaire (liste, point sur la photo, QR code, puce NFC ou recherche), cocher, « Valider cet inventaire ». Chaque niveau se valide séparément ; l'état du jour remonte aux niveaux supérieurs (« 2 sur 3 vérifiés »). Un article non coché est noté manquant et rappelé le lendemain. Les péremptions dépassées ou proches (délai réglable, 30 jours par défaut) sont listées sur la page d'accueil des inventaires.

**Base des articles** : chaque article est décrit une seule fois (dénomination, catégorie Médicament / DM / Magasin / Kit / Matériel / Autre, réf. interne, réf. fournisseur, consommable, périssable, flacon ouvrable avec sa durée après ouverture, dotation hors stock). En ajoutant un article à un inventaire, on le cherche dans la base par son nom ou sa référence ; s'il n'y est pas, « Créer … dans la base » ouvre sa fiche, puis l'ajoute. La péremption est suivie pour les articles « périssables ». Page « Base des articles » (menu) : recherche, filtre par catégorie, modification des fiches, inventaires où chaque article est utilisé, archivage. Lecture seule pour les agents, modification par les administrateurs. Un article ajouté avant la base apparaît « Pas dans la base des articles » avec un bouton « Rattacher ».

**Créer et modifier** (administrateurs) : menu > Administration > **Gestion des inventaires**. On reste dans ce mode en naviguant (y compris après un rechargement de la page) ; un bandeau d'une ligne le rappelle, avec « Vérifier ce contenant › » pour passer en check-list sur le même contenant.

- **Page d'accueil de la gestion** : loupe (recherche) et **＋** (nouveau contenant : il s'ouvre sur ses Réglages pour choisir sa catégorie), puis Contenants primaires, Inventaires types, À classer, et un encadré **Outils** (imprimer des étiquettes QR, base des articles, délai d'alerte de péremption). L'outil « Développement » est replié en bas.
- **Page d'un contenant, en onglets** (dans la barre collée en haut, sous le nom et des pastilles d'état : catégorie, inventaire type, exemplaire, scellable, scan en vrac, traceur, véhicule) :
  - **Contenu** (ouvert par défaut) : photo(s) et gommettes, sous-inventaires, articles et contrôles. Chaque sous-inventaire n'affiche que sa carte ; « 📍 Placer sur la photo » tant qu'il n'a pas de gommette, et **Options ▾** pour le reste (Immobile / Mobile, scellable, déplacer ou retirer le point, texte et taille de la gommette). Un article tient sur deux lignes au téléphone (nom, puis quantité = / ≥ et Facultatif), une sur ordinateur ; le commentaire s'ajoute par « 💬 Ajouter un commentaire ».
  - **Réglages** : Identité (nom, catégorie, véhicule, vignette), Vérification (scellable, inventaire libre, check-list ambulancier, traceur), Série (case « Inventaire type ») et Actions (dupliquer, liste papier, supprimer, à part).
  - **Étiquette** : aperçu du QR code, impression, aperçu taille réelle, puce NFC ; format, couleur et lignes libres repliés.
  - **Exemplaires** (dans un inventaire type) : répercuter, imprimer les étiquettes des exemplaires, en créer.

  On arrive toujours sur « Contenu » en changeant de contenant. Pour réorganiser, attraper la poignée ⠿ d'un article, d'une séparation ou d'un sous-inventaire et la glisser (souris ou doigt ; au clavier : flèches haut et bas sur la poignée).

**Hors ligne** : la structure et le dernier état connu sont gardés sur l'appareil (`localStorage`), les photos dans IndexedDB (téléchargées à la première ouverture en ligne). Une vérification validée hors ligne part par la file d'attente au retour du réseau ; les modifications d'un administrateur aussi.

Backend : `Inventaires.gs` (dépôt `AVISMUR-backend`). Tant qu'il n'est pas installé, l'appli l'indique et garde les modifications sur l'appareil.

### Inventaires types (sacs identiques)

Case **« Inventaire type »** (mode Modifier, sur un inventaire de premier niveau) : l'inventaire devient le modèle d'une série de contenants identiques, par exemple les 7 sacs d'intervention. Il ne se vérifie pas et n'est visible que des administrateurs (section « Inventaires types »).

- **Créer des exemplaires** : en bas du bloc « Inventaire type », nombre puis « Créer ». Chaque exemplaire est une copie complète (photos, points, sous-inventaires, articles), avec son propre nom, son QR code et ses vérifications.
- **Répercuter** : après avoir modifié le type (ou un de ses sous-inventaires), « Répercuter sur les exemplaires cochés ». Rien ne part tout seul.
- **Personnaliser un sac** : on modifie l'exemplaire directement (quantité, article ajouté ou retiré, photo…). Cela ne touche pas les autres sacs, et la répercussion conserve ces personnalisations : un champ modifié dans le sac garde sa valeur ; ce qui n'a pas été modifié suit le type. En gestion des inventaires, un exemplaire indique ce qui est personnalisé, avec « Revenir au modèle ».
- **Gommettes** : répercutées une par une. Celle d'un sous-inventaire présent dans le véhicule ou le sac mais absente de sa photo est toujours posée ; celle qui a été déplacée ou renommée sur place est gardée, sauf si l'on choisit de l'écraser.
- **Photo introuvable** : si une photo prise sur un appareil y a disparu avant l'envoi, seul son contenant reste à envoyer. La ligne de synchronisation propose de prendre la version du serveur ou d'envoyer celle de l'appareil avec la photo du serveur.
- **Désactiver** : onglet Réglages › Actions, quand un inventaire type (ou un seul exemplaire mobile) n'est plus dans les locaux. Lui et ses exemplaires disparaissent des check-lists, du tableau de bord, des péremptions, des étiquettes et des choix proposés ; rien n'est supprimé. Un emplacement qui n'attendait que ce type disparaît aussi. Les exemplaires quittent leur emplacement ; un mobile d'un autre type rangé dedans reste actif, « à retrouver ». L'étiquette d'un contenant désactivé s'ouvre en consultation. « Réactiver » : même endroit, ou « Contenants désactivés » en bas de la gestion. Donnée : `inactif` ({ le, par }) sur le contenant désactivé seulement.

Données : un contenant d'exemplaire porte `source` (le contenant du type qu'il copie) et `base` (l'état du type lors de la dernière répercussion), dans la colonne « données » de l'onglet `Inventaires`.

**Photos des articles** : chaque fiche de la base peut avoir une photo (fiche > Photo). Dans la liste à cocher, une vignette apparaît devant l'article ; la toucher affiche la photo en grand et les informations de la fiche.

**Listing Word** : en gestion des inventaires, « Exporter en Word » (à côté de « Imprimer la liste papier ») produit un .docx éditable d'un contenant et de tout ce qu'il contient, sur le modèle institutionnel du CH d'Avignon (en-tête, styles, pied de page). Chaque sous-inventaire de niveau 1 commence sur une nouvelle page ; les sous-inventaires suivants sont des lignes de tableau (nom à gauche, articles cochés à droite). Un emplacement vide reprend le contenu de son inventaire type. Le modèle n'est pas dans ce dépôt public : il est servi par le backend (`ModeleWord.gs`, action `lireModeleWord`) puis gardé sur l'appareil pour le hors ligne. Code : `lib/listing-word.js` (+ `lib/jszip.min.js`), chargés à la demande et mis en cache. La référence interne attribuée par le service qualité (`refDoc`) se saisit dans l'onglet Réglages ou dans la fenêtre d'export ; celle d'un inventaire type vaut pour ses exemplaires, et à défaut l'en-tête porte « INV-<nom> ». Titre, version et date se modifient ensuite dans Word.

### Catégories de contenants et accès

En gestion des inventaires, chaque contenant a une **catégorie** : **Primaire** (véhicule, réserve), **Immobile** (tiroir, placard : ne change pas de place) ou **Mobile** (sac, sacoche, ampoulier : peut changer de véhicule). La page des inventaires ne montre que les **contenants primaires** ; les inventaires de premier niveau sans catégorie apparaissent aux administrateurs dans « À classer ».

Tous les autres s'atteignent depuis leur contenant, par leur **QR code** ou leur **puce NFC** (pastilles en bas de l'écran sur téléphone, pictogrammes à côté de la loupe sur ordinateur), ou par la **loupe** en haut de la page : elle déplie la recherche par le nom (sur le nom du contenant seulement : « sac rouge » trouve les sacs rouges, pas leurs sous-inventaires). Sur les autres appareils, l'appareil photo du téléphone lit le QR code et ouvre directement l'inventaire.

**Recherche par le nom et contenant primaire** : le nom ne dit pas où l'on est. La recherche demande d'abord « Vous êtes dans : » (un des contenants primaires). Les inventaires de ce contenant s'ouvrent pour être vérifiés ; ceux d'ailleurs, ou tous si aucun n'est choisi, s'ouvrent en **consultation seule** (contenu et péremptions, sans case à cocher ni « Valider »). En consultation, la bande du haut propose « Je suis dans F21 » pour passer en vérification. Une étiquette QR ou NFC, lue sur place, ouvre toujours l'inventaire pour le vérifier.

### Navigation sur téléphone

- **Barre du haut**, toujours visible : le **contenant primaire** dans lequel on se trouve (bande bleue ; orange « Consultation seule » après une recherche sans contenant primaire), puis la **flèche retour** et le nom du niveau affiché. Le chemin complet (« Inventaires › F21 › B › … ») n'est plus affiché.
- **Flèche retour** : un appui remonte d'un étage ; un **appui long** (ou clic droit) ouvre « Remonter à… » pour choisir l'étage (jusqu'au contenant primaire et à la page des inventaires). Une astuce le rappelle la première fois.
- **Barre du bas** d'un inventaire à cocher : **Valider** toujours visible, entre les pictogrammes QR code et NFC ; les messages (manquants à confirmer, date non reconnue) s'affichent juste au-dessus.
- En check-list, un **emplacement** n'apparaît pas comme un niveau : on voit directement le contenant qui l'occupe (ex. « Sac ROUGE première intention n°1 » sous « B », sans la ligne « Sac ROUGE première intention » de l'inventaire type) ; la flèche retour le saute aussi.

### Tableau de bord des contenants

Menu > Inventaires > Tableau de bord. Un contenant primaire à la fois (onglets en haut). Chaque contenant est une **tuile colorée** selon son état (vert : vérifié, orange : à vérifier ou en cours, rouge : anomalie ou périmé, gris : rien à cocher, pointillés : emplacement à identifier), avec son nom (en gras : matériel biomédical) et des **pictogrammes** : vérifié, à vérifier, avancement (2/5), anomalie, périmé, bientôt périmé, date à saisir, batterie (niveau le plus faible relevé), branché / non branché (contrôle Oui / Non dont le nom parle de secteur, de charge ou de branchement), scellé, emplacement à identifier. Les tuiles sont côte à côte, autant par ligne que la largeur le permet (2 sur téléphone, davantage sur ordinateur) ; un contenant qui en contient d'autres occupe toute la ligne et montre ses sous-inventaires en tuiles. **Toucher une tuile** ouvre le détail (manquants, péremptions, appareils, contrôles) et « Ouvrir l'inventaire ». Légende dépliable en haut.

### Plusieurs vues d'un contenant primaire

Un contenant **primaire** (pièce, cellule sanitaire…) peut avoir plusieurs photos, sous plusieurs angles. En gestion des inventaires, « **＋ Vue** » ajoute une vue ; chaque vue a un nom (ex. « Côté gauche »), sa photo et ses propres gommettes. Un sous-inventaire peut être placé sur plusieurs vues (« aussi sur : … »). En check-list, les vues s'affichent en onglets au-dessus de la photo, avec le nombre de gommettes de chacune.

**Redresser une photo** : dans l'outil « Recadrer et redresser » (ouvert après chaque photo, ou avec « ✂ Recadrer »), le curseur incline la photo de -45° à +45°, par demi-degré avec − et +. Toucher la valeur revient à 0°. Les gommettes et les flèches déjà posées suivent la photo.

**Vue immersive** : « ＋ 🌐 Vue immersive » (ou la case « Vue immersive » d'une vue existante) transforme une vue en panorama que l'on fait pivoter du doigt. Le panorama se prend avec l'appareil photo du téléphone (mode « Panorama » ou « Photo Sphere »), debout au centre de la pièce, puis se choisit avec « Choisir le panorama » ; il est réduit à 4096 px de large au plus, sans recadrage. Si le panorama ne fait pas le tour complet, régler « Angle couvert par le panorama ». Les gommettes et les flèches se placent comme sur une photo (toucher l'endroit) ; pour déplacer une gommette : appui long, puis toucher le nouvel endroit. **Angle de départ** : en gestion, faire pivoter et zoomer la vue comme elle doit s'ouvrir, puis « 📍 Démarrer la vue ici » (« Revenir au milieu de l'image » l'annule) ; il est suivi par les exemplaires d'un inventaire type. Les vues classiques restent disponibles à côté (tiroirs, compartiments). L'afficheur (Pannellum, licence MIT, `lib/pannellum.*`) est gardé en cache pour fonctionner hors ligne.

### Contenant mobile dans un autre (ex. ampoulier dans un sac)

En check-list, ouvrir un contenant **mobile** depuis son contenant (gommette ou liste) affiche d'abord « **Quel … se trouve ici ?** » : l'agent identifie celui qui est réellement là (QR code, puce NFC ou liste ; ceux du même type sont proposés d'emblée). Puis l'inventaire continue sur ce contenant, avec ses propres articles et péremptions.

- **Ce n'est pas celui prévu** : le contenant identifié prend la place (gommette comprise) et quitte son ancien contenant, où sa gommette reste comme **place libre**. Celui qui était prévu est **désaffecté** : il n'est plus rangé nulle part.
- **À retrouver** : tant qu'un contenant est désaffecté (perte possible), un encadré rouge « contenant mobile à retrouver » s'affiche en tête de la page des inventaires, avec où il était, depuis quand et qui l'a constaté.
- **Prévenir l'équipe** : « Publier une alerte sur le mur » (dans l'encadré ou sur la page du contenant) ouvre le formulaire du mur d'accueil pré-rempli (type « Matériel à récupérer », importance « Importante », titre et détails) ; l'agent ajoute son commentaire libre avant de publier.
- **Le retrouver** : il est réaffecté dès qu'on l'identifie à une place prévue lors d'une vérification (les désaffectés sont proposés d'emblée). Le bouton « ＋ Un contenant mobile se trouve ici » a été retiré de la check-list : le rangement ailleurs relève des administrateurs.

Fonctionne hors ligne (file d'attente) ; chaque mouvement est noté dans l'onglet `Mouvements`. En gestion des inventaires, pas d'identification : on modifie la structure.

### Emplacements (ex. un « Ampoulier A » attendu dans chaque sac)

En gestion des inventaires, dans un contenant (souvent un inventaire type de sac) : « + » puis « **Ou ajouter un emplacement pour un contenant mobile** » et choisir l'inventaire type attendu (ex. Ampoulier A). L'emplacement apparaît comme un sous-inventaire (étiquette « Emplacement »), avec sa gommette ; il est recopié dans les exemplaires du sac.

En check-list, l'emplacement affiche l'exemplaire qui l'occupe (« ↳ Ampoulier A n°3 ») ou « à identifier » (compté dans l'avancement du sac). Le toucher demande « Quel « Ampoulier A » se trouve ici ? » : seuls les exemplaires de ce type sont proposés et acceptés (QR code, NFC ou liste). L'exemplaire identifié est rangé dans l'emplacement et son inventaire s'ouvre. Si un autre exemplaire occupait l'emplacement, il est désaffecté (à retrouver), comme pour tout contenant mobile.

Emplacement acceptant plusieurs inventaires types (ex. scope/défibrillateur) : l'agent touche d'abord, sur photo, le modèle présent. La photo affichée est la vignette de l'inventaire type, à défaut sa photo d'inventaire. Un inventaire type sans aucun exemplaire (configuration pas utilisée en ce moment, ex. Tempus Pro standard) n'est pas proposé ; il réapparaît dès qu'un exemplaire lui est rattaché.

**Nom de l'emplacement.** À sa création, l'emplacement prend le nom du premier modèle choisi. Dès qu'il en accepte plusieurs, Réglages le signale et propose de le renommer avec un terme générique (ex. « Scope/défibrillateur ») : c'est ce nom que voit l'agent (« Quel « Scope/défibrillateur » se trouve ici ? »). Dans un inventaire type, répercuter ensuite sur les exemplaires.

**Appareil fixé dans son contenant (Schiller, LifePak).** À l'identification, l'agent peut scanner l'étiquette biomed de l'appareil (code-barres ou QR), lire sa puce MySMUR ou taper / doucher son n° biomed ou de série : l'appli ouvre le contenant lié à cet appareil, sans passer par le choix sur photo. Lien reconnu : le contenant porte un contrôle « Matériel attendu » avec le n° de cet appareil ; à défaut, le nom du contenant contient le n° interne SMUR (« Schiller 1 ») et le modèle de l'appareil se retrouve dans le nom du contenant ou de son inventaire type (« Schiller T7 »). Si aucun contenant ne correspond (ou plusieurs), l'appli le dit et l'agent choisit dans la liste.

**Emplacement conditionnel.** Réglages d'un emplacement › « Attendu seulement si… » : choisir un autre emplacement du même inventaire (ex. « Scope/défibrillateur ») et cocher les modèles qui le déclenchent (ex. Schiller T7). En check-list, l'emplacement (ex. « Pochette accessoires Schiller » dans un tiroir) n'apparaît, ne compte et n'a de gommette que si cet autre emplacement a été identifié aujourd'hui avec l'un de ces modèles ; sinon il est ignoré, sauf si un contenant y a été identifié aujourd'hui. Réglé dans un inventaire type, il se répercute sur les exemplaires (la référence suit la copie de l'emplacement). Serveur : version 26 des inventaires.

**Familles et configurations.** Les inventaires types dont les noms commencent par les mêmes mots sont regroupés : « Tempus Pro US », « Tempus Pro UK », « Tempus Pro hélico » forment la famille « Tempus Pro ». L'écran montre d'abord LP15, Schiller T7 et Tempus Pro, puis, si l'on touche Tempus Pro, ses configurations. Il suffit donc de bien nommer les inventaires types.

**Un seul exemplaire, pas de question.** Si le modèle attendu (ou celui touché sur photo) n'a qu'un seul exemplaire, il est pris d'office : l'agent arrive directement dans son inventaire, sans scanner ni choisir dans la liste. Exception : une configuration seulement proposée (★) attend que l'agent la confirme en la touchant.

**Tempus LS proposé.** Dans chaque inventaire type de Tempus Pro, un emplacement « Tempus LS » accepte les LS possibles ; le **premier** de la liste est proposé (présélectionné), l'agent peut en toucher un autre. Réglage prévu : Pro US et UK → LS attachable (proposé) puis LS standard ; Pro hélico → LS hélico seul (toujours ensemble, aucune question).

### Arborescence (ordinateur)

Sur grand écran (à partir de 1100 px de large), la page d'un inventaire affiche à droite l'arborescence du contenant primaire dans lequel on travaille (en gestion : de l'inventaire type, le cas échéant ; en check-list, les emplacements s'effacent derrière le contenant qui les occupe) : le contenant affiché est en surbrillance, les branches sur son chemin sont dépliées, un clic ouvre un contenant (en gestion comme en check-list). En check-list, une pastille indique l'état (vert : vérifié, orange : à vérifier) ; le nombre à droite est celui des articles à cocher. Masquée sur téléphone et tablette.

### Contenant scellable : « Ce contenant est-il scellé ? »

En check-list, un contenant **scellable** pas encore vérifié aujourd'hui demande d'abord s'il est scellé :
- **Oui, il est scellé** : son inventaire et celui de tout ce qu'il contient sont validés sur la base du dernier réalisé (mêmes articles présents ou manquants, mêmes dates de péremption connues), avec la remarque « Scellé : validé sur la base de l'inventaire du … ». Impossible si un des contenants n'a jamais été vérifié ou si un emplacement est vide : il faut alors faire l'inventaire complet.
- **Non, il est ouvert** : l'inventaire se fait normalement.

### Inventaire libre : scan « en vrac » (ex. étagère biomédicale de la réserve)

Case **« Inventaire libre (scan en vrac) »** (Gestion des inventaires, sur tout contenant qui n'est ni un inventaire type ni un emplacement) : pas de liste attendue. En check-list, le bouton **« Scanner le matériel »** ouvre un écran de scan qui reste ouvert :

- **caméra** (QR code, code-barres de l'étiquette biomed ; bouton pour la couper, choix gardé sur le téléphone), **puce NFC**, **douchette Bluetooth** (mode clavier : le champ garde le focus sans afficher le clavier ; Entrée, Tab ou la fin d'une rafale de caractères enregistre le n° et vide le champ pour le suivant), saisie au clavier (bouton ⌨) ou **« Liste »** (appareils du suivi du matériel, cochés par type) ;
- le dernier scanné s'affiche en haut (bip + vibration), un doublon est signalé (« Déjà scanné ») et surligné, chaque ligne peut être retirée ; les comptes par type s'affichent en direct ;
- **« Fermer »** garde le scan en cours (« Reprendre le scan ») ; **« Terminé »** enregistre le relevé. Un relevé déjà fait aujourd'hui peut servir de point de départ.

La page du contenant affiche ensuite le dernier relevé **compté par type** (PSE, aspirateurs, respirateurs…), dépliable pour voir les appareils ; les codes non reconnus sont comptés à part et le seront dès que l'appareil sera ajouté au suivi du matériel. Le relevé passe par `verifierInventaire` (une ligne par appareil, valeur = n° biomed, n° de série ou identifiant) : le serveur met à jour le **dernier emplacement** de chaque appareil (suivi du matériel) et GeoTrace. Nécessite Inventaires.gs version 23.

### Contrôles dans les inventaires

En gestion, « Ajouter un contrôle » insère une ligne qui se relève au lieu de se cocher :

- **À scanner / renseigner** : n° de série (matériel biomédical…), scanné (QR / code-barres), lu sur une puce NFC (texte, lien ou à défaut n° de série de la puce) ou saisi ; valeur attendue facultative. Le dernier n° relevé est pré-rempli.
- **Température** : en °C, plage min/max (2 à 8 °C par défaut).
- **Niveau de batterie** : en % ou de 0 à 4, avec un seuil (50 % ou 2/4 par défaut).
- **Oui / Non** : branchement secteur, appairage réussi, test effectué…
- **Mesure** : nombre avec unité (bar, L…) et plage.

Hors plage, « Non », valeur différente de l'attendue ou non renseigné : la ligne passe en rouge et est notée en anomalie (avec sa valeur) à la validation. « Tout cocher » ne touche que les cases. Les valeurs sont enregistrées dans InventairesVerifs et reprises par un scellé.

### Barre QR code / NFC (téléphone)

Sur téléphone (écran ≤ 760 px), une fois connecté, deux pastilles rondes restent en bas à droite de l'écran dans les inventaires (check-list uniquement, pas en gestion) : **QR code** et **NFC**, réduites à leur pictogramme. Elles ouvrent directement l'inventaire scanné. Dans un inventaire à cocher, elles passent dans la barre du bas, de part et d'autre de « Valider ». Masquées sur ordinateur et pendant qu'une caméra ou une fenêtre est ouverte.
