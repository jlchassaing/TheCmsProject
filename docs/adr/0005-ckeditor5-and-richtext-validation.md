# ADR-0005 : Choix de CKEditor 5 et pipeline de validation HTML serveur synchronisé pour `core.rich_text`

- **Statut** : Accepté
- **Date** : 2026-11-21
- **Décideurs** : Équipe TheCmsProject

## Contexte

Le champ Texte Riche (`core.rich_text`) est au cœur de l'expérience éditoriale du CMS. Il doit répondre simultanément à trois exigences fortes :

1. **Expérience éditoriale riche et mature** (tableaux avancés, listes, liens, blocs structurés, copier-coller propre).
2. **Extensibilité développeur simple** : pouvoir ajouter de nouveaux boutons avec leur comportement, personnaliser des éléments existants (ex. tableaux) et activer/désactiver facilement des boutons par profil ou par champ.
3. **Sécurité stricte côté serveur** : empêcher toute injection de code non souhaité (XSS, balises/attributs interdits, CSS malveillant) avant persistance en base de données.

## Décision

1. **Éditeur retenu : CKEditor 5** (`ckeditor5` + `@ckeditor/ckeditor5-react`), encapsulé dans `@cms/richtext-ckeditor` (remplaçant la piste initiale TipTap).
2. **Architecture d'extension unifiée (`RichTextExtensionRegistry`)** :
   - Accessible aux développeurs via la capacité plugin `richtext:extend` dans `@cms/plugin-sdk`.
   - Chaque extension déclare à la fois son intégration CKEditor (boutons, plugins, surcharge de config d'éléments existants comme `table`) **et** son contrat de liste blanche serveur (`serverHtmlSchema`).
3. **Configuration granulaire des boutons** : profils réutilisables (`minimal`, `standard`, `full`, profils custom) + surcharges par `FieldDefinition.settings` (`enableToolbarItems`, `disableToolbarItems`).
4. **Validation & sanitization serveur obligatoire** :
   - Parseur HTML5 strict côté serveur construisant dynamiquement la liste blanche autorisée à partir des `FieldDefinition.settings` et des `serverHtmlSchema` enregistrés.
   - Rejet `422` + trace `audit_logs` sur tout payload actif (`<script>`, `on*`, `javascript:`), et nettoyage liste blanche en défense en profondeur.

## Note sur la licence CKEditor 5

CKEditor 5 est distribué sous double licence **GPLv2+ (Open Source)** ou **licence commerciale**.

- En usage open-source compatible GPLv2+ ou en interne, l'utilisation des packages open-source `ckeditor5` est libre sous les termes de la GPLv2+.
- Si TheCmsProject est distribué commercialement sous licence propriétaire (le dépôt actuel étant sous licence MIT, attention à la compatibilité GPLv2+ lors de la distribution du bundle front), il conviendra soit d'acquérir une licence commerciale CKEditor, soit de conserver le couplage isolé dans un package plugin `@cms/richtext-ckeditor` interchangeable via le `FieldTypeRegistry`.

## Conséquences

- **Positives** : richesse fonctionnelle immédiate (notamment gestion des tableaux), modèle d'extension développeur très propre, zéro divergence entre outils activés côté éditeur et règles de sécurité côté serveur.
- **Points d'attention** : isoler CKEditor 5 dans un package dédié (`@cms/richtext-ckeditor`) en lazy-loading pour maîtriser la taille du bundle Admin et garder la porte ouverte à d'autres adaptateurs si besoin de licence.
