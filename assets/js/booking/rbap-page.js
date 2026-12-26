// Roots, Boots & Animal Poops: fills the page with the wording, courses and prices saved in the back office.
// The class pop-up and the Private Picnic were taken off this page on 2026-12-26 (DEC-033, DEC-044, DEC-051 and
// handoff document 66); their code stays in rbap-enrollment.js.
import { applyCatalog, loadCatalog } from './rbap-catalog.js?v=science-lab-1';

const catalog = await loadCatalog().catch(() => null);
if (catalog) applyCatalog(catalog);
