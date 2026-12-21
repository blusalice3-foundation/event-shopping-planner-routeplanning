/**
 * How many items the measured list of each performance group holds
 * (user decision, 2026-12-21; AGENTS.md 「性能4群のアイテム数を固定する」).
 * They were 150 and 500 before. The evidence verification expects the same
 * numbers (scripts/shopping-performance-case-inventory.mjs); a test keeps the
 * two in step. This file imports nothing, so node can load it on its own.
 */
export const shoppingPerformanceItemCount = 50;
export const rangePerformanceItemCount = 50;
export const dragPerformanceItemCount = 50;
export const transferPerformanceItemCount = 100;
