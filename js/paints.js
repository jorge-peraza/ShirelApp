// Paleta de acrílicos (sección 11 de la guía) y colores de pintor (sección 6).
import { latentOf, mixLatents, latentToFloat, oklab, deltaE, rgbToHex, hexToRgb } from './color.js';

// Colores "masa" (masstone) calibrados para Mixbox. Los pigmentos fuertes
// (ftalo, negro, magenta) dominan solos las mezclas: eso es su fuerza tintórea.
// Orden: primero los primarios (rojo, amarillo, azul) + blanco y negro, que es la
// paleta mínima de la guía; luego los primarios "limpios" CMY y los de apoyo.
export const PAINTS = [
  { id: 'rojo',     name: 'Rojo',     full: 'Rojo primario (cadmio)', hex: '#FF2702' },
  { id: 'amarillo', name: 'Amarillo', full: 'Amarillo primario',      hex: '#FCC200' },
  { id: 'azul',     name: 'Azul',     full: 'Azul primario (cobalto)',hex: '#002185' },
  { id: 'blanco',   name: 'Blanco',   full: 'Blanco titanio',         hex: '#FFFFFF' },
  { id: 'negro',    name: 'Negro',    full: 'Negro marte',            hex: '#1B1A1C' },
  { id: 'magenta',  name: 'Magenta',  full: 'Magenta (rojo frío)',    hex: '#80022E' },
  { id: 'limon',    name: 'Limón',    full: 'Amarillo limón (frío)',  hex: '#FEEC00' },
  { id: 'ftalo',    name: 'Cian',     full: 'Azul cian / ftalo',      hex: '#0D1B44' },
  { id: 'ultramar', name: 'Ultramar', full: 'Azul ultramar',          hex: '#190059' },
  { id: 'verde',    name: 'Verde',    full: 'Verde permanente',       hex: '#076D16' },
  { id: 'ocre',     name: 'Ocre',     full: 'Ocre amarillo',          hex: '#C08A2C' },
  { id: 'cafe',     name: 'Café',     full: 'Sombra tostada',         hex: '#3E2416' },
];
for (const p of PAINTS) {
  p.rgb = hexToRgb(p.hex);
  p.lat = latentOf(p.rgb);
}
export const paintById = Object.fromEntries(PAINTS.map(p => [p.id, p]));
// "Tinte" de cada pintura (con blanco): sirve para reconocer los colores oscuros en la paleta.
for (const p of PAINTS) p.tint = latentToFloat(mixLatents([[p.lat, 1], [paintById.blanco.lat, 1.4]]));

function recipeLatent(recipe) {
  return mixLatents(recipe.map(([id, parts]) => [paintById[id].lat, parts]));
}
export function recipeHex(recipe) {
  const f = latentToFloat(recipeLatent(recipe));
  return rgbToHex([f[0] * 255, f[1] * 255, f[2] * 255]);
}

// Recetas orientativas tomadas de la guía (se calculan con Mixbox para que sean alcanzables).
const PRESET_RECIPES = [
  ['Naranja',        [['rojo', 1], ['amarillo', 1]]],
  ['Verde',          [['limon', 2], ['ftalo', 1]]],
  ['Violeta',        [['magenta', 1], ['ultramar', 1], ['blanco', 1]]],
  ['Rosa',           [['rojo', 1], ['blanco', 3]]],
  ['Azul cielo',     [['ftalo', 1], ['blanco', 6]]],
  ['Amarillo pastel',[['limon', 1], ['blanco', 2]]],
  ['Verde pastel',   [['limon', 2], ['ftalo', 1], ['blanco', 6]]],
  ['Lavanda',        [['magenta', 1], ['ultramar', 1], ['blanco', 6]]],
  ['Durazno',        [['rojo', 1], ['amarillo', 2], ['blanco', 5]]],
  ['Gris neutro',    [['negro', 1], ['blanco', 5]]],
  ['Rojo oscuro',    [['rojo', 4], ['negro', 1]]],
  ['Azul marino',    [['ultramar', 3], ['negro', 1], ['blanco', 1]]],
  ['Turquesa',       [['ftalo', 3], ['limon', 1], ['blanco', 3]]],
  ['Beige',          [['blanco', 8], ['amarillo', 1], ['ocre', 1]]],
  ['Café',           [['rojo', 3], ['amarillo', 2], ['ftalo', 2]]],
  ['Piel clara',     [['blanco', 6], ['amarillo', 1], ['rojo', 1]]],
  ['Borgoña',        [['rojo', 2], ['magenta', 2], ['ultramar', 1]]],
  ['Verde olivo',    [['amarillo', 6], ['ftalo', 2], ['rojo', 1]]],
  ['Coral',          [['rojo', 2], ['amarillo', 1], ['blanco', 3]]],
  ['Mostaza',        [['amarillo', 4], ['rojo', 1], ['ocre', 1]]],
  ['Terracota',      [['rojo', 2], ['ocre', 2], ['cafe', 1]]],
  ['Salmón',         [['rojo', 1], ['amarillo', 1], ['blanco', 4]]],
  ['Verde azulado',  [['verde', 2], ['ftalo', 1], ['blanco', 2]]],
  ['Negro cromático',[['ftalo', 1], ['cafe', 2]]],
];
export const PRESETS = PRESET_RECIPES.map(([name, recipe]) => ({ name, recipe, hex: recipeHex(recipe) }));

// Busca la receta más cercana (1 a 3 pinturas, partes enteras) para un color objetivo.
export function solveRecipe(targetHex) {
  const t = hexToRgb(targetHex);
  const tLab = oklab([t[0] / 255, t[1] / 255, t[2] / 255]);
  const n = PAINTS.length;
  const lats = PAINTS.map(p => p.lat);
  const mix = [0, 0, 0, 0, 0, 0, 0];
  let best = { dE: Infinity, recipe: null };

  const evaluate = (ids, parts) => {
    let tot = 0;
    for (let k = 0; k < 7; k++) mix[k] = 0;
    for (let j = 0; j < ids.length; j++) {
      const L = lats[ids[j]], w = parts[j];
      tot += w;
      for (let k = 0; k < 7; k++) mix[k] += L[k] * w;
    }
    for (let k = 0; k < 7; k++) mix[k] /= tot;
    const dE = deltaE(oklab(latentToFloat(mix)), tLab);
    // pequeña penalización por usar más pinturas (la guía: "evitar demasiados pigmentos")
    const score = dE + (ids.length - 1) * 0.004;
    if (score < best.score || best.score === undefined) {
      best = { score, dE, recipe: ids.map((id, j) => [PAINTS[id].id, parts[j]]) };
    }
  };

  best.score = Infinity;
  for (let a = 0; a < n; a++) evaluate([a], [1]);
  const P = 8;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++)
    for (let pa = 1; pa <= P; pa++) for (let pb = 1; pb <= P; pb++) evaluate([a, b], [pa, pb]);
  const P3 = 6;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
    for (let pa = 1; pa <= P3; pa++) for (let pb = 1; pb <= P3; pb++) for (let pc = 1; pc <= P3; pc++)
      evaluate([a, b, c], [pa, pb, pc]);

  // simplificar proporciones (2:4 -> 1:2)
  const g = best.recipe.map(r => r[1]).reduce((x, y) => { while (y) [x, y] = [y, x % y]; return x; });
  best.recipe = best.recipe.map(([id, p]) => [id, p / g]).sort((x, y) => y[1] - x[1]);
  return best;
}

// Color aleatorio alcanzable y con sentido: nunca blanco, negro ni gris.
// Se arma con 1-2 pinturas de color (+ a veces blanco para aclarar o una pizca de
// negro para sombrear) y se exige que tenga tono claro y luminosidad media.
const CHROMATIC = ['rojo', 'amarillo', 'azul', 'magenta', 'limon', 'ftalo', 'ultramar', 'verde', 'ocre', 'cafe'];
let lastRandom = null;
export function randomTarget() {
  const prev = lastRandom;
  for (let tries = 0; tries < 400; tries++) {
    const k = Math.random() < 0.65 ? 2 : 1;
    const picks = [];
    while (picks.length < k) {
      const id = CHROMATIC[(Math.random() * CHROMATIC.length) | 0];
      if (!picks.includes(id)) picks.push(id);
    }
    const recipe = picks.map(id => [id, 1 + ((Math.random() * 3) | 0)]);
    const extra = Math.random();
    if (extra < 0.5) recipe.push(['blanco', 1 + ((Math.random() * 3) | 0)]);        // tinte
    else if (extra < 0.62 && recipe.some(r => r[1] >= 2)) recipe.push(['negro', 1]); // sombra
    const g = recipe.map(r => r[1]).reduce((x, y) => { while (y) [x, y] = [y, x % y]; return x; });
    const simple = recipe.map(([id, p]) => [id, p / g]);
    const hex = recipeHex(simple);
    const c = hexToRgb(hex);
    const lab = oklab([c[0] / 255, c[1] / 255, c[2] / 255]);
    const L = lab[0], C = Math.hypot(lab[1], lab[2]);
    if (L < 0.42 || L > 0.87) continue;   // ni casi negro ni casi blanco
    if (C < 0.075) continue;              // nada grisáceo: que se note el color
    // no repetir un tubo tal cual ni algo muy parecido al color anterior
    if (PAINTS.some(p => deltaE(oklab(p.rgb.map(v => v / 255)), lab) < 0.05)) continue;
    if (prev && deltaE(prev, lab) < 0.16) continue;
    lastRandom = lab;
    return { hex, recipe: simple.sort((x, y) => y[1] - x[1]), name: 'Color sorpresa' };
  }
  return { hex: PRESETS[0].hex, recipe: PRESETS[0].recipe, name: PRESETS[0].name };
}
