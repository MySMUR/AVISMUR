/**
 * Messages entre agents (backend : Messages.gs) : envoyés depuis l'annuaire (cloche), reçus en notification
 * et dans la clochette. Le destinataire accuse réception (« Bien reçu ») ou répond ; l'expéditeur voit « Reçu le … ».
 * Chacun peut supprimer ses messages, pour lui seulement ; un message reçu doit d'abord être confirmé.
 * Hors ligne : accusés, réponses, suppressions et messages partent avec la file d'attente ; les messages déjà reçus restent lisibles.
 */
const Messages = (() => {
  let App = {};
  let donnees = null; // { identifiant, messages }
  const CLE = 'avismur_messages';
  const LONGUEUR = 300; // même limite que dans Messages.gs

  function el(balise, attributs = {}, ...enfants) {
    const n = document.createElement(balise);
    Object.entries(attributs).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'texte') n.textContent = v;
      else if (k === 'classe') n.className = v;
      else if (k.startsWith('sur')) n.addEventListener(k.slice(3), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    n.append(...enfants.flat().filter((e) => e !== null && e !== undefined && e !== false));
    return n;
  }
  const quand = (iso) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(/,? (?=\d\d:)/, ' à ');

  // ---------- Données ----------
  function liste() {
    const id = App.identifiant();
    if (!id) return [];
    if (!donnees || donnees.identifiant !== id) {
      donnees = null;
      try { donnees = JSON.parse(localStorage.getItem(CLE)); } catch (e) { /* rien */ }
      if (!donnees || donnees.identifiant !== id) donnees = { identifiant: id, messages: [] };
    }
    const supprimes = new Set(App.fileAttente().filter((e) => e.action === 'supprimerMessages' && e.donnees).flatMap((e) => e.donnees.ids));
    return supprimes.size ? donnees.messages.filter((m) => !supprimes.has(m.id)) : donnees.messages;
  }
  /** Accusé (ou réponse) fait sur cet appareil, pas encore parti. */
  const enFile = (id) => App.fileAttente().some((e) => e.donnees && ((e.action === 'accuserMessage' && e.donnees.id === id) || (e.action === 'messageAgent' && e.donnees.repondreA === id)));
  const confirme = (m) => Boolean(m.recu) || enFile(m.id);
  const nonLus = () => (Fraicheur.attendue('messages') ? [] : liste()).filter((m) => !m.envoye && !confirme(m)).length;
  const signaler = () => document.dispatchEvent(new CustomEvent('messages-maj'));

  async function actualiser() {
    const id = App.identifiant();
    if (!id) return;
    try {
      const rep = await App.appeler('lireMessages');
      if (!rep.ok || App.identifiant() !== id) return;
      donnees = { identifiant: id, messages: rep.messages };
      try { localStorage.setItem(CLE, JSON.stringify(donnees)); } catch (e) { /* stockage plein */ }
      signaler();
    } catch (e) { /* hors ligne : derniers messages gardés sur l'appareil */ }
  }

  function accuser(id) {
    if (enFile(id)) return true;
    const ok = App.mettreEnFile({ action: 'accuserMessage', donnees: { id }, agent: App.identifiant() });
    signaler();
    return ok;
  }

  /** Supprime des messages pour cet agent seulement (l'autre garde les siens). Hors ligne : part au retour du réseau. */
  function supprimer(ids) {
    liste(); // charge les messages de l'agent connecté
    if (!App.mettreEnFile({ action: 'supprimerMessages', donnees: { ids }, agent: App.identifiant() })) return false;
    donnees.messages = donnees.messages.filter((m) => !ids.includes(m.id));
    try { localStorage.setItem(CLE, JSON.stringify(donnees)); } catch (e) { /* stockage plein */ }
    signaler();
    return true;
  }

  // ---------- Saisie ----------
  /** Entre 22 h et 8 h (heure de Paris) : jour où la notification sera distribuée ; sinon ''. Même règle que Silence.gs. */
  function jourDistribution(d = new Date()) {
    const h = Number(d.toLocaleTimeString('en-GB', { hour: '2-digit', timeZone: 'Europe/Paris' }).slice(0, 2));
    if (h >= 8 && h < 22) return '';
    return (h >= 22 ? new Date(d.getTime() + 10 * 3600 * 1000) : d)
      .toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
  }

  function fenetre(titre) {
    const d = el('dialog', { classe: 'mat-dialogue', 'aria-label': titre });
    const corps = el('div', { classe: 'mat-dialogue-corps' });
    d.append(el('div', { classe: 'mat-dialogue-entete' }, el('h2', { texte: titre }),
      el('button', { type: 'button', classe: 'tiroir-fermer', 'aria-label': 'Fermer', texte: '✕', surclick: () => d.close() })), corps);
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    return { d, corps };
  }

  /** Champ de message. cible : { cle } (annuaire) ou { repondreA }. Vide : notification test, sauf pour une réponse. */
  function formulaire(cible, surEnvoi) {
    const reponse = Boolean(cible.repondreA);
    const jour = jourDistribution();
    const statut = el('p', { classe: 'message', role: 'status' });
    const champ = el('textarea', { id: 'msg-texte', rows: '4', maxlength: String(LONGUEUR), placeholder: reponse ? 'Votre réponse' : 'Votre message', 'aria-describedby': 'msg-aide' });
    const bouton = el('button', { type: 'submit', classe: 'cfg-bouton' });
    let idSaisie = App.identifiantUnique(); // gardé si l'on réessaie : pas de doublon
    const libeller = () => {
      const vide = !champ.value.trim();
      bouton.textContent = reponse ? 'Envoyer la réponse' : (vide ? 'Envoyer une notification test' : 'Envoyer');
      bouton.disabled = reponse && vide;
    };
    champ.addEventListener('input', () => { idSaisie = App.identifiantUnique(); libeller(); });
    libeller();
    const envoyer = async () => {
      const contenu = { ...cible, texte: champ.value.trim() };
      bouton.disabled = true;
      champ.readOnly = true;
      statut.className = 'message';
      statut.textContent = 'Envoi…';
      let ok = false;
      try {
        const rep = await App.appeler('messageAgent', { ...contenu, idSaisie });
        ok = rep.ok;
        statut.textContent = ok ? `✓ ${rep.message || 'Message envoyé.'}`
          : (/Action inconnue/.test(rep.erreur || '') ? 'Le serveur n\'est pas encore à jour (Messages.gs).' : (rep.erreur || 'Refusé par le serveur.'));
      } catch (err) {
        if (err.serveur) statut.textContent = err.message;
        else {
          ok = App.mettreEnFile({ id: idSaisie, action: 'messageAgent', donnees: contenu, agent: App.identifiant() });
          statut.textContent = ok ? 'Hors ligne : le message partira au retour du réseau.' : 'Mémoire de l\'appareil pleine : message non enregistré.';
        }
      }
      statut.classList.toggle('erreur', !ok);
      champ.readOnly = false;
      if (ok) { champ.value = ''; idSaisie = App.identifiantUnique(); }
      libeller();
      if (ok) { actualiser(); signaler(); if (surEnvoi) surEnvoi(); }
    };
    return el('form', { classe: 'msg-form', sursubmit: (e) => { e.preventDefault(); envoyer(); } },
      jour ? el('p', { classe: 'ann-nuit' }, el('strong', { texte: '⚠ Pas de notification entre 22 h et 8 h. ' }),
        `La notification sera distribuée à partir de 8 h le ${jour}. En cas d'urgence, appelez directement.`) : null,
      el('label', { for: 'msg-texte', texte: reponse ? 'Répondre' : 'Message' }), champ,
      el('p', { classe: 'pro-aide', id: 'msg-aide', texte: `${LONGUEUR} caractères au maximum. Aucune donnée de patient.${reponse ? '' : ' Laissé vide : notification test.'}` }),
      bouton, statut);
  }

  /** Nouveau message à un agent de l'annuaire. */
  function ecrire(agent) {
    const { d, corps } = fenetre(`Notifier ${agent.nom}`);
    corps.append(formulaire({ cle: agent.cle }));
    d.showModal();
  }

  const etat = (m) => (m.recu ? `✓ Reçu le ${quand(m.recu)}` : (enFile(m.id) ? '✓ Confirmé, envoi en attente' : (m.envoye ? 'Pas encore confirmé' : 'À confirmer')));
  const texteDe = (m) => m.texte || 'Notification test';

  /** Ouvre un message (clochette ou notification touchée). */
  async function ouvrir(id, recu = false) {
    let m = liste().find((x) => x.id === id);
    const { d, corps } = fenetre(m ? `${m.envoye ? 'Message à' : 'Message de'} ${m.avec}` : 'Message');
    d.showModal();
    if (recu) accuser(id); // « Bien reçu » touché sur la notification, mais l'envoi direct a échoué
    if (!m) {
      corps.append(el('p', { classe: 'consigne', role: 'status', texte: 'Chargement du message…' }));
      await actualiser();
      m = liste().find((x) => x.id === id);
      if (!m) { corps.replaceChildren(el('p', { classe: 'message', role: 'status', texte: navigator.onLine ? 'Message introuvable : il a été supprimé, ou effacé au bout de 7 jours.' : 'Hors ligne : le message s\'affichera une fois connecté.' })); return; }
      d.setAttribute('aria-label', `Message de ${m.avec}`);
      d.querySelector('h2').textContent = `${m.envoye ? 'Message à' : 'Message de'} ${m.avec}`;
    }
    const origine = m.reponseA && liste().find((x) => x.id === m.reponseA);
    const ligneEtat = el('p', { classe: 'msg-etat', role: 'status' });
    const bouton = m.envoye ? null : el('button', { type: 'button', classe: 'cfg-bouton', texte: '✓ Bien reçu', surclick: () => { accuser(m.id); majEtat(); } });
    const boutonSupprimer = el('button', { type: 'button', classe: 'cfg-bouton', texte: 'Supprimer ce message', surclick: () => { if (supprimer([m.id])) d.close(); } });
    function majEtat() {
      ligneEtat.textContent = etat(liste().find((x) => x.id === m.id) || m);
      const aConfirmer = !m.envoye && !confirme(liste().find((x) => x.id === m.id) || m);
      if (bouton) bouton.hidden = !aConfirmer;
      boutonSupprimer.hidden = aConfirmer;
    }
    majEtat();
    corps.replaceChildren(...[
      origine ? el('p', { classe: 'pro-aide', texte: `En réponse à : « ${texteDe(origine)} »` }) : null,
      el('p', { classe: 'msg-texte', texte: texteDe(m) }),
      el('p', { classe: 'pro-aide', texte: `Envoyé le ${quand(m.le)}` }),
      ligneEtat, bouton,
      m.envoye ? null : formulaire({ repondreA: m.id }, majEtat),
      boutonSupprimer].filter(Boolean));
    const suivre = () => { if (d.isConnected) majEtat(); else document.removeEventListener('messages-maj', suivre); };
    document.addEventListener('messages-maj', suivre);
  }

  /** Bloc « Messages » de la clochette ; null s'il n'y en a pas. fermer : ferme la fenêtre de la clochette. */
  function bloc(fermer) {
    const messages = Fraicheur.attendue('messages') ? [] : liste();
    if (!messages.length) return null;
    const aConfirmer = (m) => !m.envoye && !confirme(m);
    const tries = messages.filter(aConfirmer).concat(messages.filter((m) => !aConfirmer(m)));
    const confirmes = messages.filter(confirme); // un message envoyé pas encore confirmé se supprime un par un
    return el('section', { classe: 'msg-bloc' }, el('h3', { texte: 'Messages' }),
      confirmes.length > 1 ? el('div', { classe: 'notifs-outils' },
        el('button', { type: 'button', classe: 'cfg-bouton', texte: `Supprimer les confirmés (${confirmes.length})`,
          surclick: () => { if (window.confirm(`Supprimer ces ${confirmes.length} messages ?`)) supprimer(confirmes.map((m) => m.id)); } })) : null,
      el('ul', { classe: 'notifs-liste' }, tries.map((m) => el('li', { classe: `notif normale${aConfirmer(m) ? '' : ' lue'}` },
        el('button', { type: 'button', classe: 'notif-ouvrir', surclick: () => { fermer(); ouvrir(m.id); } },
          aConfirmer(m) ? el('span', { classe: 'notif-point', 'aria-label': 'À confirmer' }) : null,
          el('strong', { texte: `${m.envoye ? 'À' : 'De'} ${m.avec}` }),
          el('small', { classe: 'msg-extrait', texte: texteDe(m) }),
          el('small', { texte: `${quand(m.le)} · ${etat(m)}` })),
        aConfirmer(m) ? null : el('button', { type: 'button', classe: 'notif-supprimer', 'aria-label': `Supprimer le message ${m.envoye ? 'à' : 'de'} ${m.avec} du ${quand(m.le)}`, title: 'Supprimer',
          texte: '✕', surclick: () => supprimer([m.id]) })))));
  }

  return {
    initialiser(options) { App = options; },
    actualiser,
    nonLus,
    ecrire,
    ouvrir,
    bloc,
    /** Déconnexion : aucun message ne reste sur l'appareil. */
    oublier() {
      donnees = null;
      try { localStorage.removeItem(CLE); } catch (e) { /* rien */ }
    },
  };
})();
