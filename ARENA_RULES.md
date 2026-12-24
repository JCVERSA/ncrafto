# Règles de session Arena — repo JCVERSA/p

Instructions permanentes de l'owner (enregistrées le 05/12/2026, valables pour
toutes les sessions Arena sur ce repo) :

## Pull requests et branches

1. **Ne jamais ouvrir de pull request.**
2. **Ne jamais fermer une pull request existante.** (La PR #1 « Nebula 2.9.x »
   reste ouverte telle quelle — on n'y touche pas, on ne la ferme pas.)
3. **Ne jamais merger la branche de travail.** `arena/01a05555-p` EST la
   branche principale de fait : tout le travail se committe et se pousse
   dessus, directement. Pas de merge, pas de rebase vers une autre branche,
   pas de squash.

La branche `arena/01a05555-p` porte à la fois le bot Nebula (racine du repo)
et l'app Android NoVaY (`novay/`) — c'est la seule branche vivante.

## Sync vers le repo de production (nebula-p)

4. **Après chaque mise à jour livrée sur `arena/01a05555-p`**, synchroniser
   `JCVERSA/nebula-p` (branche `main`) — c'est LE repo de déploiement
   (`manage.sh` / commande `nebula` y fait son `git pull`). Le sync se fait
   **depuis le PC de l'owner** (le token Arena n'a PAS les droits d'écriture
   sur nebula-p — 403 vérifié le 07/12/2026).

   **Décision owner 07/12/2026 — sync COMPLET (option A)** : on pousse
   l'arbre EN ENTIER, `novay/`, `ARENA_RULES.md` et workflows dev inclus
   (pas de filtrage). Commande canonical (PowerShell) :

   ```
   cd C:\Users\user\Desktop\nebula-p; git fetch https://github.com/JCVERSA/p.git arena/01a05555-p; git rev-parse --short FETCH_HEAD; git read-tree -u --reset FETCH_HEAD; git status; git commit -m "sync <version> (<résumé court>)"; git push origin main
   ```

   **31/08/2026 — format canonical confirmé par l'owner** (avec
   `git rev-parse --short FETCH_HEAD` AVANT le read-tree) : c'est LE format
   de sync, à donner tel quel dans chaque rapport final. Le hash affiché par
   le rev-parse doit correspondre à celui du rapport — sinon, ne pas pousser
   (arbre en cours de mise à jour).

   Message de commit : `sync <version> (<résumé>)` — ex. `sync 9.51
   (audit fixes : backoff polling, timeout uploads, update non destructif,
   peek, callbacks stables)`.

   Puis, sur le VPS (dans le déploiement du bot) : `./manage.sh update`
   (ou `nebula update`) — pull + build + redémarrage, verrou anti-batch.
   Pour nv (Railway) : `nv update && nv restart`.

   Dernier sync prod connu de l'owner : `9.51`. En attente : 9.54
   (dashboard multi-comptes) — arbre complet jusqu'à `54019d4` (le sync
   embarque aussi tout ce qui a suivi le dernier sync, 9.52 et 9.53
   comprises).

---

## Application à ce dépôt — `JCVERSA/ncrafto`

Le texte ci-dessus est la consigne permanente de l'owner, **copiée telle
quelle** depuis `JCVERSA/nebula-p@main` (`ARENA_RULES.md`, récupéré le
2026-12-24). Les noms de dépôt, de branche et de projet qui y figurent
appartiennent au projet `JCVERSA/p` (bot Nebula + app NoVaY). Dans ce dépôt,
ils se traduisent ainsi — les quatre règles restent identiques :

| Règle | Application dans `JCVERSA/ncrafto` |
| --- | --- |
| 1. Jamais de pull request | Aucune PR n'est ouverte sur ce dépôt, et aucune PR n'est proposée comme étape suivante. |
| 2. Ne jamais fermer une PR existante | Idem : aucune PR n'est fermée, modifiée ou mergée. |
| 3. Jamais de merge ; la branche de travail est la branche principale de fait | `arena/c912af56-ncrafto` est la branche vivante : tout se committe et se pousse dessus directement (`git push origin arena/c912af56-ncrafto`). Pas de merge, pas de rebase et pas de squash vers `main` ou vers une autre branche. |
| 4. Sync vers le repo de déploiement après chaque livraison | Ce dépôt n'a pas de repo de déploiement séparé : `origin` **est** `JCVERSA/ncrafto`, et la livraison consiste à pousser sur la branche de travail. Aucun push vers un autre dépôt (y compris `JCVERSA/n-craft` ou `JCVERSA/nebula-p`). Un report éventuel de la branche de travail vers `main` relève d'une décision explicite de l'owner, jamais d'une action automatique de l'agent. |

Règles de travail associées, déjà appliquées dans ce dépôt :

- toute modification est validée avant push (`npm run lint`, `npm test`,
  `npm run build`, `node scripts/env-manager.mjs validate`) ;
- un changement livré est commité sur la branche de travail avec un message
  descriptif, puis poussé immédiatement ;
- aucun secret (token, clé, `.env`) n'est écrit dans le dépôt, un rapport ou
  un log.
