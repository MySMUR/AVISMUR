/*
 * Départs et retours : appareil au biomédical (ou ailleurs), véhicule au garage.
 *
 * Même cycle pour les deux : « à amener » → « parti » → « revenu », ou « annulé » (tout agent, avec un motif).
 * Appareil seulement : « à récupérer » (facultatif) entre « parti » et « revenu ». Un dossier peut s'ouvrir à toute étape en cours.
 * Le dossier s'ouvre avec l'entrée d'historique qui motive le départ (signalement, envoi en maintenance, passage au
 * garage), qu'une information soit publiée sur le mur ou non. Il se suit depuis le mur, la fiche et l'historique.
 *
 * Référence d'origine (= id du dossier) : « M|<appareil>|<saisie> » ou « V|<véhicule>|<saisie> », <saisie> étant l'id de
 * l'enregistrement dans la file d'attente. L'information publiée porte la même référence : ses commentaires s'affichent
 * sous l'entrée d'origine dans l'historique.
 *
 * Hors ligne : le dernier état reçu est gardé sur l'appareil ; les étapes passent par la file d'attente et s'affichent
 * tout de suite. Backend : Departs.gs (dossiers reçus avec le mur, action « lireInfos » ; étapes : « avancerDepart »).
 */
const Departs = (() => {
  const CLE = 'avismur_departs';
  const BIOMED = 'Service biomédical';
  let App = {};
  let serveur = [];

  function el(balise, attributs = {}, ...enfants) {
    const n = document.createElement(balise);
    Object.entries(attributs).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'texte') n.textContent = v;
      else if (k === 'classe') n.className = v;
      else if (k === 'valeur') n.value = v;
      else if (k.startsWith('sur')) n.addEventListener(k.slice(3), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    n.append(...enfants.flat(Infinity).filter((e) => e !== null && e !== undefined && e !== false));
    return n;
  }
  let compteur = 0;
  const nouvelId = () => `dep${(compteur += 1)}`;
  const aujourdhui = () => new Date().toLocaleDateString('fr-CA');
  const dateFr = (iso) => String(iso || '').split('-').reverse().join('/');
  const moment = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  // ---------- Données ----------
  const ETAPES = ['a-amener', 'parti', 'a-recuperer', 'revenu', 'annule'];
  const ouvert = (d) => Boolean(d) && ['a-amener', 'parti', 'a-recuperer'].includes(d.etape);
  /** Quitté les locaux, pas encore revenu. */
  const dehors = (d) => Boolean(d) && (d.etape === 'parti' || d.etape === 'a-recuperer');

  /** Effet d'un enregistrement de la file d'attente sur la liste des dossiers (mêmes règles que le serveur). */
  function appliquer(liste, e) {
    const x = e.donnees || e;
    if (e.action === 'avancerDepart') {
      return liste.map((d) => {
        if (d.id !== x.id || !ouvert(d)) return d;
        if (x.etape !== 'programmer' && ETAPES.indexOf(d.etape) >= ETAPES.indexOf(x.etape)) return d; // étape déjà atteinte ou dépassée
        if (x.etape === 'programmer') { // date prévue changée : l'étape reste « à amener »
          const prevu = x.prevu || '';
          if (d.etape !== 'a-amener' || prevu === (d.prevu || '')) return d;
          return { ...d, prevu, journal: [...d.journal, { e: 'programme', le: e.date, par: e.agent || '', prevu, ancien: d.prevu || '' }], enAttente: true };
        }
        const pas = { e: x.etape, le: e.date, par: e.agent || '' };
        ['texte', 'reserves', 'km', 'prochainCT', 'prochaine'].forEach((c) => { if (x[c]) pas[c] = x[c]; });
        const suite = x.etape === 'parti' ? { lieu: x.lieu || d.lieu, retour: x.retour || '' } : {};
        return { ...d, ...suite, etape: x.etape, journal: [...d.journal, { ...pas, ...suite }], enAttente: true };
      });
    }
    if (!x.depart) return liste;
    const genre = e.action === 'enregistrerEvenement' ? 'V' : 'M';
    const cible = genre === 'V' ? x.vehicule : (x.materiel || (x.materiels || [])[0]);
    const id = reference(genre, cible, e.id);
    if (liste.some((d) => d.id === id || (d.genre === genre && d.cible === cible && ouvert(d)))) return liste;
    const { etape, motif = '', lieu = '', prevu = '', retour = '', nom = '' } = x.depart;
    return [...liste, { id, genre, cible, nom, etape, motif, lieu, prevu, retour, info: '', journal: [{ e: etape, le: e.date, par: e.agent || '', lieu, prevu, retour }], enAttente: true }];
  }
  const tous = () => (App.fileAttente ? App.fileAttente() : []).reduce(appliquer, serveur);
  const reference = (genre, cible, saisie) => `${genre}|${cible}|${saisie}`;
  const parId = (id) => (id ? tous().find((d) => d.id === id) || null : null);
  const ouvertPour = (genre, cible) => tous().find((d) => d.genre === genre && d.cible === cible && ouvert(d)) || null;

  /** Tous les dossiers en cours d'un genre, par appareil ou véhicule (une seule lecture de la file pour toute une liste). */
  const ouverts = (genre) => new Map(tous().filter((d) => d.genre === genre && ouvert(d)).map((d) => [d.cible, d]));

  function garder(liste) {
    serveur = liste;
    try { localStorage.setItem(CLE, JSON.stringify(serveur)); } catch (e) { /* stockage plein */ }
  }
  function signaler() { document.dispatchEvent(new CustomEvent('avismur-departs')); }

  // ---------- Textes ----------
  const enRetard = (d) => ouvert(d) && d.etape === 'parti' && Boolean(d.retour) && d.retour < aujourdhui();
  /** Départ programmé dont la date est passée, toujours pas parti. */
  const departDepasse = (d) => d.etape === 'a-amener' && Boolean(d.prevu) && d.prevu < aujourdhui();
  const ou = (d) => (d.genre === 'V' ? (d.lieu || 'garage') : (d.lieu || BIOMED));
  function libelle(d, etape = d.etape) {
    const le = d.prevu ? ` le ${dateFr(d.prevu)}` : ''; // départ programmé
    if (d.genre === 'V') return { 'a-amener': `À amener au garage${le}`, parti: d.lieu ? `Au garage · ${d.lieu}` : 'Au garage', revenu: 'Revenu du garage', annule: 'Départ annulé' }[etape];
    return { 'a-amener': `À amener · ${ou(d)}${le && ` ·${le}`}`, parti: `Parti · ${ou(d)}`, 'a-recuperer': `À récupérer · ${ou(d)}`, revenu: `Revenu · ${ou(d)}`, annule: 'Départ annulé' }[etape];
  }
  /** Étape du journal : la date affichée est celle de l'époque, pas la date actuelle. */
  function libellePas(d, j) {
    if (j.e !== 'programme') return libelle({ ...d, lieu: j.lieu || d.lieu, prevu: j.prevu || '' }, j.e);
    if (!j.prevu) return `Date retirée (prévue le ${dateFr(j.ancien)})`;
    return j.ancien ? `Date changée : ${dateFr(j.ancien)} → ${dateFr(j.prevu)}` : `Date fixée au ${dateFr(j.prevu)}`;
  }
  const PICTOS = { programme: '📅', 'a-amener': '📦', parti: '🚚', 'a-recuperer': '📣', revenu: '✅', annule: '✖' };

  /** Pastilles d'étape : toujours en toutes lettres (la couleur n'est jamais seule à porter l'information). */
  function pastilles(d) {
    return [
      el('span', { classe: `info-pastille depart-${d.etape}`, texte: libelle(d) }),
      d.etape === 'parti' && d.retour && !enRetard(d) ? el('span', { classe: 'info-pastille depart-prevu', texte: `Retour prévu le ${dateFr(d.retour)}` }) : null,
      enRetard(d) ? el('span', { classe: 'info-pastille depart-retard', texte: `⚠ Retour en retard (prévu le ${dateFr(d.retour)})` }) : null,
      departDepasse(d) ? el('span', { classe: 'info-pastille depart-retard', texte: '⚠ Date de départ dépassée' }) : null,
      d.enAttente ? el('span', { classe: 'info-pastille attente', texte: 'En attente d\'envoi' }) : null,
    ].filter(Boolean);
  }

  const texteBouton = (d) => {
    if (d.etape === 'a-amener') return d.genre === 'V' ? 'Parti au garage' : (ou(d) === BIOMED ? 'Envoyé au biomédical' : 'Parti');
    return d.genre === 'V' ? 'Revenu du garage' : 'Revenu';
  };
  const etapeSuivante = (d) => (d.etape === 'a-amener' ? 'parti' : 'revenu');

  /** Appareil parti : on peut signaler qu'il est prêt, à aller chercher. */
  const peutEtreRecupere = (d) => d.genre === 'M' && d.etape === 'parti';

  /** Boutons d'un dossier en cours : étape suivante, « à récupérer », et annulation. */
  function boutons(d, apres) {
    if (!ouvert(d)) return [];
    return [
      el('button', { type: 'button', classe: 'info-bouton info-bouton-suivi', surclick: () => ouvrirEtape(d.id, etapeSuivante(d), apres) },
        el('span', { 'aria-hidden': 'true', texte: `${PICTOS[etapeSuivante(d)]} ` }), texteBouton(d)),
      peutEtreRecupere(d) ? el('button', { type: 'button', classe: 'info-bouton', texte: 'À récupérer', surclick: () => ouvrirEtape(d.id, 'a-recuperer', apres) }) : null,
      d.etape === 'a-amener' ? el('button', { type: 'button', classe: 'info-bouton', texte: texteDate(d), surclick: () => ouvrirDate(d.id, apres) }) : null,
      el('button', { type: 'button', classe: 'info-bouton', texte: 'Annuler le départ', surclick: () => ouvrirEtape(d.id, 'annule', apres) }),
    ].filter(Boolean);
  }

  function detailPas(j) {
    return [
      j.e === 'parti' && j.retour ? `Retour prévu le ${dateFr(j.retour)}` : '',
      j.texte ? (j.e === 'revenu' ? `Travaux : ${j.texte}` : (j.e === 'annule' ? `Motif : ${j.texte}` : j.texte)) : '',
      j.reserves ? `Réserves : ${j.reserves}` : '',
      j.km ? `${Number(j.km).toLocaleString('fr-FR')} km` : '',
      j.prochainCT ? `Prochain contrôle technique : ${dateFr(j.prochainCT)}` : '',
      j.prochaine ? `Prochaine échéance : ${dateFr(j.prochaine)}` : '',
    ].filter(Boolean);
  }

  /** Suivi et commentaires du mur, sous l'entrée d'origine dans un historique. null s'il n'y a rien à montrer. */
  function bloc(origine, { depart = null, commentaires = [], apres } = {}) {
    const d = parId(origine) || depart;
    // Information encore sur le mur : ses commentaires y sont plus à jour (corrections et envois en attente compris).
    const duMur = typeof Infos !== 'undefined' && Infos.commentairesOrigine ? Infos.commentairesOrigine(origine) : null;
    const coms = duMur || commentaires || [];
    if (!d && !coms.length) return null;
    return el('div', { classe: 'depart-bloc' },
      d ? [
        el('p', { classe: 'depart-etat' }, pastilles(d)),
        el('ol', { classe: 'depart-etapes' }, d.journal.map((j) => el('li', {},
          el('strong', {}, el('span', { 'aria-hidden': 'true', texte: `${PICTOS[j.e] || ''} ` }), libellePas(d, j)), ` · ${moment(j.le)}${j.par ? ` · ${j.par}` : ''}`,
          detailPas(j).map((t) => el('span', { classe: 'depart-detail', texte: t }))))),
        ouvert(d) ? el('div', { classe: 'depart-boutons' }, boutons(d, apres)) : null,
      ] : null,
      coms.length ? [
        el('p', { classe: 'depart-titre', texte: `${coms.length} commentaire${coms.length > 1 ? 's' : ''} sur le mur` }),
        el('ul', { classe: 'commentaires' }, coms.map((c) => el('li', { classe: `commentaire${c.enAttente ? ' attente' : ''}` },
          el('p', { classe: 'commentaire-meta' }, el('strong', { texte: c.auteur || '' }), c.creee ? ` · ${moment(c.creee)}` : '', c.modifie ? ' (modifié)' : ''),
          c.texte ? el('p', { classe: 'commentaire-texte', texte: c.texte }) : null,
          typeof Infos !== 'undefined' && Infos.affichagePieces ? Infos.affichagePieces(c.pieces) : null))),
      ] : null);
  }

  // ---------- Fenêtres ----------
  function fenetre(titre, contenu) {
    const idTitre = nouvelId();
    const d = el('dialog', { classe: 'mat-dialogue', 'aria-labelledby': idTitre },
      el('div', { classe: 'mat-dialogue-entete' }, el('h2', { id: idTitre, texte: titre }),
        el('button', { type: 'button', classe: 'tiroir-fermer', 'aria-label': 'Fermer', texte: '✕', surclick: () => d.close() })),
      el('div', { classe: 'mat-dialogue-corps' }, contenu));
    d.addEventListener('close', () => d.remove());
    d.addEventListener('keydown', (e) => e.stopPropagation()); // Échap : ne ferme pas aussi la fenêtre du véhicule, dessous
    document.body.append(d);
    d.showModal();
    return d;
  }
  function champ(texte, entree, aide) {
    entree.id = entree.id || nouvelId();
    return el('div', { classe: 'champ mat-champ' }, el('label', { for: entree.id, texte }), aide ? el('p', { classe: 'aide-question', texte: aide }) : null, entree);
  }
  /** Question fermée sans réponse présélectionnée ; valeur() : '', 'oui' ou 'non'. */
  function question(texte, oui, non) {
    const nom = nouvelId();
    let v = '';
    const choix = (valeur, libelleChoix) => el('label', { classe: 'mat-case-libelle' },
      el('input', { type: 'radio', name: nom, value: valeur, surchange: () => { v = valeur; } }), el('span', { texte: libelleChoix }));
    return { element: el('fieldset', { classe: 'mat-cadre' }, el('legend', { texte }), choix('oui', oui), choix('non', non)), valeur: () => v };
  }

  // ---------- Véhicules ----------
  const vehicule = (id) => (typeof VEHICULES !== 'undefined' && VEHICULES.find((x) => x.id === id)) || { id };
  const indisponible = (id) => typeof Ambulancier !== 'undefined' && Ambulancier.etatVehicule(vehicule(id)).classe === 'indispo';
  function changerDisponibilite(id, disponible) {
    if (typeof Regulation !== 'undefined' && Regulation.changerDisponibilite) Regulation.changerDisponibilite(id, disponible, { sansQuestion: true });
  }

  // ---------- Étapes ----------
  function ouvrirEtape(id, etape, apres) {
    const d = parId(id);
    if (!ouvert(d) || d.etape === etape) return;
    const estV = d.genre === 'V';
    const nom = d.nom || d.cible;
    const message = el('p', { classe: 'message erreur', role: 'alert' });
    const lire = {};
    const champs = [];
    const manque = (texte, entree) => { message.textContent = texte; if (entree) entree.focus(); return false; };
    const controles = [];

    if (etape === 'parti') {
      const lieu = el('input', { type: 'text', maxlength: '80', valeur: d.lieu || (estV ? '' : BIOMED), placeholder: estV ? 'Nom du garage' : '' });
      const retour = el('input', { type: 'date', min: aujourdhui(), valeur: d.retour >= aujourdhui() ? d.retour : '' });
      const texte = el('textarea', { rows: '2', maxlength: '600', placeholder: 'N° de bon, interlocuteur…' });
      champs.push(champ(estV ? 'Garage (facultatif)' : 'Envoyé à', lieu), champ('Retour prévu (facultatif)', retour, 'Une fois la date passée, « Retour en retard » s\'affiche.'), champ('Précisions (facultatif)', texte));
      controles.push(() => estV || lieu.value.trim() || manque('Indiquez où l\'appareil est envoyé.', lieu));
      Object.assign(lire, { lieu: () => lieu.value.trim(), retour: () => retour.value, texte: () => texte.value.trim() });
    } else if (etape === 'a-recuperer') {
      const texte = el('textarea', { rows: '2', maxlength: '600', placeholder: 'Qui a prévenu, où le récupérer, horaires…' });
      champs.push(champ('Précisions (facultatif)', texte));
      lire.texte = () => texte.value.trim();
    } else if (etape === 'revenu') {
      const texte = el('textarea', { rows: '3', maxlength: '600', placeholder: estV ? 'Vidange, filtres, passage à la valise…' : 'Réparation effectuée, appareil remplacé…' });
      const reserves = el('textarea', { rows: '2', maxlength: '400', placeholder: 'Ce qui reste à surveiller ou à refaire' });
      champs.push(champ('Travaux effectués (facultatif)', texte), champ('Réserves (facultatif)', reserves));
      Object.assign(lire, { texte: () => texte.value.trim(), reserves: () => reserves.value.trim() });
      if (estV) {
        const info = typeof Ambulancier !== 'undefined' ? Ambulancier.infosVehicule(d.cible) : {};
        const dernier = Number((info.releve || {}).km) || 0;
        const km = el('input', { type: 'number', inputmode: 'numeric', min: '0', step: '1' });
        const ct = el('input', { type: 'date', min: aujourdhui() });
        champs.push(champ('Kilométrage (facultatif)', km, dernier ? `Dernier relevé : ${dernier.toLocaleString('fr-FR')} km` : ''), champ('Prochain contrôle technique, s\'il a changé', ct));
        controles.push(() => !km.value || (Number(km.value) > 0 && Number(km.value) >= dernier) || manque(`Le kilométrage ne peut pas être inférieur au dernier relevé (${dernier.toLocaleString('fr-FR')} km).`, km));
        Object.assign(lire, { km: () => (km.value ? Math.round(Number(km.value)) : ''), prochainCT: () => ct.value });
      } else {
        const m = typeof Materiel !== 'undefined' && Materiel.maintenanceAuRetour ? Materiel.maintenanceAuRetour(d.cible) : null;
        if (m) {
          const prochaine = el('input', { type: 'date', valeur: m.prochaine || '' });
          const faite = el('input', { type: 'checkbox', checked: /maintenance périodique/i.test(d.motif), surchange: () => { zone.hidden = !faite.checked; } });
          const zone = champ('À faire réviser avant le (étiquette biomédicale)', prochaine);
          zone.hidden = !faite.checked;
          champs.push(el('label', { classe: 'mat-case-libelle' }, faite, el('span', { texte: `Maintenance faite : ${m.libelle}` })), zone);
          controles.push(() => !faite.checked || prochaine.value > aujourdhui() || manque('Indiquez la prochaine échéance, après aujourd\'hui.', prochaine));
          Object.assign(lire, { plan: () => (faite.checked ? m.plan : ''), prochaine: () => (faite.checked ? prochaine.value : '') });
        }
      }
    } else {
      const texte = el('textarea', { rows: '2', maxlength: '600', placeholder: 'Pourquoi le départ est-il annulé ?' });
      champs.push(champ('Motif de l\'annulation', texte));
      controles.push(() => texte.value.trim() || manque('Indiquez pourquoi le départ est annulé.', texte));
      lire.texte = () => texte.value.trim();
    }

    // Appareil : statut au retour ou après annulation, proposé et modifiable.
    if (!estV && (etape === 'revenu' || etape === 'annule') && typeof Materiel !== 'undefined' && Materiel.statutsRetour) {
      const s = Materiel.statutsRetour(d.cible, etape, d.motif);
      if (s) {
        const statut = el('select', {}, s.liste.map((x) => el('option', { value: x, texte: x, selected: x === s.propose })));
        champs.push(champ('Statut de l\'appareil', statut));
        lire.statut = () => statut.value;
      }
    }
    // Véhicule : la disponibilité n'est jamais changée sans l'accord de l'agent.
    let dispo = null;
    if (estV && etape === 'parti' && !indisponible(d.cible)) dispo = question(`Passer ${nom} indisponible ?`, 'Oui, le passer indisponible', 'Non, il reste disponible');
    if (estV && etape !== 'parti' && indisponible(d.cible)) dispo = question(`Remettre ${nom} disponible ?`, 'Oui, le remettre disponible', 'Non, il reste indisponible');
    if (dispo) {
      champs.push(dispo.element);
      controles.push(() => dispo.valeur() || manque('Répondez à la question sur la disponibilité.', dispo.element.querySelector('input')));
    }

    const titres = { parti: estV ? 'Départ au garage' : 'Départ', 'a-recuperer': 'À récupérer', revenu: 'Retour', annule: 'Annuler le départ' };
    const f = fenetre(`${titres[etape]} · ${nom}`, el('form', {
      classe: 'mat-form', novalidate: true,
      sursubmit: (e) => {
        e.preventDefault();
        message.textContent = '';
        if (!controles.every((c) => c())) return;
        const donnees = { id, etape };
        Object.entries(lire).forEach(([k, v]) => { const x = v(); if (x) donnees[k] = x; });
        if (!App.mettreEnFile({ action: 'avancerDepart', donnees, agent: App.agent() })) { message.textContent = 'Impossible d\'enregistrer sur cet appareil (mémoire pleine ?).'; return; }
        const reponse = dispo ? dispo.valeur() : 'non';
        f.close();
        if (reponse === 'oui') changerDisponibilite(d.cible, etape !== 'parti');
        signaler();
        if (apres) apres();
      },
    },
    d.motif ? el('p', { classe: 'aide-question', texte: `Motif du départ : ${d.motif}` }) : null,
    champs, message,
    el('div', { classe: 'mat-boutons' },
      el('button', { type: 'submit', classe: 'principal', texte: { parti: 'Valider le départ', 'a-recuperer': 'Noter « à récupérer »', revenu: 'Valider le retour', annule: 'Annuler le départ' }[etape] }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Fermer', surclick: () => f.close() }))));
  }

  const texteDate = (d) => (d.prevu ? 'Changer la date' : 'Ajouter une date');

  /** Date prévue d'un départ pas encore parti : ajoutée, déplacée ou retirée (champ vide). */
  function ouvrirDate(id, apres) {
    const d = parId(id);
    if (!d || d.etape !== 'a-amener') return;
    const message = el('p', { classe: 'message erreur', role: 'alert' });
    const date = el('input', { type: 'date', min: aujourdhui(), valeur: d.prevu || '' });
    const f = fenetre(`${texteDate(d)} · ${d.nom || d.cible}`, el('form', {
      classe: 'mat-form', novalidate: true,
      sursubmit: (e) => {
        e.preventDefault();
        const prevu = date.value;
        message.textContent = '';
        if (prevu === (d.prevu || '')) {
          if (prevu) f.close(); else { message.textContent = 'Indiquez une date.'; date.focus(); }
          return;
        }
        if (prevu && prevu < aujourdhui()) { message.textContent = 'Cette date est déjà passée.'; date.focus(); return; }
        if (!App.mettreEnFile({ action: 'avancerDepart', donnees: { id, etape: 'programmer', prevu }, agent: App.agent() })) { message.textContent = 'Impossible d\'enregistrer sur cet appareil (mémoire pleine ?).'; return; }
        f.close();
        signaler();
        if (apres) apres();
      },
    },
    champ('Départ prévu le', date, d.prevu ? `Date actuelle : ${dateFr(d.prevu)}. Videz le champ si la nouvelle date n'est pas connue.` : ''),
    message,
    el('div', { classe: 'mat-boutons' },
      el('button', { type: 'submit', classe: 'principal', texte: 'Enregistrer la date' }),
      el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Fermer', surclick: () => f.close() }))));
  }

  /** Véhicule remis disponible, ou appareil remis en service, depuis un autre écran alors qu'il est noté parti. */
  function surSaisie(saisie) {
    const x = saisie.donnees || {};
    let d = null;
    if (saisie.action === 'changerDisponibilite' && x.disponible === 'OUI') d = ouvertPour('V', x.vehicule);
    else if (saisie.action === 'definirSituationMateriel' && ['En service', 'Prêté'].includes(x.statut)) d = ouvertPour('M', x.materiel);
    else if (saisie.action === 'enregistrerMateriel') {
      d = (x.fiches || []).filter((f) => ['En service', 'Prêté'].includes(f.statut)).map((f) => ouvertPour('M', f.id)).find(dehors) || null;
    }
    if (!dehors(d)) return;
    setTimeout(() => {
      if (!ouvert(parId(d.id))) return;
      const nom = d.nom || d.cible;
      const f = fenetre(`${nom} est revenu ?`, el('div', { classe: 'mat-form' },
        el('p', { texte: `${nom} est encore noté « ${libelle(d)} ». Voulez-vous enregistrer son retour ?` }),
        el('div', { classe: 'mat-boutons' },
          el('button', { type: 'button', classe: 'principal', texte: 'Enregistrer le retour', surclick: () => { f.close(); ouvrirEtape(d.id, 'revenu'); } }),
          el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Pas encore revenu', surclick: () => f.close() }))));
    }, 350);
  }

  return {
    initialiser(app) {
      App = app;
      try { serveur = JSON.parse(localStorage.getItem(CLE)) || []; } catch (e) { serveur = []; }
    },
    /** Dossiers reçus avec le mur. */
    majServeur(liste) {
      if (!Array.isArray(liste)) return;
      const change = JSON.stringify(liste) !== JSON.stringify(serveur);
      garder(liste);
      if (change) signaler();
    },
    /** Enregistrement accepté par le serveur : reporté tout de suite, sans attendre la relecture du mur. */
    surEnvoye(e) {
      const apres = appliquer(serveur, e);
      if (apres !== serveur) garder(apres.map(({ enAttente, ...d }) => d));
    },
    oublier() { serveur = []; try { localStorage.removeItem(CLE); } catch (e) { /* rien */ } },
    departDepasse, texteDate, ouvrirDate, surSaisie, reference, parId, ouvertPour, ouverts, ouvert, dehors, peutEtreRecupere, enRetard, libelle, pastilles, boutons, texteBouton, etapeSuivante, bloc, ouvrirEtape, indisponible, changerDisponibilite, question,
  };
})();
