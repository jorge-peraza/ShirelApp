// Colores para el modo aleatorio: tonos que existen y tienen nombre, agrupados por
// familia. No es un azar puro: cada familia sale una vez por vuelta y cada tono no
// se repite hasta agotar los de su familia. Además se le da un leve corrimiento de
// tono y luz, así que ni el mismo nombre sale idéntico dos veces.
import { hexToRgb, oklab, oklch, latentToFloat, deltaE } from './color.js';
import { PAINTS, solveRecipe, recipeHex } from './paints.js';

const FAMILIES = {
  rojos: { 'Rojo cereza': '#B8223A', 'Bermellón': '#E34234', 'Granate': '#7E2230', 'Rojo ladrillo': '#A8432F', 'Escarlata': '#CB2A1E', 'Frambuesa': '#BE3058', 'Rojo óxido': '#8E3B24', 'Sandía': '#E8505B' },
  rosas: { 'Rosa chicle': '#F08DB2', 'Rosa palo': '#D79AA2', 'Salmón': '#F58F7C', 'Fucsia': '#BE2D78', 'Rosa pastel': '#F5B6C4', 'Rosa mexicano': '#D43C7E', 'Rosa viejo': '#B56576', 'Durazno rosado': '#F3A79B' },
  naranjas: { 'Mandarina': '#F0862A', 'Calabaza': '#D6701F', 'Melocotón': '#FBB585', 'Terracota': '#C2633F', 'Albaricoque': '#F3A766', 'Naranja quemado': '#BA5214', 'Zanahoria': '#E97B2E', 'Coral': '#F9795A' },
  amarillos: { 'Mostaza': '#CFA024', 'Girasol': '#F2BC30', 'Miel': '#D6952E', 'Vainilla': '#F1DFA0', 'Maíz': '#F2D065', 'Oro viejo': '#B5892E', 'Mantequilla': '#F6E27F', 'Azafrán': '#E6A817' },
  cafes: { 'Canela': '#B06F3A', 'Chocolate': '#6B4229', 'Caramelo': '#BC7B3E', 'Avellana': '#A0774F', 'Camel': '#C29A68', 'Caoba': '#7F3C29', 'Arena': '#D6B88C', 'Nuez': '#85603F' },
  olivas: { 'Pistache': '#AAC874', 'Verde limón': '#A3CB3C', 'Verde oliva': '#7F8433', 'Musgo': '#6A793B', 'Aguacate': '#61792F', 'Verde manzana': '#82B740', 'Verde té': '#C4D69A', 'Kiwi': '#93B02E' },
  verdes: { 'Verde menta': '#9ADDAD', 'Esmeralda': '#2F9862', 'Verde bosque': '#2F683B', 'Jade': '#43A27D', 'Verde hierba': '#4F983C', 'Salvia': '#8FAE8B', 'Verde botella': '#245C46', 'Trébol': '#3C8442' },
  turquesas: { 'Turquesa': '#40B5AC', 'Aguamarina': '#81CFC4', 'Petróleo': '#23707A', 'Agua de mar': '#8CCFD6', 'Verde azulado': '#2C8A88', 'Caribe': '#2FA5B5', 'Espuma de mar': '#A6DCCB', 'Pavo real': '#1F7F8C' },
  azules: { 'Azul cielo': '#85BEE8', 'Azul cobalto': '#2C57B2', 'Azul marino': '#28396F', 'Azul acero': '#5C87AF', 'Zafiro': '#224D98', 'Azul mezclilla': '#4F74A1', 'Azul rey': '#3057C0', 'Azul bebé': '#A9CFEE' },
  indigos: { 'Índigo': '#43459A', 'Pervinca': '#8D93DB', 'Azul lavanda': '#A3AEE6', 'Violeta azulado': '#5B4FB0', 'Noche': '#33306B', 'Jacinto': '#6F78CC' },
  violetas: { 'Lavanda': '#B8A3DB', 'Uva': '#693C85', 'Berenjena': '#573352', 'Lila': '#C7A2D3', 'Amatista': '#8E60BB', 'Malva': '#A77DA4', 'Glicina': '#A98FD0', 'Violeta': '#74399A' },
  ciruelas: { 'Ciruela': '#893F73', 'Orquídea': '#C26DBB', 'Vino': '#6E2240', 'Mora': '#6B2C5C', 'Buganvilia': '#B23A8E', 'Uva rosada': '#A4527E' },
};

const KEY = 'shirel.tonos';
let bag = null;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

function load() {
  if (bag) return;
  try { bag = JSON.parse(localStorage.getItem(KEY)); } catch (_) {}
  if (!bag || !Array.isArray(bag.fam) || !bag.tones) bag = { fam: [], tones: {}, last: null };
}

function draw() {
  load();
  if (!bag.fam.length) {
    bag.fam = shuffle(Object.keys(FAMILIES));
    // que la vuelta nueva no empiece con la familia que acaba de salir
    if (bag.fam[bag.fam.length - 1] === bag.last) bag.fam.unshift(bag.fam.pop());
  }
  const fam = bag.fam.pop();
  if (!FAMILIES[fam]) return draw();
  let left = (bag.tones[fam] || []).filter(n => FAMILIES[fam][n]);
  if (!left.length) {
    left = shuffle(Object.keys(FAMILIES[fam]));
    if (left[left.length - 1] === bag.used?.[fam]) left.unshift(left.pop());
  }
  const name = left.pop();
  bag.tones[fam] = left; bag.last = fam; (bag.used ||= {})[fam] = name;
  return { name, hex: FAMILIES[fam][name] };
}

// corre un poco el tono y la luz, sin salirse de lo que su nombre promete
function vary(hex) {
  const [L, C, h] = oklch(oklab(hexToRgb(hex).map(v => v / 255)));
  const r = a => (Math.random() * 2 - 1) * a;
  return lchToRgb(L + r(0.025), C * (1 + r(0.08)), h + r(5));
}
function lchToRgb(L, C, h) {
  const a = C * Math.cos(h * Math.PI / 180), b = C * Math.sin(h * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
    .map(v => { v = Math.min(1, Math.max(0, v)); return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055); });
}
const toHex = rgb => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
const labOf = hex => oklab(hexToRgb(hex).map(v => v / 255));

// El objetivo es el color que da la receta más cercana: siempre se puede llegar al 100 %.
export function randomTarget() {
  load();
  const prev = bag.hex ? labOf(bag.hex) : null;
  let t;
  for (let i = 0; i < 12; i++) {
    const pick = draw();
    const s = solveRecipe(toHex(vary(pick.hex)));
    const hex = recipeHex(s.recipe), lab = labOf(hex);
    t = { hex, name: pick.name, recipe: s.recipe };
    const sameAsTube = PAINTS.some(p => deltaE(oklab(latentToFloat(p.lat)), lab) < 0.045);
    if (prev && deltaE(lab, prev) < 0.12) continue; // que se note el cambio
    if (deltaE(lab, labOf(pick.hex)) < 0.06 && s.recipe.length > 1 && !sameAsTube) break;
  }
  bag.hex = t.hex;
  try { localStorage.setItem(KEY, JSON.stringify(bag)); } catch (_) {}
  return t;
}

export const _families = FAMILIES; // para pruebas
