import { defineConfig } from 'vitepress';

const docsBase = process.env.DOCS_BASE ?? '/';

export default defineConfig({
  lang: 'fr-FR',
  title: 'TheCmsProject',
  description:
    'Documentation officielle : installation, prise en main, guide Back-office, développement de plugins/thèmes et architecture sécurité.',
  base: docsBase,
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: true,
  themeConfig: {
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: 'Rechercher', buttonAriaLabel: 'Rechercher dans la documentation' },
          modal: {
            noResultsText: 'Aucun résultat pour',
            resetButtonTitle: 'Effacer la recherche',
            footer: { selectText: 'ouvrir', navigateText: 'naviguer', closeText: 'fermer' },
          },
        },
      },
    },
    nav: [
      { text: 'Installer (npm)', link: '/guide/install-packages' },
      { text: 'Démarrage Dev', link: '/guide/installation' },
      { text: 'Back-office', link: '/guide/user-guide' },
      { text: 'Personnalisation', link: '/guide/customization' },
      { text: 'Architecture', link: '/02-architecture' },
    ],
    sidebar: [
      {
        text: 'Utiliser dans un projet (npm)',
        items: [
          { text: 'Installation via paquets npm', link: '/guide/install-packages' },
          { text: 'Personnalisation (Thèmes & Plugins)', link: '/guide/customization' },
        ],
      },
      {
        text: 'Développeurs & Contributeurs (Monorepo)',
        items: [
          { text: 'Installation & Démarrage Dev', link: '/guide/installation' },
          { text: 'Prise en main rapide (10 min)', link: '/guide/getting-started' },
          { text: 'Dépannage & FAQ', link: '/guide/troubleshooting' },
        ],
      },
      {
        text: 'Guide d’utilisation (Back-office)',
        items: [
          { text: 'Utiliser le Back-office Admin', link: '/guide/user-guide' },
          { text: 'Droits, Groupes & Anonyme', link: '/guide/permissions-and-users' },
        ],
      },
      {
        text: 'Guide Développeur',
        items: [
          { text: 'Personnalisation & Paquets npm', link: '/guide/customization' },
          { text: 'Plugins, FieldTypes, Thèmes & API', link: '/guide/developer-guide' },
          { text: '20 FieldTypes & CKEditor 5', link: '/09-field-types-and-richtext' },
          { text: 'Moteur de Designs & Thèmes', link: '/08-design-and-themes' },
        ],
      },
      {
        text: 'Architecture, Sécurité & Production',
        items: [
          { text: '01 — Spécifications fonctionnelles', link: '/01-functional-specs' },
          { text: '02 — Architecture globale', link: '/02-architecture' },
          { text: '03 — Modèle de données', link: '/03-data-model' },
          { text: '04 — Modularité & Plugins', link: '/04-modularity-plugins' },
          { text: '05 — Sécurité (OWASP / STRIDE)', link: '/05-security' },
          { text: '06 — Conventions & Standards', link: '/06-conventions' },
          { text: '10 — Déploiement & Durcissement Prod', link: '/10-deployment-hardening' },
        ],
      },
      {
        text: 'Décisions d’architecture (ADR)',
        collapsed: true,
        items: [
          { text: 'ADR 0001 — Stack & Monorepo', link: '/adr/0001-tech-stack-and-monorepo' },
          {
            text: 'ADR 0002 — Arbre Content/Location',
            link: '/adr/0002-content-location-tree-model',
          },
          { text: 'ADR 0003 — Architecture Sécurité', link: '/adr/0003-security-architecture' },
          {
            text: 'ADR 0004 — Designs & Thèmes hiérarchiques',
            link: '/adr/0004-hierarchical-design-and-theme-engine',
          },
          {
            text: 'ADR 0005 — CKEditor 5 & Validateur HTML5',
            link: '/adr/0005-ckeditor5-and-richtext-validation',
          },
        ],
      },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/jlchassaing/TheCmsProject' }],
    editLink: {
      pattern: 'https://github.com/jlchassaing/TheCmsProject/edit/main/docs/:path',
      text: 'Modifier cette page sur GitHub',
    },
    docFooter: {
      prev: 'Page précédente',
      next: 'Page suivante',
    },
    outline: {
      label: 'Sur cette page',
    },
    footer: {
      message: 'Documentation officielle de TheCmsProject — Licence MIT',
      copyright: 'Construit avec VitePress et hébergé gratuitement sur Cloudflare Pages',
    },
  },
});
