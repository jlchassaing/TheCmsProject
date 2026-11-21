/**
 * Point d'entrée public du package `@cms/validation`.
 *
 * Regroupe les schémas Zod partagés Front & Back avec validation stricte
 * orientée sécurité (anti-XSS, anti-CSS Injection, anti-Path Traversal, anti-SSRF).
 */

export * from './security-validators.ts';
