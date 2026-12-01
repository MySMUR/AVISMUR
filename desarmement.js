/**
 * Désarmement d'un véhicule (backend : Desarmement.gs).
 *
 * Quand un véhicule est désarmé, on demande ce qu'est devenu le contenu de ses tiroirs et placards (contenants
 * immobiles ; sacs et matériel ne sont pas concernés), pour que les péremptions suivent :
 *   - resté dans les tiroirs et placards du véhicule ;
 *   - rangé en caisses dans les locaux du SMUR (répertoire virtuel « Caisses Fxx » créé dans les inventaires) ;
 *   - a servi à armer un autre véhicule (péremptions transférées, ce véhicule passe armé) ;
 *   - je ne sais pas (fiche du matin) : la question est posée aux IADE sur la page des inventaires.
 * Au réarmement, si des caisses existent, on demande si le contenu en vient (péremptions rapatriées).
 *
 * Qui : ambulancier ou IADE. Où : fiche régulation (regulation.js), menu d'un véhicule (actions.js),
 * page des inventaires (inventaires.js). Hors ligne : l'action part dans la file d'attente.
 */
const Desarmement = (() => {
  let App = {};
  const CLE_ARMEMENT = 'avismur_armement';
  const CLE_DESARMEMENTS = 'avismur_desarmements';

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
    n.append(...enfants.flat().filter((e) => e !== null && e !== undefined && e !== false));
    return n;
  }
  const lire = (cle) => { try { return JSON.parse(localStorage.getItem(cle)) || {}; } catch (e) { return {}; } };
  const ecrire = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) { /* stockage plein */ } };

  // Armement : état unique, commun à toute l'app (fiche régulation, inventaires, menu du véhicule).
  // Tout changement passe par basculer() : noté tout de suite sur l'appareil et envoyé au serveur.
  const armement = () => lire(CLE_ARMEMENT);
  const desarmements = () => lire(CLE_DESARMEMENTS);
  const estDesarme = (id) => armement()[id] === 'DÉSARMÉ';

  /** Fenêtre modale : `remplir(corps, valider)` construit le contenu ; résout la valeur passée à valider, ou null. */
  function fenetre(titre, remplir) {
    return new Promise((resoudre) => {
      const d = el('dialog', { classe: 'mat-dialogue dsm-dialogue', 'aria-label': titre });
      let resultat = null;
      const valider = (valeur) => { resultat = valeur; d.close(); };
      const corps = el('div', { classe: 'mat-dialogue-corps' });
      d.append(el('div', { classe: 'mat-dialogue-entete' }, el('h2', { texte: titre }),
        el('button', { type: 'button', classe: 'tiroir-fermer', 'aria-label': 'Annuler', texte: '✕', surclick: () => d.close() })), corps);
      remplir(corps, valider);
      d.addEventListener('close', () => { d.remove(); resoudre(resultat); });
      document.body.append(d);
      d.showModal();
    });
  }

  const LIBELLES = {
    vehicule: 'Resté dans les tiroirs et placards du véhicule',
    stock: 'Rangé en caisses dans les locaux du SMUR',
    autre: 'A servi à armer un autre véhicule',
    pharmacie: 'Rendu à la pharmacie (péremptions effacées)',
    inconnu: 'Je ne sais pas',
  };

  // Pictogrammes des choix : véhicule de profil, nez à gauche, coffre à droite.
  const NS = 'http://www.w3.org/2000/svg';
  function svg(vb, contenu, classe) {
    const n = document.createElementNS(NS, 'svg');
    n.setAttribute('viewBox', vb);
    n.setAttribute('class', classe);
    n.setAttribute('aria-hidden', 'true');
    n.innerHTML = contenu;
    return n;
  }
  function vehiculeSvg(ouvert, miroir) {
    const corps = ouvert
      // Coffre ouvert : caisse évidée à l'arrière, hayon relevé.
      ? '<path d="M40 22H4v-8l7-8h29" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
        + '<path d="M4 22v-8l7-8h26v16z" fill="currentColor" opacity=".18"/>'
        + '<path d="M40 6l7-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'
        + '<path d="M40 7v15" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 2"/>'
      : '<path d="M4 22v-8l7-8h29v16z" fill="currentColor" opacity=".18"/>'
        + '<path d="M4 22v-8l7-8h29v16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
        + '<path d="M36 8v12" stroke="currentColor" stroke-width="1.2"/>';
    const reste = '<path d="M12 8.5 8 13.5h9v-5z" fill="currentColor"/>'
      + '<circle cx="13" cy="23" r="3.5" fill="#fff" stroke="currentColor" stroke-width="2"/>'
      + '<circle cx="33" cy="23" r="3.5" fill="#fff" stroke="currentColor" stroke-width="2"/>';
    const g = miroir ? `<g transform="translate(48 0) scale(-1 1)">${corps}${reste}</g>` : corps + reste;
    return svg('-1 -2 50 30', g, 'dsm-picto-vl');
  }
  const flecheSvg = () => svg('0 0 24 16', '<path d="M2 8h17m-5-5 5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>', 'dsm-picto-fleche');
  const interditSvg = () => svg('0 0 24 24', '<circle cx="12" cy="12" r="9" fill="none" stroke="#c0392b" stroke-width="2.6"/><path d="M5.6 18.4 18.4 5.6" stroke="#c0392b" stroke-width="2.6"/>', 'dsm-picto-signe');
  const caisseSvg = () => svg('0 0 28 24', '<rect x="2" y="5" width="24" height="17" rx="1.5" fill="currentColor" opacity=".18" stroke="currentColor" stroke-width="2"/>'
    + '<path d="M2 11h24M9 5v4m10-4v4M10 15h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', 'dsm-picto-signe');
  const pharmacieSvg = () => svg('0 0 24 24', '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="#27ae60"/>', 'dsm-picto-signe');
  const inconnuSvg = () => svg('0 0 24 24', '<text x="12" y="20" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor" font-family="sans-serif">?</text>', 'dsm-picto-signe');
  const PICTOS = {
    vehicule: () => [vehiculeSvg(false), interditSvg()],
    stock: () => [vehiculeSvg(true), flecheSvg(), caisseSvg()],
    autre: () => [vehiculeSvg(true), flecheSvg(), vehiculeSvg(true, true)],
    pharmacie: () => [vehiculeSvg(true), flecheSvg(), pharmacieSvg()],
    inconnu: () => [vehiculeSvg(true), flecheSvg(), inconnuSvg()],
  };

  /** Texte court du devenir du contenu (entrée de DESARMEMENTS). */
  function resume(e) {
    if (!e) return '';
    if (e.statut === 'attente') return 'Contenu des tiroirs et placards : à localiser';
    if (e.destination === 'vehicule') return 'Contenu resté dans le véhicule';
    if (e.destination === 'stock') return 'Contenu rangé en caisses au SMUR';
    if (e.destination === 'autre') return `Contenu passé dans ${e.cible}`;
    if (e.destination === 'pharmacie') return 'Contenu rendu à la pharmacie';
    return '';
  }

  // Péremptions déjà présentes dans les tiroirs et placards d'un véhicule (inventaires gardés sur l'appareil).
  const peremptionsDe = (id) => {
    try { return typeof Inventaires !== 'undefined' && Inventaires.peremptionsVehicule ? Inventaires.peremptionsVehicule(id) : 0; } catch (e) { return 0; }
  };
  // VL (VML) et AR (UMH) n'ont pas les mêmes tiroirs : pas de transfert de l'une à l'autre.
  const modeleDe = (id) => ((typeof VEHICULES !== 'undefined' ? VEHICULES : []).find((v) => v.id === id) || {}).modele || '';
  const compatibles = (a, b) => { const ma = modeleDe(a); const mb = modeleDe(b); return !ma || !mb || ma === mb; };
  const avertissement = () => el('p', { classe: 'dsm-avertissement', role: 'alert', hidden: true });
  const pluriel = (n) => `${n} péremption${n > 1 ? 's' : ''}`;
  const texteBlocage = (id, n) => `⚠️ ${id} a déjà ${pluriel(n)} dans ses tiroirs et placards. Si vous continuez, elles seront écrasées et définitivement perdues.`;
  /** Case à cocher « écraser » : sans elle, pas de transfert vers un véhicule qui a déjà des péremptions. */
  const caseEcraser = (surChange) => {
    const box = el('input', { type: 'checkbox', surchange: surChange });
    const texte = el('span');
    const lab = el('label', { classe: 'dsm-ecraser', hidden: true }, box, texte);
    return {
      lab, box,
      maj(id, n) { lab.hidden = !n; if (!n) box.checked = false; texte.textContent = n ? ` Écraser les ${pluriel(n)} de ${id} (perdues)` : ''; },
    };
  };

  /**
   * Que devient le contenu des tiroirs et placards de `vehicule` ?
   * vehicules : [{ id, nom }] candidats pour « un autre véhicule » ; inconnu : proposer « Je ne sais pas ».
   * Résout { destination, cible } ou null (annulé).
   */
  function choisir({ vehicule, vehicules = [], inconnu = true, titre }) {
    const autres = vehicules.filter((v) => v.id !== vehicule && compatibles(v.id, vehicule));
    return fenetre(titre || `${vehicule} désarmé`, (corps, valider) => {
      let choix = '';
      const nom = `dsm-${Date.now()}`;
      const liste = el('select', { classe: 'dsm-cible', 'aria-label': 'Véhicule armé avec ce contenu', hidden: true },
        el('option', { valeur: '', texte: '— véhicule —' }),
        // Véhicules désarmés en premier : ce sont eux qu'on arme d'habitude.
        [...autres].sort((a, b) => Number(estDesarme(b.id)) - Number(estDesarme(a.id)))
          .map((v) => el('option', { valeur: v.id, texte: `${v.nom || v.id}${estDesarme(v.id) ? ' (désarmé)' : ''}` })));
      const ok = el('button', { type: 'button', classe: 'principal', texte: 'Valider', disabled: true });
      const alerte = avertissement();
      let n = 0;
      const majOk = () => {
        // Transfert vers un véhicule qui a déjà des péremptions : seulement en acceptant de les écraser.
        n = choix === 'autre' && liste.value ? peremptionsDe(liste.value) : 0;
        alerte.hidden = !n;
        alerte.textContent = n ? texteBlocage(liste.value, n) : '';
        ecr.maj(liste.value, n);
        ok.disabled = !choix || (choix === 'autre' && !liste.value) || (n > 0 && !ecr.box.checked);
      };
      const ecr = caseEcraser(() => majOk());
      liste.addEventListener('change', majOk);
      corps.append(
        el('p', { texte: 'Où se trouve le contenu de ses tiroirs et placards ? Les péremptions suivront le contenu. Les sacs et le matériel ne sont pas concernés.' }),
        el('div', { classe: 'dsm-choix', role: 'radiogroup' },
          ['vehicule', 'stock', 'autre', 'pharmacie', ...(inconnu ? ['inconnu'] : [])].filter((c) => c !== 'autre' || autres.length).map((c) => el('label', { classe: 'dsm-option' },
            el('input', { type: 'radio', name: nom, valeur: c, surchange: () => { choix = c; liste.hidden = c !== 'autre'; majOk(); } }),
            el('span', { classe: 'dsm-picto' }, PICTOS[c]()),
            el('span', { classe: 'dsm-libelle', texte: LIBELLES[c] })))),
        liste,
        alerte,
        ecr.lab,
        el('div', { classe: 'mat-boutons' }, ok));
      ok.addEventListener('click', () => valider({ destination: choix, cible: choix === 'autre' ? liste.value : '', ...(n > 0 ? { ecraser: true } : {}) }));
    });
  }

  /**
   * Réarmement : d'où vient le matériel et les consommables ? Un autre véhicule (qui passe désarmé), les caisses
   * d'un véhicule désarmé (supprimées ensuite) ou la pharmacie (péremptions vierges).
   * Résout { source, depuis, depuisVehicule } ou null (annulé).
   */
  function choisirSource({ vehicule, vehicules = [], stocks = [] }) {
    const autres = vehicules.filter((v) => v.id !== vehicule && compatibles(v.id, vehicule) && !estDesarme(v.id));
    const caisses = stocks.filter((x) => !x.vehicule || compatibles(x.vehicule, vehicule))
      .sort((a, b) => Number(b.vehicule === vehicule) - Number(a.vehicule === vehicule));
    const n = peremptionsDe(vehicule);
    return fenetre(`Réarmer ${vehicule}`, (corps, valider) => {
      let choix = '';
      const nom = `dsm-src-${Date.now()}`;
      const listeV = el('select', { classe: 'dsm-cible', 'aria-label': 'Véhicule d\'où vient le contenu', hidden: true },
        el('option', { valeur: '', texte: '— véhicule —' }), autres.map((v) => el('option', { valeur: v.id, texte: v.nom || v.id })));
      const listeC = el('select', { classe: 'dsm-cible', 'aria-label': 'Caisses utilisées', hidden: true },
        el('option', { valeur: '', texte: '— caisses —' }), caisses.map((x) => el('option', { valeur: x.id, texte: x.nom })));
      const ok = el('button', { type: 'button', classe: 'principal', texte: 'Valider', disabled: true });
      const note = el('p', { classe: 'aide-question' });
      const maj = () => {
        listeV.hidden = choix !== 'vehicule';
        listeC.hidden = choix !== 'caisse';
        ok.disabled = !choix || (choix === 'vehicule' && !listeV.value) || (choix === 'caisse' && !listeC.value);
        note.textContent = ({
          vehicule: listeV.value ? `Les péremptions de ${listeV.value} passent dans ${vehicule} ; ${listeV.value} passe désarmé.` : '',
          caisse: 'Les péremptions des caisses passent dans le véhicule ; les caisses sont ensuite supprimées.',
          pharmacie: 'Contenu neuf : les péremptions repartent à vide, elles seront saisies à la prochaine vérification.',
        })[choix] || '';
        if (choix && n) note.textContent += ` Les ${pluriel(n)} actuelles de ${vehicule} seront remplacées.`;
      };
      listeV.addEventListener('change', maj);
      listeC.addEventListener('change', maj);
      const options = [
        autres.length ? ['vehicule', 'Avec le contenu d\'un autre véhicule', () => [vehiculeSvg(true, true), flecheSvg(), vehiculeSvg(false)]] : null,
        caisses.length ? ['caisse', 'Avec les caisses d\'un véhicule désarmé', () => [caisseSvg(), flecheSvg(), vehiculeSvg(false)]] : null,
        ['pharmacie', 'Depuis la pharmacie (contenu neuf)', () => [pharmacieSvg(), flecheSvg(), vehiculeSvg(false)]],
      ].filter(Boolean);
      corps.append(
        el('p', { texte: 'Avec quel matériel et quels consommables ? Les péremptions suivront le contenu.' }),
        el('div', { classe: 'dsm-choix', role: 'radiogroup' }, options.map(([c, lib, picto]) => el('label', { classe: 'dsm-option' },
          el('input', { type: 'radio', name: nom, valeur: c, surchange: () => { choix = c; maj(); } }),
          el('span', { classe: 'dsm-picto' }, picto()),
          el('span', { classe: 'dsm-libelle', texte: lib })))),
        listeV, listeC, note,
        el('div', { classe: 'mat-boutons' }, ok));
      ok.addEventListener('click', () => valider({ source: choix, depuis: choix === 'caisse' ? listeC.value : '', depuisVehicule: choix === 'vehicule' ? listeV.value : '' }));
    });
  }

  /**
   * Petite animation du transfert : des articles sortent de `de` pour entrer dans `vers`.
   * de / vers : { type: 'vehicule' | 'caisse' | 'pharmacie', nom }. Se ferme seule (ou au toucher).
   */
  function animerTransfert(de, vers) {
    if (!de || !vers) return;
    const dessin = (x, miroir) => (x.type === 'caisse' ? caisseSvg() : x.type === 'pharmacie' ? pharmacieSvg() : vehiculeSvg(true, miroir));
    const couleurs = ['#e74c3c', '#3498db', '#f1c40f', '#2ecc71', '#9b59b6', '#e67e22'];
    const voie = el('div', { classe: 'dsm-anim-voie' },
      ...couleurs.map((c, i) => el('span', { classe: `dsm-anim-article${i % 2 ? ' flacon' : ''}`, style: `background:${c};animation-delay:${i * 0.22}s` })));
    const fond = el('div', { classe: 'dsm-anim-fond', role: 'status', 'aria-label': `Contenu de ${de.nom} vers ${vers.nom}` },
      el('div', { classe: 'dsm-anim' },
        el('div', { classe: 'dsm-anim-pole' }, el('span', { classe: 'dsm-anim-dessin' }, dessin(de, false)), el('span', { classe: 'dsm-anim-nom', texte: de.nom })),
        voie,
        el('div', { classe: 'dsm-anim-pole dsm-anim-arrivee' }, el('span', { classe: 'dsm-anim-dessin' }, dessin(vers, true)), el('span', { classe: 'dsm-anim-nom', texte: vers.nom })),
        el('p', { classe: 'dsm-anim-texte', texte: 'Les péremptions suivent le contenu' })));
    const fermer = () => { fond.classList.add('fin'); setTimeout(() => fond.remove(), 300); };
    fond.addEventListener('click', fermer);
    document.body.append(fond);
    setTimeout(fermer, 3200);
  }
  /** Animation qui correspond à un désarmement ou un réarmement enregistré. */
  function animerSelon(vehicule, versArme, d) {
    const v = { type: 'vehicule', nom: vehicule };
    if (versArme) {
      if (d.source === 'vehicule' && d.depuisVehicule) animerTransfert({ type: 'vehicule', nom: d.depuisVehicule }, v);
      else if (d.source === 'caisse') animerTransfert({ type: 'caisse', nom: 'Caisses' }, v);
      else if (d.source === 'pharmacie') animerTransfert({ type: 'pharmacie', nom: 'Pharmacie' }, v);
      return;
    }
    if (d.destination === 'autre' && d.cible) animerTransfert(v, { type: 'vehicule', nom: d.cible });
    else if (d.destination === 'stock') animerTransfert(v, { type: 'caisse', nom: 'Caisses' });
    else if (d.destination === 'pharmacie') animerTransfert(v, { type: 'pharmacie', nom: 'Pharmacie' });
  }

  /** Note tout de suite sur l'appareil (hors ligne compris) ce qui part au serveur. */
  function noterLocal(vehicule, arme, contenu) {
    const a = lire(CLE_ARMEMENT);
    const d = lire(CLE_DESARMEMENTS);
    a[vehicule] = arme ? 'ARMÉ' : 'DÉSARMÉ';
    if (arme) {
      delete d[vehicule];
      // Réarmé avec le contenu d'un autre véhicule : celui-ci passe désarmé (contenu passé dans le véhicule réarmé).
      if (contenu && contenu.source === 'vehicule' && contenu.depuisVehicule) {
        const w = contenu.depuisVehicule;
        a[w] = 'DÉSARMÉ';
        d[w] = { depuis: new Date().toISOString(), par: App.agent ? App.agent() : '', statut: 'traite', destination: 'autre', cible: vehicule };
      }
    } else {
      const e = { ...(d[vehicule] || {}), depuis: (d[vehicule] || {}).depuis || new Date().toISOString(), par: App.agent ? App.agent() : '' };
      if (!contenu || contenu.destination === 'inconnu') e.statut = 'attente';
      else {
        Object.assign(e, { statut: 'traite', destination: contenu.destination, cible: contenu.cible || undefined });
        if (contenu.destination === 'autre' && contenu.cible) { a[contenu.cible] = 'ARMÉ'; delete d[contenu.cible]; }
      }
      d[vehicule] = e;
    }
    ecrire(CLE_ARMEMENT, a);
    ecrire(CLE_DESARMEMENTS, d);
    try { window.dispatchEvent(new CustomEvent('avismur-armement')); } catch (e) { /* ancien navigateur */ }
  }

  /**
   * Dans la journée : désarmer (avec la question) ou réarmer un véhicule. Résout true si enregistré.
   */
  async function basculer(vehicule, versArme, options = {}) {
    const donnees = { vehicule, arme: versArme };
    if (!versArme) {
      const r = await choisir({ vehicule, vehicules: options.vehicules || (App.vehicules ? App.vehicules() : []), inconnu: true });
      if (!r) return false;
      Object.assign(donnees, r);
    } else {
      const r = await choisirSource({ vehicule, vehicules: options.vehicules || (App.vehicules ? App.vehicules() : []), stocks: App.stocks ? App.stocks() : [] });
      if (!r) return false;
      Object.assign(donnees, r);
    }
    if (!App.mettreEnFile({ action: 'changerArmement', donnees })) return false;
    noterLocal(vehicule, versArme, donnees);
    animerSelon(vehicule, versArme, donnees);
    if (App.surChangement) App.surChangement();
    return true;
  }

  /**
   * Toucher un véhicule désarmé : où a été mis le contenu des tiroirs et placards. Non renseigné : la question
   * est posée (résout true si une réponse est enregistrée).
   */
  async function info(vehicule) {
    const e = desarmements()[vehicule];
    if (!e || e.statut === 'attente') return repondre(vehicule);
    const date = e.depuis ? new Date(e.depuis).toLocaleDateString('fr-FR') : '';
    const choix = await fenetre(`${vehicule} désarmé`, (corps, valider) => {
      corps.append(
        el('p', {}, el('strong', { texte: resume(e) })),
        el('p', { classe: 'aide-question', texte: [date && `Désarmé le ${date}`, e.par && `par ${e.par}`].filter(Boolean).join(' ') + (e.traitePar && e.traitePar !== e.par ? ` · contenu renseigné par ${e.traitePar}` : '') }),
        el('p', { classe: 'aide-question', texte: 'Pas d\'inventaire tant que le véhicule est désarmé.' }),
        el('div', { classe: 'mat-boutons' },
          el('button', { type: 'button', classe: 'principal', texte: 'Réarmer', surclick: () => valider('rearmer') }),
          el('button', { type: 'button', texte: 'Fermer', surclick: () => valider(null) })));
    });
    if (choix === 'rearmer') return basculer(vehicule, true);
    return false;
  }

  /** Réponse à la question en attente (l'ambulancier ne savait pas). */
  async function repondre(vehicule) {
    const r = await choisir({ vehicule, vehicules: App.vehicules ? App.vehicules() : [], inconnu: false, titre: `Contenu de ${vehicule} désarmé` });
    if (!r) return false;
    if (!App.mettreEnFile({ action: 'contenuDesarme', donnees: { vehicule, ...r } })) return false;
    noterLocal(vehicule, false, r);
    animerSelon(vehicule, false, r);
    if (App.surChangement) App.surChangement();
    return true;
  }

  return {
    initialiser(app) { App = app; },
    /** Réponse du serveur (lireInventaires, derniersReleves) : armement et désarmements gardés sur l'appareil. */
    majServeur(armementServeur, desarmementsServeur) {
      // Un changement pas encore envoyé reste tel que sur l'appareil jusqu'à son envoi.
      const enAttente = App.fileAttente ? App.fileAttente().some((x) => ['changerArmement', 'contenuDesarme', 'envoyerFicheRegulation'].includes(x.action)) : false;
      if (enAttente) return;
      if (armementServeur && typeof armementServeur === 'object') ecrire(CLE_ARMEMENT, armementServeur);
      if (desarmementsServeur && typeof desarmementsServeur === 'object') ecrire(CLE_DESARMEMENTS, desarmementsServeur);
      try { window.dispatchEvent(new CustomEvent('avismur-armement')); } catch (e) { /* ancien navigateur */ }
    },
    armement, desarmements, estDesarme, resume, info, choisir, choisirSource, basculer, repondre, LIBELLES,
    /** Véhicules désarmés dont le contenu reste à localiser. */
    enAttente: () => Object.entries(desarmements()).filter(([id, e]) => e && e.statut === 'attente' && estDesarme(id)).map(([id, e]) => ({ id, ...e })),
  };
})();
