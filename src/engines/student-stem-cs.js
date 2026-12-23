import Papa from 'papaparse';
import { area, number, output, pick, text } from './common.js';

const pct = (v, d = 2) => `${(Object.is(v, -0) ? 0 : v).toFixed(d)}%`;
const num = (v, d = 4) => {
  const n = Object.is(v, -0) || Math.abs(v) < 1e-12 ? 0 : v;
  return Number(n.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d });
};

function requireFinite(value, label, { min = -Infinity, max = Infinity } = {}) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[$,%\s,]/g, ''));
  if (!Number.isFinite(n)) throw new Error(`${label} must be a valid number.`);
  if (n < min || n > max) throw new Error(`${label} must be between ${min} and ${max}.`);
  return n;
}

function parseNumList(raw, label) {
  const arr = String(raw ?? '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean).map(tok => {
    const v = Number(tok);
    if (!Number.isFinite(v)) throw new Error(`Invalid number "${tok}" in ${label}.`);
    return v;
  });
  if (!arr.length) throw new Error(`Provide numeric values for ${label}.`);
  return arr;
}

function csvReport(filename, summaryLines, rows) {
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, Papa.unparse(rows) + '\n', 'text/csv'),
  ];
}

function jsonReport(filename, summaryLines, data) {
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, JSON.stringify(data, null, 2) + '\n', 'application/json'),
  ];
}

// ============================================================================
// Complete 118-element IUPAC dataset: [Z, Symbol, Name, Mass, Group, Period, Category, EN, Config]
// ============================================================================
const ELEMENTS = [
  [1,'H','Hydrogen',1.008,1,1,'Nonmetal',2.20,'1s1'],
  [2,'He','Helium',4.0026,18,1,'Noble gas',null,'1s2'],
  [3,'Li','Lithium',6.94,1,2,'Alkali metal',0.98,'[He] 2s1'],
  [4,'Be','Beryllium',9.0122,2,2,'Alkaline earth',1.57,'[He] 2s2'],
  [5,'B','Boron',10.81,13,2,'Metalloid',2.04,'[He] 2s2 2p1'],
  [6,'C','Carbon',12.011,14,2,'Nonmetal',2.55,'[He] 2s2 2p2'],
  [7,'N','Nitrogen',14.007,15,2,'Nonmetal',3.04,'[He] 2s2 2p3'],
  [8,'O','Oxygen',15.999,16,2,'Nonmetal',3.44,'[He] 2s2 2p4'],
  [9,'F','Fluorine',18.998,17,2,'Halogen',3.98,'[He] 2s2 2p5'],
  [10,'Ne','Neon',20.180,18,2,'Noble gas',null,'[He] 2s2 2p6'],
  [11,'Na','Sodium',22.990,1,3,'Alkali metal',0.93,'[Ne] 3s1'],
  [12,'Mg','Magnesium',24.305,2,3,'Alkaline earth',1.31,'[Ne] 3s2'],
  [13,'Al','Aluminum',26.982,13,3,'Post-transition',1.61,'[Ne] 3s2 3p1'],
  [14,'Si','Silicon',28.085,14,3,'Metalloid',1.90,'[Ne] 3s2 3p2'],
  [15,'P','Phosphorus',30.974,15,3,'Nonmetal',2.19,'[Ne] 3s2 3p3'],
  [16,'S','Sulfur',32.06,16,3,'Nonmetal',2.58,'[Ne] 3s2 3p4'],
  [17,'Cl','Chlorine',35.45,17,3,'Halogen',3.16,'[Ne] 3s2 3p5'],
  [18,'Ar','Argon',39.948,18,3,'Noble gas',null,'[Ne] 3s2 3p6'],
  [19,'K','Potassium',39.098,1,4,'Alkali metal',0.82,'[Ar] 4s1'],
  [20,'Ca','Calcium',40.078,2,4,'Alkaline earth',1.00,'[Ar] 4s2'],
  [21,'Sc','Scandium',44.956,3,4,'Transition metal',1.36,'[Ar] 3d1 4s2'],
  [22,'Ti','Titanium',47.867,4,4,'Transition metal',1.54,'[Ar] 3d2 4s2'],
  [23,'V','Vanadium',50.942,5,4,'Transition metal',1.63,'[Ar] 3d3 4s2'],
  [24,'Cr','Chromium',51.996,6,4,'Transition metal',1.66,'[Ar] 3d5 4s1'],
  [25,'Mn','Manganese',54.938,7,4,'Transition metal',1.55,'[Ar] 3d5 4s2'],
  [26,'Fe','Iron',55.845,8,4,'Transition metal',1.83,'[Ar] 3d6 4s2'],
  [27,'Co','Cobalt',58.933,9,4,'Transition metal',1.88,'[Ar] 3d7 4s2'],
  [28,'Ni','Nickel',58.693,10,4,'Transition metal',1.91,'[Ar] 3d8 4s2'],
  [29,'Cu','Copper',63.546,11,4,'Transition metal',1.90,'[Ar] 3d10 4s1'],
  [30,'Zn','Zinc',65.38,12,4,'Transition metal',1.65,'[Ar] 3d10 4s2'],
  [31,'Ga','Gallium',69.723,13,4,'Post-transition',1.81,'[Ar] 3d10 4s2 4p1'],
  [32,'Ge','Germanium',72.630,14,4,'Metalloid',2.01,'[Ar] 3d10 4s2 4p2'],
  [33,'As','Arsenic',74.922,15,4,'Metalloid',2.18,'[Ar] 3d10 4s2 4p3'],
  [34,'Se','Selenium',78.971,16,4,'Nonmetal',2.55,'[Ar] 3d10 4s2 4p4'],
  [35,'Br','Bromine',79.904,17,4,'Halogen',2.96,'[Ar] 3d10 4s2 4p5'],
  [36,'Kr','Krypton',83.798,18,4,'Noble gas',3.00,'[Ar] 3d10 4s2 4p6'],
  [37,'Rb','Rubidium',85.468,1,5,'Alkali metal',0.82,'[Kr] 5s1'],
  [38,'Sr','Strontium',87.62,2,5,'Alkaline earth',0.95,'[Kr] 5s2'],
  [39,'Y','Yttrium',88.906,3,5,'Transition metal',1.22,'[Kr] 4d1 5s2'],
  [40,'Zr','Zirconium',91.224,4,5,'Transition metal',1.33,'[Kr] 4d2 5s2'],
  [41,'Nb','Niobium',92.906,5,5,'Transition metal',1.60,'[Kr] 4d4 5s1'],
  [42,'Mo','Molybdenum',95.95,6,5,'Transition metal',2.16,'[Kr] 4d5 5s1'],
  [43,'Tc','Technetium',98,7,5,'Transition metal',1.90,'[Kr] 4d5 5s2'],
  [44,'Ru','Ruthenium',101.07,8,5,'Transition metal',2.20,'[Kr] 4d7 5s1'],
  [45,'Rh','Rhodium',102.91,9,5,'Transition metal',2.28,'[Kr] 4d8 5s1'],
  [46,'Pd','Palladium',106.42,10,5,'Transition metal',2.20,'[Kr] 4d10'],
  [47,'Ag','Silver',107.87,11,5,'Transition metal',1.93,'[Kr] 4d10 5s1'],
  [48,'Cd','Cadmium',112.41,12,5,'Transition metal',1.69,'[Kr] 4d10 5s2'],
  [49,'In','Indium',114.82,13,5,'Post-transition',1.78,'[Kr] 4d10 5s2 5p1'],
  [50,'Sn','Tin',118.71,14,5,'Post-transition',1.96,'[Kr] 4d10 5s2 5p2'],
  [51,'Sb','Antimony',121.76,15,5,'Metalloid',2.05,'[Kr] 4d10 5s2 5p3'],
  [52,'Te','Tellurium',127.60,16,5,'Metalloid',2.10,'[Kr] 4d10 5s2 5p4'],
  [53,'I','Iodine',126.90,17,5,'Halogen',2.66,'[Kr] 4d10 5s2 5p5'],
  [54,'Xe','Xenon',131.29,18,5,'Noble gas',2.60,'[Kr] 4d10 5s2 5p6'],
  [55,'Cs','Cesium',132.91,1,6,'Alkali metal',0.79,'[Xe] 6s1'],
  [56,'Ba','Barium',137.33,2,6,'Alkaline earth',0.89,'[Xe] 6s2'],
  [57,'La','Lanthanum',138.91,3,6,'Lanthanide',1.10,'[Xe] 5d1 6s2'],
  [58,'Ce','Cerium',140.12,3,6,'Lanthanide',1.12,'[Xe] 4f1 5d1 6s2'],
  [59,'Pr','Praseodymium',140.91,3,6,'Lanthanide',1.13,'[Xe] 4f3 6s2'],
  [60,'Nd','Neodymium',144.24,3,6,'Lanthanide',1.14,'[Xe] 4f4 6s2'],
  [61,'Pm','Promethium',145,3,6,'Lanthanide',1.13,'[Xe] 4f5 6s2'],
  [62,'Sm','Samarium',150.36,3,6,'Lanthanide',1.17,'[Xe] 4f6 6s2'],
  [63,'Eu','Europium',151.96,3,6,'Lanthanide',1.20,'[Xe] 4f7 6s2'],
  [64,'Gd','Gadolinium',157.25,3,6,'Lanthanide',1.20,'[Xe] 4f7 5d1 6s2'],
  [65,'Tb','Terbium',158.93,3,6,'Lanthanide',1.10,'[Xe] 4f9 6s2'],
  [66,'Dy','Dysprosium',162.50,3,6,'Lanthanide',1.22,'[Xe] 4f10 6s2'],
  [67,'Ho','Holmium',164.93,3,6,'Lanthanide',1.23,'[Xe] 4f11 6s2'],
  [68,'Er','Erbium',167.26,3,6,'Lanthanide',1.24,'[Xe] 4f12 6s2'],
  [69,'Tm','Thulium',168.93,3,6,'Lanthanide',1.25,'[Xe] 4f13 6s2'],
  [70,'Yb','Ytterbium',173.05,3,6,'Lanthanide',1.10,'[Xe] 4f14 6s2'],
  [71,'Lu','Lutetium',174.97,3,6,'Lanthanide',1.27,'[Xe] 4f14 5d1 6s2'],
  [72,'Hf','Hafnium',178.49,4,6,'Transition metal',1.30,'[Xe] 4f14 5d2 6s2'],
  [73,'Ta','Tantalum',180.95,5,6,'Transition metal',1.50,'[Xe] 4f14 5d3 6s2'],
  [74,'W','Tungsten',183.84,6,6,'Transition metal',2.36,'[Xe] 4f14 5d4 6s2'],
  [75,'Re','Rhenium',186.21,7,6,'Transition metal',1.90,'[Xe] 4f14 5d5 6s2'],
  [76,'Os','Osmium',190.23,8,6,'Transition metal',2.20,'[Xe] 4f14 5d6 6s2'],
  [77,'Ir','Iridium',192.22,9,6,'Transition metal',2.20,'[Xe] 4f14 5d7 6s2'],
  [78,'Pt','Platinum',195.08,10,6,'Transition metal',2.28,'[Xe] 4f14 5d9 6s1'],
  [79,'Au','Gold',196.97,11,6,'Transition metal',2.54,'[Xe] 4f14 5d10 6s1'],
  [80,'Hg','Mercury',200.59,12,6,'Transition metal',2.00,'[Xe] 4f14 5d10 6s2'],
  [81,'Tl','Thallium',204.38,13,6,'Post-transition',1.62,'[Xe] 4f14 5d10 6s2 6p1'],
  [82,'Pb','Lead',207.2,14,6,'Post-transition',2.33,'[Xe] 4f14 5d10 6s2 6p2'],
  [83,'Bi','Bismuth',208.98,15,6,'Post-transition',2.02,'[Xe] 4f14 5d10 6s2 6p3'],
  [84,'Po','Polonium',209,16,6,'Post-transition',2.00,'[Xe] 4f14 5d10 6s2 6p4'],
  [85,'At','Astatine',210,17,6,'Halogen',2.20,'[Xe] 4f14 5d10 6s2 6p5'],
  [86,'Rn','Radon',222,18,6,'Noble gas',2.20,'[Xe] 4f14 5d10 6s2 6p6'],
  [87,'Fr','Francium',223,1,7,'Alkali metal',0.70,'[Rn] 7s1'],
  [88,'Ra','Radium',226,2,7,'Alkaline earth',0.90,'[Rn] 7s2'],
  [89,'Ac','Actinium',227,3,7,'Actinide',1.10,'[Rn] 6d1 7s2'],
  [90,'Th','Thorium',232.04,3,7,'Actinide',1.30,'[Rn] 6d2 7s2'],
  [91,'Pa','Protactinium',231.04,3,7,'Actinide',1.50,'[Rn] 5f2 6d1 7s2'],
  [92,'U','Uranium',238.03,3,7,'Actinide',1.38,'[Rn] 5f3 6d1 7s2'],
  [93,'Np','Neptunium',237,3,7,'Actinide',1.36,'[Rn] 5f4 6d1 7s2'],
  [94,'Pu','Plutonium',244,3,7,'Actinide',1.28,'[Rn] 5f6 7s2'],
  [95,'Am','Americium',243,3,7,'Actinide',1.13,'[Rn] 5f7 7s2'],
  [96,'Cm','Curium',247,3,7,'Actinide',1.28,'[Rn] 5f7 6d1 7s2'],
  [97,'Bk','Berkelium',247,3,7,'Actinide',1.30,'[Rn] 5f9 7s2'],
  [98,'Cf','Californium',251,3,7,'Actinide',1.30,'[Rn] 5f10 7s2'],
  [99,'Es','Einsteinium',252,3,7,'Actinide',1.30,'[Rn] 5f11 7s2'],
  [100,'Fm','Fermium',257,3,7,'Actinide',1.30,'[Rn] 5f12 7s2'],
  [101,'Md','Mendelevium',258,3,7,'Actinide',1.30,'[Rn] 5f13 7s2'],
  [102,'No','Nobelium',259,3,7,'Actinide',1.30,'[Rn] 5f14 7s2'],
  [103,'Lr','Lawrencium',266,3,7,'Actinide',1.30,'[Rn] 5f14 7s2 7p1'],
  [104,'Rf','Rutherfordium',267,4,7,'Transition metal',null,'[Rn] 5f14 6d2 7s2'],
  [105,'Db','Dubnium',268,5,7,'Transition metal',null,'[Rn] 5f14 6d3 7s2'],
  [106,'Sg','Seaborgium',269,6,7,'Transition metal',null,'[Rn] 5f14 6d4 7s2'],
  [107,'Bh','Bohrium',270,7,7,'Transition metal',null,'[Rn] 5f14 6d5 7s2'],
  [108,'Hs','Hassium',277,8,7,'Transition metal',null,'[Rn] 5f14 6d6 7s2'],
  [109,'Mt','Meitnerium',278,9,7,'Unknown',null,'[Rn] 5f14 6d7 7s2'],
  [110,'Ds','Darmstadtium',281,10,7,'Unknown',null,'[Rn] 5f14 6d8 7s2'],
  [111,'Rg','Roentgenium',282,11,7,'Unknown',null,'[Rn] 5f14 6d9 7s2'],
  [112,'Cn','Copernicium',285,12,7,'Transition metal',null,'[Rn] 5f14 6d10 7s2'],
  [113,'Nh','Nihonium',286,13,7,'Unknown',null,'[Rn] 5f14 6d10 7s2 7p1'],
  [114,'Fl','Flerovium',289,14,7,'Post-transition',null,'[Rn] 5f14 6d10 7s2 7p2'],
  [115,'Mc','Moscovium',290,15,7,'Unknown',null,'[Rn] 5f14 6d10 7s2 7p3'],
  [116,'Lv','Livermorium',293,16,7,'Unknown',null,'[Rn] 5f14 6d10 7s2 7p4'],
  [117,'Ts','Tennessine',294,17,7,'Unknown',null,'[Rn] 5f14 6d10 7s2 7p5'],
  [118,'Og','Oganesson',294,18,7,'Noble gas',null,'[Rn] 5f14 6d10 7s2 7p6'],
];

const ELEM_BY_SYM = new Map(ELEMENTS.map(e => [e[1], e]));
const ELEM_BY_Z = new Map(ELEMENTS.map(e => [e[0], e]));
const ELEM_BY_NAME = new Map(ELEMENTS.map(e => [e[2].toLowerCase(), e]));

function parseFormulaPart(str) {
  let i = 0;
  function parseGroup(stopChar = '') {
    const counts = new Map();
    while (i < str.length) {
      const ch = str[i];
      if (ch === stopChar) { i++; return counts; }
      if (ch === '(' || ch === '[') {
        i++;
        const inner = parseGroup(ch === '(' ? ')' : ']');
        let multStr = '';
        while (i < str.length && /\d/.test(str[i])) multStr += str[i++];
        const mult = multStr ? Number(multStr) : 1;
        for (const [el, c] of inner) counts.set(el, (counts.get(el) ?? 0) + c * mult);
      } else if (/[A-Z]/.test(ch)) {
        let sym = str[i++];
        while (i < str.length && /[a-z]/.test(str[i])) sym += str[i++];
        if (!ELEM_BY_SYM.has(sym)) throw new Error(`Unknown element symbol "${sym}" in "${str}".`);
        let cntStr = '';
        while (i < str.length && /\d/.test(str[i])) cntStr += str[i++];
        const cnt = cntStr ? Number(cntStr) : 1;
        counts.set(sym, (counts.get(sym) ?? 0) + cnt);
      } else {
        throw new Error(`Unexpected character "${ch}" in chemical formula "${str}".`);
      }
    }
    if (stopChar) throw new Error(`Unclosed bracket in "${str}".`);
    return counts;
  }
  return parseGroup('');
}

function parseFormula(raw) {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!cleaned) throw new Error('Enter a chemical formula.');
  const parts = cleaned.split(/[·•*\.]/);
  const total = new Map();
  for (const part of parts) {
    if (!part) continue;
    const m = part.match(/^(\d+)(.+)$/);
    const mult = m ? Number(m[1]) : 1;
    const body = m ? m[2] : part;
    const counts = parseFormulaPart(body);
    for (const [el, c] of counts) total.set(el, (total.get(el) ?? 0) + c * mult);
  }
  if (!total.size) throw new Error(`Could not parse formula "${raw}".`);
  return total;
}

function molarMassOf(counts) {
  let mass = 0;
  for (const [sym, cnt] of counts) mass += ELEM_BY_SYM.get(sym)[3] * cnt;
  return mass;
}

// Exact BigInt rational arithmetic for chemical equation balancing
const bgcd = (a, b) => {
  let x = a < 0n ? -a : a, y = b < 0n ? -b : b;
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return x === 0n ? 1n : x;
};
const blcm = (a, b) => (a / bgcd(a, b)) * b;
const frac = (n, d = 1n) => {
  if (d === 0n) throw new Error('Division by zero in matrix solver.');
  if (d < 0n) { n = -n; d = -d; }
  const g = bgcd(n, d);
  return [n / g, d / g];
};
const fSub = ([a, b], [c, d]) => frac(a * d - c * b, b * d);
const fMul = ([a, b], [c, d]) => frac(a * c, b * d);
const fDiv = ([a, b], [c, d]) => frac(a * d, b * c);

// 13. Chemical Equation Balancer & Stoichiometry Calculator
const chemicalEquationBalancer = {
  action: 'Balance Equation',
  fields: [
    text('equation', 'Unbalanced chemical equation (use -> or =)', 'KMnO4 + HCl -> KCl + MnCl2 + H2O + Cl2'),
    number('firstReactantGrams', 'Optional mass of 1st reactant (g, for stoichiometry)', 0, 0, 1e9),
  ],
  run(values) {
    const raw = String(values.equation ?? '').trim();
    const sides = raw.split(/->|=>|→|=/);
    if (sides.length !== 2) throw new Error('Equation must contain one arrow ("->" or "=") separating reactants and products.');
    const reactants = sides[0].split('+').map(s => s.trim()).filter(Boolean);
    const products = sides[1].split('+').map(s => s.trim()).filter(Boolean);
    if (!reactants.length || !products.length) throw new Error('Include at least one reactant and one product.');

    const species = [...reactants, ...products];
    const parsed = species.map(parseFormula);
    const elemList = [...new Set(parsed.flatMap(m => [...m.keys()]))];
    const rows = elemList.length;
    const cols = species.length;

    // Build rational matrix A (rows x cols) where reactants are + and products are -
    const M = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => {
        const cnt = BigInt(parsed[c].get(elemList[r]) ?? 0);
        return frac(c < reactants.length ? cnt : -cnt, 1n);
      }),
    );

    // RREF
    let pivotRow = 0;
    const pivotCols = [];
    for (let c = 0; c < cols && pivotRow < rows; c++) {
      let r = pivotRow;
      while (r < rows && M[r][c][0] === 0n) r++;
      if (r === rows) continue;
      [M[pivotRow], M[r]] = [M[r], M[pivotRow]];
      const pv = M[pivotRow][c];
      for (let j = c; j < cols; j++) M[pivotRow][j] = fDiv(M[pivotRow][j], pv);
      for (let i = 0; i < rows; i++) {
        if (i !== pivotRow && M[i][c][0] !== 0n) {
          const f = M[i][c];
          for (let j = c; j < cols; j++) M[i][j] = fSub(M[i][j], fMul(f, M[pivotRow][j]));
        }
      }
      pivotCols.push(c);
      pivotRow++;
    }

    const freeCols = [];
    for (let c = 0; c < cols; c++) if (!pivotCols.includes(c)) freeCols.push(c);
    if (freeCols.length !== 1) {
      throw new Error(freeCols.length === 0
        ? 'Equation has no non-trivial balance solution (check element formulas).'
        : 'Equation has multiple independent solutions (underdetermined system).');
    }

    const freeCol = freeCols[0];
    const sol = Array.from({ length: cols }, () => frac(0n, 1n));
    sol[freeCol] = frac(1n, 1n);
    for (let i = 0; i < pivotCols.length; i++) {
      const pc = pivotCols[i];
      sol[pc] = frac(-M[i][freeCol][0], M[i][freeCol][1]);
    }

    let commonDen = 1n;
    for (const [, d] of sol) commonDen = blcm(commonDen, d);
    let ints = sol.map(([n, d]) => (n * commonDen) / d);
    if (ints[0] < 0n) ints = ints.map(x => -x);
    if (ints.some(x => x <= 0n)) throw new Error('Could not find strictly positive integer coefficients (check reactants/products).');
    let g = ints[0];
    for (const x of ints) g = bgcd(g, x);
    const coeffs = ints.map(x => Number(x / g));

    const fmtSide = (list, offset) => list.map((sp, i) => `${coeffs[offset + i] === 1 ? '' : coeffs[offset + i]}${sp}`).join(' + ');
    const balanced = `${fmtSide(reactants, 0)} -> ${fmtSide(products, reactants.length)}`;

    const grams0 = requireFinite(values.firstReactantGrams ?? 0, 'First reactant mass (g)', { min: 0 });
    const mm0 = molarMassOf(parsed[0]);
    const baseMoles = grams0 > 0 ? (grams0 / mm0) / coeffs[0] : null;

    const table = species.map((sp, i) => {
      const mm = molarMassOf(parsed[i]);
      const moles = baseMoles !== null ? baseMoles * coeffs[i] : null;
      return {
        Side: i < reactants.length ? 'Reactant' : 'Product',
        Species: sp,
        Coefficient: coeffs[i],
        MolarMass_g_mol: mm.toFixed(3),
        ...(moles !== null ? { StoichMoles: moles.toFixed(4), StoichGrams: (moles * mm).toFixed(3) } : {}),
      };
    });

    const summary = [
      `Balanced Equation: ${balanced}`,
      `Coefficients: [${coeffs.join(', ')}] | Elements Balanced: ${elemList.join(', ')}`,
      ...(grams0 > 0 ? [`Stoichiometry from ${grams0} g ${reactants[0]} (${(grams0 / mm0).toFixed(4)} mol): ${table.filter(r => r.Side === 'Product').map(r => `${r.Species} = ${r.StoichGrams} g`).join(', ')}`] : []),
    ];
    return csvReport('balanced-equation.csv', summary, table);
  },
};

// 14. Periodic Table & Chemical Formula Molar Mass Explorer
const molarMassPeriodicExplorer = {
  action: 'Inspect Formula or Element',
  fields: [
    text('query', 'Chemical formula (e.g. CuSO4·5H2O, Ca(OH)2) OR element name/symbol/atomic #', 'CuSO4·5H2O'),
  ],
  run(values) {
    const q = String(values.query ?? '').trim();
    if (!q) throw new Error('Enter a chemical formula, element symbol, element name, or atomic number (1–118).');

    // Check atomic number or element name/symbol first
    const byZ = /^\d+$/.test(q) ? ELEM_BY_Z.get(Number(q)) : null;
    const byName = ELEM_BY_NAME.get(q.toLowerCase());
    const bySym = ELEM_BY_SYM.get(q);
    const elem = byZ || byName || bySym;

    if (elem && (byZ || byName || q === elem[1])) {
      const [z, sym, name, mass, group, period, category, en, config] = elem;
      const data = { atomicNumber: z, symbol: sym, name, atomicMass: mass, group, period, category, electronegativity: en, electronConfiguration: config };
      const summary = [
        `${name} (${sym}) — Atomic #${z} | Atomic Mass: ${mass} g/mol`,
        `Category: ${category} | Group: ${group}, Period: ${period} | Electronegativity: ${en ?? 'N/A'}`,
        `Electron Configuration: ${config}`,
      ];
      return jsonReport(`element-${sym.toLowerCase()}.json`, summary, data);
    }

    const counts = parseFormula(q);
    const totalMass = molarMassOf(counts);
    const rows = [...counts.entries()].map(([sym, count]) => {
      const e = ELEM_BY_SYM.get(sym);
      const subtotal = e[3] * count;
      return {
        Element: e[2],
        Symbol: sym,
        AtomicNumber: e[0],
        Count: count,
        AtomicMass: e[3].toFixed(4),
        SubtotalMass: subtotal.toFixed(4),
        MassPercent: ((subtotal / totalMass) * 100).toFixed(2),
      };
    });

    const summary = [
      `Formula: ${q} | Molar Mass: ${totalMass.toFixed(4)} g/mol`,
      `Composition: ${rows.map(r => `${r.Symbol}: ${r.MassPercent}% (${r.Count}×)`).join(' | ')}`,
    ];
    return csvReport('molar-mass-composition.csv', summary, rows);
  },
};

// 15. Solution Molarity, Dilution (C1V1=C2V2) & pH/Buffer Lab
const solutionDilutionPhLab = {
  action: 'Calculate Lab Solution',
  fields: [
    pick('mode', 'Lab calculation', ['Dilution (C1V1 = C2V2)', 'Molarity Mass Prep', 'Strong Acid / Base pH', 'Henderson-Hasselbalch Buffer pH']),
    number('c1', 'Stock concentration C1 (M) or Acid/Base Molarity', 2.0, 1e-12, 1e6),
    number('c2', 'Target concentration C2 (M) or Conjugate Base [A-] (M)', 0.25, 1e-12, 1e6),
    number('v2Ml', 'Target final volume V2 (mL)', 250, 1e-6, 1e9),
    number('molarMass', 'Solute molar mass (g/mol, Molarity Prep mode)', 58.44, 0.1, 1e6),
    pick('acidOrBase', 'Strong Acid or Strong Base (pH mode)', ['Strong Acid (H+)', 'Strong Base (OH-)']),
    number('pKa', 'Acid pKa (Buffer mode, e.g. 4.76 for acetic acid)', 4.76, -10, 20),
  ],
  run(values) {
    const mode = values.mode || 'Dilution (C1V1 = C2V2)';
    if (mode === 'Dilution (C1V1 = C2V2)') {
      const c1 = requireFinite(values.c1, 'Stock concentration C1', { min: 1e-12 });
      const c2 = requireFinite(values.c2, 'Target concentration C2', { min: 1e-12 });
      const v2 = requireFinite(values.v2Ml, 'Final volume V2 (mL)', { min: 1e-6 });
      if (c2 > c1) throw new Error('Target concentration C2 cannot exceed stock concentration C1.');
      const v1 = (c2 * v2) / c1;
      const solvent = v2 - v1;
      const factor = c1 / c2;
      const data = { mode: 'dilution', c1_M: c1, c2_M: c2, v2_mL: v2, stockVolume_mL: Number(v1.toFixed(4)), solventToAdd_mL: Number(solvent.toFixed(4)), dilutionFactor: Number(factor.toFixed(3)) };
      const summary = [
        `Dilution Plan (${c1} M → ${c2} M in ${v2} mL, ${factor.toFixed(2)}× dilution):`,
        `Measure ${v1.toFixed(3)} mL of stock solution + add ${solvent.toFixed(3)} mL solvent.`,
      ];
      return jsonReport('solution-dilution.json', summary, data);
    }
    if (mode === 'Molarity Mass Prep') {
      const targetM = requireFinite(values.c2, 'Target molarity (M)', { min: 1e-12 });
      const vMl = requireFinite(values.v2Ml, 'Target volume (mL)', { min: 1e-6 });
      const mm = requireFinite(values.molarMass, 'Molar mass (g/mol)', { min: 0.1 });
      const moles = targetM * (vMl / 1000);
      const grams = moles * mm;
      const data = { mode: 'molarity_prep', molarity_M: targetM, volume_mL: vMl, molarMass_g_mol: mm, molesRequired: Number(moles.toFixed(6)), massRequired_g: Number(grams.toFixed(4)) };
      const summary = [
        `To prepare ${vMl} mL of ${targetM} M solution (MW = ${mm} g/mol):`,
        `Weigh ${grams.toFixed(4)} g of solute (${moles.toFixed(5)} mol) and dilute to ${vMl} mL.`,
      ];
      return jsonReport('molarity-prep.json', summary, data);
    }
    if (mode === 'Strong Acid / Base pH') {
      const conc = requireFinite(values.c1, 'Molarity (M)', { min: 1e-12, max: 100 });
      const isBase = (values.acidOrBase || '').includes('Base');
      const pH = isBase ? 14 + Math.log10(conc) : -Math.log10(conc);
      const pOH = 14 - pH;
      const data = { mode: 'strong_ph', type: isBase ? 'Strong Base' : 'Strong Acid', molarity_M: conc, pH: Number(pH.toFixed(4)), pOH: Number(pOH.toFixed(4)) };
      return jsonReport('ph-result.json', [`${data.type} @ ${conc} M → pH = ${pH.toFixed(3)} | pOH = ${pOH.toFixed(3)}`], data);
    }
    const acid = requireFinite(values.c1, 'Weak acid [HA] (M)', { min: 1e-12 });
    const base = requireFinite(values.c2, 'Conjugate base [A-] (M)', { min: 1e-12 });
    const pKa = requireFinite(values.pKa, 'pKa', { min: -10, max: 20 });
    const ratio = base / acid;
    const pH = pKa + Math.log10(ratio);
    const data = { mode: 'buffer_ph', pKa, acid_M: acid, conjugateBase_M: base, ratio: Number(ratio.toFixed(4)), pH: Number(pH.toFixed(4)), pOH: Number((14 - pH).toFixed(4)) };
    return jsonReport('buffer-ph.json', [`Henderson-Hasselbalch Buffer: pH = ${pH.toFixed(3)} (pKa ${pKa} + log10(${base}/${acid})) | pOH = ${(14 - pH).toFixed(3)}`], data);
  },
};

// Safe recursive-descent math expression evaluator (zero eval / Function)
function evaluateMathExpr(expr, vars) {
  const src = String(expr ?? '').trim();
  if (!src) throw new Error('Enter a mathematical formula.');
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    if (/[0-9.]/.test(src[i])) {
      let s = '';
      while (i < src.length && /[0-9.eE]/.test(src[i])) {
        if ((src[i] === 'e' || src[i] === 'E') && (src[i + 1] === '+' || src[i + 1] === '-')) {
          s += src[i] + src[i + 1]; i += 2; continue;
        }
        s += src[i++];
      }
      const v = Number(s);
      if (!Number.isFinite(v)) throw new Error(`Invalid number "${s}" in formula.`);
      tokens.push({ t: 'num', v });
    } else if (/[A-Za-z_]/.test(src[i])) {
      let s = '';
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) s += src[i++];
      tokens.push({ t: 'id', v: s });
    } else if ('+-*/^(),'.includes(src[i])) {
      tokens.push({ t: 'op', v: src[i++] });
    } else {
      throw new Error(`Unsupported character "${src[i]}" in formula.`);
    }
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const FNS = { sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10 };

  function parseAdd() {
    let left = parseMul();
    while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = next().v;
      const right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseMul() {
    let left = parsePow();
    while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) {
      const op = next().v;
      const right = parsePow();
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }
  function parsePow() {
    let base = parseUnary();
    if (peek()?.t === 'op' && peek().v === '^') {
      next();
      base = Math.pow(base, parsePow());
    }
    return base;
  }
  function parseUnary() {
    if (peek()?.t === 'op' && peek().v === '-') { next(); return -parseUnary(); }
    if (peek()?.t === 'op' && peek().v === '+') { next(); return parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    const tok = next();
    if (!tok) throw new Error('Unexpected end of formula.');
    if (tok.t === 'num') return tok.v;
    if (tok.t === 'op' && tok.v === '(') {
      const val = parseAdd();
      if (next()?.v !== ')') throw new Error('Missing closing parenthesis ")".');
      return val;
    }
    if (tok.t === 'id') {
      if (peek()?.t === 'op' && peek().v === '(') {
        const fn = FNS[tok.v.toLowerCase()];
        if (!fn) throw new Error(`Unknown function "${tok.v}".`);
        next();
        const arg = parseAdd();
        if (next()?.v !== ')') throw new Error(`Missing closing ")" for ${tok.v}().`);
        return fn(arg);
      }
      if (tok.v.toLowerCase() === 'pi') return Math.PI;
      if (tok.v === 'e') return Math.E;
      if (Object.hasOwn(vars, tok.v)) return vars[tok.v];
      throw new Error(`Unknown variable "${tok.v}". Define it in the Variables CSV.`);
    }
    throw new Error(`Unexpected token "${tok.v}".`);
  }
  const val = parseAdd();
  if (pos < tokens.length) throw new Error(`Unexpected trailing token "${tokens[pos].v}".`);
  if (!Number.isFinite(val)) throw new Error('Formula evaluated to a non-finite value (check division by zero or domain).');
  return val;
}

// 16. Lab Measurement Uncertainty & Error Propagation Calculator
const SAMPLE_UNC_VARS = `Variable,Value,Uncertainty
m,2.50,0.02
v,4.20,0.05`;

const uncertaintyPropagation = {
  action: 'Propagate Uncertainty',
  fields: [
    text('formula', 'Formula (supports + - * / ^ sin cos tan sqrt ln log exp pi e)', '0.5 * m * v^2'),
    area('variablesCsv', 'Measurements (CSV: Variable,Value,Uncertainty)', SAMPLE_UNC_VARS),
  ],
  run(values) {
    const parsed = Papa.parse(String(values.variablesCsv ?? '').trim(), { header: true, skipEmptyLines: 'greedy', transformHeader: h => h.trim() });
    const rows = parsed.data.filter(r => Object.values(r).some(v => String(v ?? '').trim() !== ''));
    if (!rows.length) throw new Error('Provide at least one variable row (Variable,Value,Uncertainty).');

    const vars = {};
    const uncs = [];
    for (const r of rows) {
      const name = String(r.Variable ?? r.variable ?? r.Name ?? '').trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid variable name "${name}".`);
      const val = requireFinite(r.Value ?? r.value, `${name} Value`);
      const u = requireFinite(r.Uncertainty ?? r.uncertainty ?? 0, `${name} Uncertainty`, { min: 0 });
      vars[name] = val;
      uncs.push({ name, val, u });
    }

    const central = evaluateMathExpr(values.formula, vars);
    let variance = 0;
    const contribs = uncs.map(({ name, val, u }) => {
      const h = Math.max(1e-7, Math.abs(val) * 1e-6);
      const fPlus = evaluateMathExpr(values.formula, { ...vars, [name]: val + h });
      const fMinus = evaluateMathExpr(values.formula, { ...vars, [name]: val - h });
      const df = (fPlus - fMinus) / (2 * h);
      const termVar = (df * u) ** 2;
      variance += termVar;
      return { name, val, u, partial: df, termVar };
    });

    const absUnc = Math.sqrt(variance);
    const relPct = Math.abs(central) > 1e-12 ? (absUnc / Math.abs(central)) * 100 : 0;
    const outRows = contribs.map(c => ({
      Variable: c.name,
      Value: c.val,
      Uncertainty: c.u,
      PartialDerivative: c.partial.toPrecision(5),
      ContributionPct: variance > 0 ? ((c.termVar / variance) * 100).toFixed(2) : '0.00',
    }));

    const summary = [
      `Formula: ${values.formula}`,
      `Result: ${central.toPrecision(6)} ± ${absUnc.toPrecision(3)} (Relative Uncertainty: ${pct(relPct)})`,
      `Variance Contributions: ${outRows.map(r => `${r.Variable}: ${r.ContributionPct}%`).join(' | ')}`,
    ];
    return csvReport('uncertainty-propagation.csv', summary, outRows);
  },
};

// 17. Significant Figures & Scientific Notation Calculator
function countSigFigs(raw) {
  const s = String(raw ?? '').trim().replace(/^[+-]/, '');
  if (!/^\d*\.?\d+(?:[eE][+-]?\d+)?$/.test(s)) throw new Error(`Invalid numeric string "${raw}".`);
  const [mantissa] = s.split(/[eE]/);
  if (mantissa.includes('.')) {
    const stripped = mantissa.replace('.', '').replace(/^0+/, '');
    return stripped.length || 1;
  }
  const stripped = mantissa.replace(/^0+/, '').replace(/0+$/, '');
  return stripped.length || 1;
}

function decimalsAfterPoint(raw) {
  const s = String(raw ?? '').trim().split(/[eE]/)[0];
  const idx = s.indexOf('.');
  return idx === -1 ? 0 : s.length - idx - 1;
}

const significantFiguresCalculator = {
  action: 'Calculate Sig Figs',
  fields: [
    text('valueA', 'Number A', '0.004520'),
    pick('operation', 'Operation', ['Inspect & Round A', 'A + B', 'A - B', 'A * B', 'A / B']),
    text('valueB', 'Number B (for arithmetic operations)', '12.3'),
    number('roundTo', 'Round to N significant figures (Inspect mode)', 3, 1, 15, 1),
  ],
  run(values) {
    const aRaw = String(values.valueA ?? '').trim();
    const sfA = countSigFigs(aRaw);
    const aNum = Number(aRaw);
    const op = values.operation || 'Inspect & Round A';

    if (op === 'Inspect & Round A') {
      const n = Math.round(requireFinite(values.roundTo ?? 3, 'Round to sig figs', { min: 1, max: 15 }));
      const rounded = Number(aNum.toPrecision(n));
      const sci = aNum.toExponential(Math.max(0, n - 1));
      const exp3 = aNum === 0 ? 0 : Math.floor(Math.log10(Math.abs(aNum)) / 3) * 3;
      const eng = aNum === 0 ? '0' : `${(aNum / 10 ** exp3).toPrecision(n)}e${exp3 >= 0 ? '+' : ''}${exp3}`;
      const data = { input: aRaw, numericValue: aNum, significantFigures: sfA, roundedToSigFigs: n, roundedString: aNum.toPrecision(n), scientificNotation: sci, engineeringNotation: eng };
      return jsonReport('sig-figs.json', [
        `Input: ${aRaw} → ${sfA} significant figure(s)`,
        `Rounded (${n} sf): ${aNum.toPrecision(n)} | Scientific: ${sci} | Engineering: ${eng}`,
      ], data);
    }

    const bRaw = String(values.valueB ?? '').trim();
    const sfB = countSigFigs(bRaw);
    const bNum = Number(bRaw);
    let exact, formatted, rule;
    if (op === 'A + B' || op === 'A - B') {
      exact = op === 'A + B' ? aNum + bNum : aNum - bNum;
      const dec = Math.min(decimalsAfterPoint(aRaw), decimalsAfterPoint(bRaw));
      formatted = exact.toFixed(dec);
      rule = `Addition/subtraction rounded to ${dec} decimal place(s)`;
    } else {
      if (op === 'A / B' && bNum === 0) throw new Error('Cannot divide by zero.');
      exact = op === 'A * B' ? aNum * bNum : aNum / bNum;
      const sf = Math.min(sfA, sfB);
      formatted = exact.toPrecision(sf);
      rule = `Multiplication/division rounded to ${sf} significant figure(s)`;
    }
    const data = { a: aRaw, sigFigsA: sfA, b: bRaw, sigFigsB: sfB, operation: op, exactResult: exact, sigFigResult: formatted, rule };
    return jsonReport('sig-figs-arithmetic.json', [
      `${aRaw} (${sfA} sf) ${op.slice(2, 3)} ${bRaw} (${sfB} sf) = ${formatted}`,
      `Exact: ${exact} | Rule: ${rule}`,
    ], data);
  },
};

// Special math functions for exact p-values (Lanczos logGamma, regularized incomplete beta & gamma)
function logGamma(z) {
  const g = 7;
  const p = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a, b, x) {
  const maxIter = 200, eps = 3e-12;
  let qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function betaReg(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}

const tTwoTailP = (t, df) => betaReg(df / (df + t * t), df / 2, 0.5);
const fUpperP = (f, d1, d2) => (f <= 0 ? 1 : betaReg(d2 / (d2 + d1 * f), d2 / 2, d1 / 2));

function chiSqUpperP(x, k) {
  if (x <= 0) return 1;
  const a = k / 2, xx = x / 2;
  if (xx < a + 1) {
    let ap = a, sum = 1 / a, del = sum;
    for (let n = 1; n <= 200; n++) { ap += 1; del *= xx / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; }
    return Math.max(0, 1 - sum * Math.exp(-xx + a * Math.log(xx) - logGamma(a)));
  }
  let b = xx + 1 - a, c = 1e30, d = 1 / b, h = d;
  for (let i = 1; i <= 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return Math.max(0, Math.min(1, Math.exp(-xx + a * Math.log(xx) - logGamma(a)) * h));
}

function tCritical(alphaTwoTail, df) {
  let lo = 0, hi = 100;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (tTwoTailP(mid, df) > alphaTwoTail) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

const meanOf = a => a.reduce((s, x) => s + x, 0) / a.length;
const sampleVar = a => {
  const m = meanOf(a);
  return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1);
};

// 18. Statistical Hypothesis Test & One-Way ANOVA Calculator
const hypothesisTestCalculator = {
  action: 'Run Hypothesis Test',
  fields: [
    pick('testType', 'Statistical test', ['Two-Sample Welch t-Test', 'One-Sample t-Test', 'Paired t-Test', 'One-Way ANOVA (lines = groups)', 'Chi-Square Goodness-of-Fit']),
    number('alpha', 'Significance level α', 0.05, 0.0001, 0.5),
    number('nullMean', 'Hypothesized mean μ₀ (One-Sample t-Test)', 100, -1e9, 1e9),
    area('sampleA', 'Sample A (or all ANOVA groups, one group per line; or Observed counts for χ²)', '84, 88, 91, 86, 89, 93, 87'),
    area('sampleB', 'Sample B (Welch/Paired t-Test; or Expected counts for χ²)', '78, 81, 83, 79, 80, 84, 82'),
  ],
  run(values) {
    const type = values.testType || 'Two-Sample Welch t-Test';
    const alpha = requireFinite(values.alpha ?? 0.05, 'Alpha', { min: 0.0001, max: 0.5 });

    if (type === 'One-Sample t-Test') {
      const a = parseNumList(values.sampleA, 'Sample A');
      if (a.length < 2) throw new Error('One-Sample t-Test requires at least 2 observations.');
      const mu0 = requireFinite(values.nullMean ?? 0, 'Null mean');
      const m = meanOf(a), v = sampleVar(a), se = Math.sqrt(v / a.length);
      const t = se > 0 ? (m - mu0) / se : 0;
      const df = a.length - 1;
      const p = tTwoTailP(t, df);
      const d = Math.sqrt(v) > 0 ? (m - mu0) / Math.sqrt(v) : 0;
      const data = { test: type, n: a.length, mean: Number(m.toFixed(4)), sd: Number(Math.sqrt(v).toFixed(4)), nullMean: mu0, tStat: Number(t.toFixed(4)), df, pValue: Number(p.toFixed(6)), cohensD: Number(d.toFixed(4)), rejectNull: p < alpha };
      return jsonReport('hypothesis-test.json', [
        `One-Sample t-Test: t(${df}) = ${t.toFixed(4)}, p = ${p.toFixed(5)} (α = ${alpha}) → ${p < alpha ? 'Reject H₀' : 'Fail to reject H₀'}`,
        `Mean = ${m.toFixed(3)} vs. μ₀ = ${mu0} | Cohen's d = ${d.toFixed(3)}`,
      ], data);
    }

    if (type === 'Two-Sample Welch t-Test') {
      const a = parseNumList(values.sampleA, 'Sample A');
      const b = parseNumList(values.sampleB, 'Sample B');
      if (a.length < 2 || b.length < 2) throw new Error('Each sample requires at least 2 values.');
      const m1 = meanOf(a), m2 = meanOf(b), v1 = sampleVar(a), v2 = sampleVar(b);
      const se2 = v1 / a.length + v2 / b.length;
      const t = se2 > 0 ? (m1 - m2) / Math.sqrt(se2) : 0;
      const df = se2 > 0 ? (se2 ** 2) / (((v1 / a.length) ** 2) / (a.length - 1) + ((v2 / b.length) ** 2) / (b.length - 1)) : a.length + b.length - 2;
      const p = tTwoTailP(t, df);
      const data = { test: type, meanA: Number(m1.toFixed(4)), meanB: Number(m2.toFixed(4)), diff: Number((m1 - m2).toFixed(4)), tStat: Number(t.toFixed(4)), df: Number(df.toFixed(2)), pValue: Number(p.toFixed(6)), rejectNull: p < alpha };
      return jsonReport('hypothesis-test.json', [
        `Welch t-Test: t(${df.toFixed(2)}) = ${t.toFixed(4)}, p = ${p.toFixed(5)} (α = ${alpha}) → ${p < alpha ? 'Reject H₀ (significant difference)' : 'Fail to reject H₀'}`,
        `Mean A = ${m1.toFixed(3)} (n=${a.length}) | Mean B = ${m2.toFixed(3)} (n=${b.length}) | Diff = ${(m1 - m2).toFixed(3)}`,
      ], data);
    }

    if (type === 'Paired t-Test') {
      const a = parseNumList(values.sampleA, 'Sample A');
      const b = parseNumList(values.sampleB, 'Sample B');
      if (a.length !== b.length || a.length < 2) throw new Error('Paired t-Test requires equal-length samples with at least 2 pairs.');
      const diffs = a.map((x, i) => x - b[i]);
      const m = meanOf(diffs), v = sampleVar(diffs), se = Math.sqrt(v / diffs.length);
      const t = se > 0 ? m / se : 0;
      const df = diffs.length - 1;
      const p = tTwoTailP(t, df);
      const data = { test: type, pairs: diffs.length, meanDiff: Number(m.toFixed(4)), sdDiff: Number(Math.sqrt(v).toFixed(4)), tStat: Number(t.toFixed(4)), df, pValue: Number(p.toFixed(6)), rejectNull: p < alpha };
      return jsonReport('hypothesis-test.json', [
        `Paired t-Test: t(${df}) = ${t.toFixed(4)}, p = ${p.toFixed(5)} (α = ${alpha}) → ${p < alpha ? 'Reject H₀' : 'Fail to reject H₀'}`,
        `Mean Difference (A − B) = ${m.toFixed(4)} across ${diffs.length} pairs`,
      ], data);
    }

    if (type.startsWith('One-Way ANOVA')) {
      const groupLines = String(values.sampleA ?? '').split(/\n+/).map(s => s.trim()).filter(Boolean);
      const groups = groupLines.map((ln, i) => parseNumList(ln, `Group ${i + 1}`));
      if (groups.length < 2) throw new Error('One-Way ANOVA requires at least 2 groups (enter one group per line in Sample A).');
      const all = groups.flat();
      const grandMean = meanOf(all);
      const k = groups.length, N = all.length;
      if (N <= k) throw new Error('Total observations must exceed the number of groups.');
      const ssBetween = groups.reduce((s, g) => s + g.length * (meanOf(g) - grandMean) ** 2, 0);
      const ssWithin = groups.reduce((s, g) => { const mg = meanOf(g); return s + g.reduce((a, x) => a + (x - mg) ** 2, 0); }, 0);
      const df1 = k - 1, df2 = N - k;
      const msBetween = ssBetween / df1, msWithin = ssWithin / df2;
      const F = msWithin > 0 ? msBetween / msWithin : Infinity;
      const p = Number.isFinite(F) ? fUpperP(F, df1, df2) : 0;
      const etaSq = (ssBetween + ssWithin) > 0 ? ssBetween / (ssBetween + ssWithin) : 0;
      const data = { test: 'One-Way ANOVA', groups: k, totalN: N, fStat: Number(F.toFixed(4)), dfBetween: df1, dfWithin: df2, pValue: Number(p.toFixed(6)), etaSquared: Number(etaSq.toFixed(4)), rejectNull: p < alpha };
      return jsonReport('anova-result.json', [
        `One-Way ANOVA: F(${df1}, ${df2}) = ${F.toFixed(4)}, p = ${p.toFixed(5)} (α = ${alpha}) → ${p < alpha ? 'Reject H₀ (group means differ)' : 'Fail to reject H₀'}`,
        `Effect Size η² = ${etaSq.toFixed(4)} across ${k} groups (N = ${N})`,
      ], data);
    }

    const obs = parseNumList(values.sampleA, 'Observed counts');
    const exp = parseNumList(values.sampleB, 'Expected counts');
    if (obs.length !== exp.length || obs.length < 2) throw new Error('Observed and Expected counts must have the same length (>= 2).');
    if (exp.some(e => e <= 0)) throw new Error('All Expected counts must be positive.');
    const chi2 = obs.reduce((s, o, i) => s + ((o - exp[i]) ** 2) / exp[i], 0);
    const df = obs.length - 1;
    const p = chiSqUpperP(chi2, df);
    const data = { test: 'Chi-Square Goodness-of-Fit', chiSquare: Number(chi2.toFixed(4)), df, pValue: Number(p.toFixed(6)), rejectNull: p < alpha };
    return jsonReport('chi-square-result.json', [
      `Chi-Square Test: χ²(${df}) = ${chi2.toFixed(4)}, p = ${p.toFixed(5)} (α = ${alpha}) → ${p < alpha ? 'Reject H₀' : 'Fail to reject H₀'}`,
    ], data);
  },
};

// 19. Confidence Interval, Margin of Error & Bayes' Theorem Calculator
const Z_CONF = { '90%': 1.6448536, '95%': 1.959964, '99%': 2.5758293 };

const confidenceIntervalCalculator = {
  action: 'Calculate CI / Bayes',
  fields: [
    pick('mode', 'Calculation mode', ['Mean CI (t-interval)', 'Proportion CI (Wilson)', 'Bayes Theorem (Diagnostic Test)']),
    pick('confidence', 'Confidence level', ['95%', '90%', '99%']),
    number('sampleMean', 'Sample mean (Mean CI) OR Successes (Proportion CI)', 74.5, -1e9, 1e9),
    number('sampleSd', 'Sample std. dev. (Mean CI)', 8.2, 0, 1e9),
    number('sampleSize', 'Sample size n (Mean / Proportion CI)', 40, 2, 1e9, 1),
    number('priorPct', 'Prior prevalence % (Bayes mode)', 2, 0.001, 99.999),
    number('sensitivityPct', 'Test sensitivity P(+|D) % (Bayes mode)', 95, 0.001, 100),
    number('specificityPct', 'Test specificity P(−|¬D) % (Bayes mode)', 92, 0.001, 100),
  ],
  run(values) {
    const mode = values.mode || 'Mean CI (t-interval)';
    const conf = values.confidence || '95%';
    const z = Z_CONF[conf];

    if (mode === 'Bayes Theorem (Diagnostic Test)') {
      const prior = requireFinite(values.priorPct, 'Prior %', { min: 0.001, max: 99.999 }) / 100;
      const sens = requireFinite(values.sensitivityPct, 'Sensitivity %', { min: 0.001, max: 100 }) / 100;
      const spec = requireFinite(values.specificityPct, 'Specificity %', { min: 0.001, max: 100 }) / 100;
      const tp = prior * sens;
      const fp = (1 - prior) * (1 - spec);
      const tn = (1 - prior) * spec;
      const fn = prior * (1 - sens);
      const ppv = tp / (tp + fp);
      const npv = tn / (tn + fn);
      const data = { mode: 'bayes', priorPct: prior * 100, sensitivityPct: sens * 100, specificityPct: spec * 100, posteriorPositivePpvPct: Number((ppv * 100).toFixed(2)), posteriorNegativeNpvPct: Number((npv * 100).toFixed(2)) };
      return jsonReport('bayes-theorem.json', [
        `Bayes Posterior P(Condition | Positive Test) [PPV]: ${pct(ppv * 100)}`,
        `Negative Predictive Value P(Healthy | Negative Test) [NPV]: ${pct(npv * 100)}`,
      ], data);
    }

    const n = Math.round(requireFinite(values.sampleSize, 'Sample size n', { min: 2 }));
    if (mode === 'Proportion CI (Wilson)') {
      const k = Math.round(requireFinite(values.sampleMean, 'Successes', { min: 0, max: n }));
      const pHat = k / n;
      const denom = 1 + (z * z) / n;
      const center = (pHat + (z * z) / (2 * n)) / denom;
      const half = (z * Math.sqrt((pHat * (1 - pHat)) / n + (z * z) / (4 * n * n))) / denom;
      const lo = Math.max(0, center - half), hi = Math.min(1, center + half);
      const data = { mode: 'proportion_wilson', confidence: conf, successes: k, n, proportionPct: Number((pHat * 100).toFixed(2)), ciLowerPct: Number((lo * 100).toFixed(2)), ciUpperPct: Number((hi * 100).toFixed(2)), marginOfErrorPct: Number((half * 100).toFixed(2)) };
      return jsonReport('proportion-ci.json', [
        `${conf} Wilson CI: [${pct(lo * 100)}, ${pct(hi * 100)}] | Point Estimate: ${pct(pHat * 100)} (${k}/${n}) | MoE: ±${pct(half * 100)}`,
      ], data);
    }

    const mean = requireFinite(values.sampleMean, 'Sample mean');
    const sd = requireFinite(values.sampleSd, 'Sample std. dev.', { min: 0 });
    const alpha = 1 - Number(conf.replace('%', '')) / 100;
    const tCrit = tCritical(alpha, n - 1);
    const se = sd / Math.sqrt(n);
    const moe = tCrit * se;
    const data = { mode: 'mean_t_ci', confidence: conf, n, df: n - 1, mean, sd, tCritical: Number(tCrit.toFixed(4)), marginOfError: Number(moe.toFixed(4)), lower: Number((mean - moe).toFixed(4)), upper: Number((mean + moe).toFixed(4)) };
    return jsonReport('mean-ci.json', [
      `${conf} Mean CI (df=${n - 1}, t*=${tCrit.toFixed(3)}): [${(mean - moe).toFixed(3)}, ${(mean + moe).toFixed(3)}] | MoE: ±${moe.toFixed(3)}`,
    ], data);
  },
};

// 20. Boolean Truth Table & Karnaugh Map Simplifier (Quine-McCluskey)
function evalBoolExpr(expr, env) {
  const tokens = [];
  const src = expr.replace(/\bAND\b/gi, '&').replace(/\bOR\b/gi, '|').replace(/\bXOR\b/gi, '^').replace(/\bNOT\b/gi, '!');
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    if (src.slice(i, i + 3) === '<->') { tokens.push({ t: 'op', v: '<->' }); i += 3; }
    else if (src.slice(i, i + 2) === '->') { tokens.push({ t: 'op', v: '->' }); i += 2; }
    else if ('!&*|+^~()01'.includes(src[i])) {
      const ch = src[i++];
      if (ch === '0' || ch === '1') tokens.push({ t: 'const', v: ch === '1' });
      else tokens.push({ t: 'op', v: ch === '*' ? '&' : ch === '+' ? '|' : ch === '~' ? '!' : ch });
    } else if (/[A-Za-z]/.test(src[i])) {
      let s = ''; while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) s += src[i++];
      tokens.push({ t: 'var', v: s });
    } else throw new Error(`Invalid character "${src[i]}" in Boolean expression.`);
  }
  let p = 0;
  const peek = () => tokens[p];
  const take = () => tokens[p++];
  const parseIff = () => { let l = parseImp(); while (peek()?.v === '<->') { take(); const r = parseImp(); l = l === r; } return l; };
  const parseImp = () => { let l = parseOr(); while (peek()?.v === '->') { take(); const r = parseOr(); l = !l || r; } return l; };
  const parseOr = () => { let l = parseXor(); while (peek()?.v === '|') { take(); const r = parseXor(); l = l || r; } return l; };
  const parseXor = () => { let l = parseAnd(); while (peek()?.v === '^') { take(); const r = parseAnd(); l = l !== r; } return l; };
  const parseAnd = () => { let l = parseNot(); while (peek()?.v === '&') { take(); const r = parseNot(); l = l && r; } return l; };
  const parseNot = () => (peek()?.v === '!' ? (take(), !parseNot()) : parseAtom());
  const parseAtom = () => {
    const tok = take();
    if (!tok) throw new Error('Unexpected end of Boolean expression.');
    if (tok.t === 'const') return tok.v;
    if (tok.t === 'var') return Boolean(env[tok.v]);
    if (tok.v === '(') { const v = parseIff(); if (take()?.v !== ')') throw new Error('Missing ")".'); return v; }
    throw new Error(`Unexpected token "${tok.v}".`);
  };
  const val = parseIff();
  if (p < tokens.length) throw new Error(`Unexpected trailing token "${tokens[p].v}".`);
  return val;
}

function quineMcCluskey(vars, minterms) {
  const n = vars.length;
  if (!minterms.length) return '0';
  if (minterms.length === (1 << n)) return '1';
  const toBits = m => m.toString(2).padStart(n, '0');
  let terms = minterms.map(m => ({ bits: toBits(m), covered: new Set([m]), used: false }));
  const primes = [];

  while (terms.length) {
    const nextMap = new Map();
    for (let i = 0; i < terms.length; i++) {
      for (let j = i + 1; j < terms.length; j++) {
        let diff = -1, count = 0;
        for (let k = 0; k < n; k++) {
          if (terms[i].bits[k] !== terms[j].bits[k]) { diff = k; count++; }
        }
        if (count === 1) {
          terms[i].used = true; terms[j].used = true;
          const nb = terms[i].bits.slice(0, diff) + '-' + terms[i].bits.slice(diff + 1);
          if (!nextMap.has(nb)) {
            nextMap.set(nb, { bits: nb, covered: new Set([...terms[i].covered, ...terms[j].covered]), used: false });
          }
        }
      }
    }
    for (const t of terms) if (!t.used) primes.push(t);
    terms = [...nextMap.values()];
  }

  // Greedy essential prime implicant cover
  const remaining = new Set(minterms);
  const chosen = [];
  while (remaining.size) {
    let best = null, bestCnt = -1;
    for (const p of primes) {
      let c = 0;
      for (const m of p.covered) if (remaining.has(m)) c++;
      if (c > bestCnt) { bestCnt = c; best = p; }
    }
    if (!best || bestCnt <= 0) break;
    chosen.push(best);
    for (const m of best.covered) remaining.delete(m);
  }
  return chosen.map(p => {
    const lits = [];
    for (let i = 0; i < n; i++) {
      if (p.bits[i] === '1') lits.push(vars[i]);
      else if (p.bits[i] === '0') lits.push(`!${vars[i]}`);
    }
    return lits.join('&') || '1';
  }).join(' | ');
}

const truthTableKmap = {
  action: 'Build Truth Table & Simplify',
  fields: [
    text('expression', 'Boolean expression (AND/OR/NOT/XOR, &, |, !, ^, ->, <->; up to 5 vars)', '(A & B) | (!A & B) | (A & C)'),
  ],
  run(values) {
    const expr = String(values.expression ?? '').trim();
    if (!expr) throw new Error('Enter a Boolean expression.');
    const stripped = expr.replace(/\b(?:AND|OR|NOT|XOR)\b/gi, '');
    const vars = [...new Set(stripped.match(/[A-Za-z][A-Za-z0-9_]*/g) || [])];
    if (!vars.length) throw new Error('No Boolean variables found in expression.');
    if (vars.length > 5) throw new Error('Up to 5 variables are supported for truth table generation.');

    const rows = [];
    const minterms = [];
    const total = 1 << vars.length;
    for (let m = 0; m < total; m++) {
      const env = {};
      const row = { Minterm: m };
      for (let b = 0; b < vars.length; b++) {
        const bit = (m >> (vars.length - 1 - b)) & 1;
        env[vars[b]] = bit === 1;
        row[vars[b]] = bit;
      }
      const out = evalBoolExpr(expr, env) ? 1 : 0;
      row.Result = out;
      if (out === 1) minterms.push(m);
      rows.push(row);
    }
    const simplified = quineMcCluskey(vars, minterms);
    const kind = minterms.length === total ? 'Tautology (always 1)' : minterms.length === 0 ? 'Contradiction (always 0)' : 'Contingent';
    const summary = [
      `Expression: ${expr} | Variables: ${vars.join(', ')} (${total} rows)`,
      `Simplified SOP (Quine-McCluskey / K-Map): ${simplified}`,
      `Minterms Σm(${minterms.join(', ')}) | Classification: ${kind}`,
    ];
    return csvReport('truth-table.csv', summary, rows);
  },
};

// 21. IEEE 754 Floating-Point & Two's Complement Inspector
const ieee754BinaryInspector = {
  action: 'Inspect Binary Representation',
  fields: [
    pick('mode', 'Mode', ['IEEE 754 Float32 (Single)', 'IEEE 754 Float64 (Double)', "Two's Complement Integer"]),
    text('inputValue', 'Decimal value (or NaN / Infinity for IEEE 754)', '-13.625'),
    pick('bitWidth', "Bit width (Two's Complement mode)", ['8', '16', '32']),
  ],
  run(values) {
    const mode = values.mode || 'IEEE 754 Float32 (Single)';
    const raw = String(values.inputValue ?? '').trim();
    if (!raw) throw new Error('Enter a value to inspect.');

    if (mode.startsWith("Two's Complement")) {
      const bits = Number(values.bitWidth || '8');
      const n = Number(raw);
      if (!Number.isInteger(n)) throw new Error("Two's Complement mode requires an integer.");
      const minVal = -(2 ** (bits - 1)), maxVal = 2 ** (bits - 1) - 1;
      if (n < minVal || n > maxVal) throw new Error(`${bits}-bit signed integer must be between ${minVal} and ${maxVal}.`);
      const mask = (1n << BigInt(bits)) - 1n;
      const unsigned = BigInt(n) & mask;
      const bin = unsigned.toString(2).padStart(bits, '0');
      const hex = '0x' + unsigned.toString(16).toUpperCase().padStart(bits / 4, '0');
      const data = { mode: 'twos_complement', bits, signedDecimal: n, unsignedEquivalent: Number(unsigned), binary: bin, hex };
      return jsonReport('twos-complement.json', [
        `${bits}-bit Two's Complement of ${n}: ${bin} (${hex}) | Unsigned view: ${unsigned}`,
      ], data);
    }

    const numVal = raw === 'NaN' ? NaN : raw === 'Infinity' ? Infinity : raw === '-Infinity' ? -Infinity : Number(raw);
    if (raw !== 'NaN' && Number.isNaN(numVal)) throw new Error(`Invalid floating-point number "${raw}".`);

    const is64 = mode.includes('Float64');
    const buf = new ArrayBuffer(is64 ? 8 : 4);
    const view = new DataView(buf);
    if (is64) view.setFloat64(0, numVal, false);
    else view.setFloat32(0, numVal, false);

    const bytes = new Uint8Array(buf);
    const bin = [...bytes].map(b => b.toString(2).padStart(8, '0')).join('');
    const hex = '0x' + [...bytes].map(b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
    const expBits = is64 ? 11 : 8;
    const bias = is64 ? 1023 : 127;
    const sign = bin[0];
    const expStr = bin.slice(1, 1 + expBits);
    const mantStr = bin.slice(1 + expBits);
    const expVal = parseInt(expStr, 2);
    const allOnes = (1 << expBits) - 1;
    const classification = expVal === allOnes ? (/^0+$/.test(mantStr) ? 'Infinity' : 'NaN')
      : expVal === 0 ? (/^0+$/.test(mantStr) ? 'Zero' : 'Subnormal') : 'Normal';
    const stored = is64 ? view.getFloat64(0, false) : view.getFloat32(0, false);

    const data = { format: is64 ? 'Float64' : 'Float32', input: raw, storedValue: String(stored), classification, signBit: Number(sign), exponentBits: expStr, unbiasedExponent: expVal === 0 ? 1 - bias : expVal - bias, mantissaBits: mantStr, hex };
    return jsonReport('ieee754-inspect.json', [
      `${data.format} (${classification}) | Stored: ${stored} | Hex: ${hex}`,
      `Sign: ${sign} | Exponent: ${expStr} (raw ${expVal}, unbiased ${data.unbiasedExponent}) | Mantissa: ${mantStr}`,
    ], data);
  },
};

// 22. DNA / RNA Sequence, Codon Translation & Punnett Square Lab
const CODON_TABLE = {
  UUU:'F',UUC:'F',UUA:'L',UUG:'L',CUU:'L',CUC:'L',CUA:'L',CUG:'L',AUU:'I',AUC:'I',AUA:'I',AUG:'M',GUU:'V',GUC:'V',GUA:'V',GUG:'V',
  UCU:'S',UCC:'S',UCA:'S',UCG:'S',CCU:'P',CCC:'P',CCA:'P',CCG:'P',ACU:'T',ACC:'T',ACA:'T',ACG:'T',GCU:'A',GCC:'A',GCA:'A',GCG:'A',
  UAU:'Y',UAC:'Y',UAA:'*',UAG:'*',CAU:'H',CAC:'H',CAA:'Q',CAG:'Q',AAU:'N',AAC:'N',AAA:'K',AAG:'K',GAU:'D',GAC:'D',GAA:'E',GAG:'E',
  UGU:'C',UGC:'C',UGA:'*',UGG:'W',CGU:'R',CGC:'R',CGA:'R',CGG:'R',AGU:'S',AGC:'S',AGA:'R',AGG:'R',GGU:'G',GGC:'G',GGA:'G',GGG:'G',
};

function gametesOf(genotype) {
  const g = genotype.trim();
  if (g.length === 2) return [g[0], g[1]];
  if (g.length === 4) return [g[0] + g[2], g[0] + g[3], g[1] + g[2], g[1] + g[3]];
  throw new Error(`Genotype "${genotype}" must be 2 letters (monohybrid, e.g. Aa) or 4 letters (dihybrid, e.g. AaBb).`);
}

function canonicalGenotype(g1, g2) {
  let out = '';
  for (let i = 0; i < g1.length; i++) {
    const a = g1[i], b = g2[i];
    out += (a.toUpperCase() === a && b.toLowerCase() === b) ? a + b : (b.toUpperCase() === b && a.toLowerCase() === a) ? b + a : a + b;
  }
  return out;
}

const dnaRnaPunnettToolkit = {
  action: 'Run Bio Lab',
  fields: [
    pick('mode', 'Bio Lab mode', ['DNA/RNA Transcribe & Translate', 'Punnett Square Cross']),
    area('sequence', 'DNA or RNA sequence (5\' -> 3\', FASTA headers stripped)', 'ATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG'),
    text('parent1', 'Parent 1 genotype (Punnett mode, e.g. Aa or AaBb)', 'AaBb'),
    text('parent2', 'Parent 2 genotype (Punnett mode, e.g. Aa or AaBb)', 'AaBb'),
  ],
  run(values) {
    const mode = values.mode || 'DNA/RNA Transcribe & Translate';
    if (mode === 'Punnett Square Cross') {
      const g1 = gametesOf(values.parent1 || '');
      const g2 = gametesOf(values.parent2 || '');
      if (g1[0].length !== g2[0].length) throw new Error('Both parents must have the same number of loci (both 2 letters or both 4 letters).');
      const counts = new Map();
      const rows = [];
      for (const a of g1) {
        const row = { Gamete: a };
        for (const b of g2) {
          const geno = canonicalGenotype(a, b);
          row[b] = geno;
          counts.set(geno, (counts.get(geno) ?? 0) + 1);
        }
        rows.push(row);
      }
      const total = g1.length * g2.length;
      const ratioStr = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}/${total} (${pct((v / total) * 100, 1)})`).join(' | ');
      return csvReport('punnett-square.csv', [
        `Punnett Cross: ${values.parent1} × ${values.parent2} (${total} outcomes)`,
        `Genotype Ratios: ${ratioStr}`,
      ], rows);
    }

    const cleaned = String(values.sequence ?? '').split(/\r?\n/).filter(l => !l.startsWith('>')).join('').replace(/\s+/g, '').toUpperCase();
    if (!cleaned || !/^[ACGTU]+$/.test(cleaned)) throw new Error('Sequence must contain only A, C, G, T, or U bases.');
    const isRna = cleaned.includes('U') && !cleaned.includes('T');
    const dna = cleaned.replace(/U/g, 'T');
    const rna = dna.replace(/T/g, 'U');
    const compMap = { A: 'T', T: 'A', C: 'G', G: 'C' };
    const revComp = [...dna].reverse().map(b => compMap[b]).join('');
    const gc = [...dna].filter(b => b === 'G' || b === 'C').length;
    const gcPct = (gc / dna.length) * 100;
    const at = dna.length - gc;
    const tm = dna.length < 14 ? 2 * at + 4 * gc : 64.9 + (41 * (gc - 16.4)) / dna.length;

    let protein = '';
    for (let i = 0; i + 3 <= rna.length; i += 3) protein += CODON_TABLE[rna.slice(i, i + 3)] || '?';
    const data = { inputType: isRna ? 'RNA' : 'DNA', lengthBp: dna.length, gcContentPct: Number(gcPct.toFixed(2)), meltingTempC: Number(tm.toFixed(1)), reverseComplement: revComp, mRna: rna, proteinFrame1: protein };
    return jsonReport('dna-rna-analysis.json', [
      `Length: ${dna.length} bp | GC%: ${pct(gcPct)} | Est. Tm: ${tm.toFixed(1)} °C`,
      `mRNA (5'→3'): ${rna}`,
      `RevComp (5'→3'): ${revComp}`,
      `Translation (Frame 1): ${protein}`,
    ], data);
  },
};

// 23. Triangle & Trigonometry Solver (SSS, SAS, ASA, AAS, SSA Ambiguous Case)
const toRad = d => (d * Math.PI) / 180;
const toDeg = r => (r * 180) / Math.PI;

function buildTriangleSolution(a, b, c, A, B, C) {
  if (a <= 0 || b <= 0 || c <= 0 || A <= 0 || B <= 0 || C <= 0 || Math.abs(A + B + C - 180) > 1e-2) {
    throw new Error('Triangle dimensions do not form a valid Euclidean triangle.');
  }
  const s = (a + b + c) / 2;
  const areaVal = Math.sqrt(Math.max(0, s * (s - a) * (s - b) * (s - c)));
  const inradius = areaVal / s;
  const circumradius = (a * b * c) / (4 * areaVal);
  return {
    sides: { a: Number(a.toFixed(4)), b: Number(b.toFixed(4)), c: Number(c.toFixed(4)) },
    anglesDeg: { A: Number(A.toFixed(3)), B: Number(B.toFixed(3)), C: Number(C.toFixed(3)) },
    perimeter: Number((a + b + c).toFixed(4)),
    area: Number(areaVal.toFixed(4)),
    inradius: Number(inradius.toFixed(4)),
    circumradius: Number(circumradius.toFixed(4)),
  };
}

const trigTriangleSolver = {
  action: 'Solve Triangle',
  fields: [
    pick('given', 'Given combination', ['SSS (a, b, c)', 'SAS (a, C, b)', 'ASA (A, c, B)', 'SSA (a, b, A — checks ambiguous case)']),
    number('val1', 'First value (a for SSS/SAS/SSA, or angle A° for ASA)', 7, 1e-6, 1e9),
    number('val2', 'Second value (b for SSS/SSA, angle C° for SAS, or side c for ASA)', 10, 1e-6, 1e9),
    number('val3', 'Third value (c for SSS, b for SAS, angle B° for ASA, or angle A° for SSA)', 30, 1e-6, 1e9),
  ],
  run(values) {
    const mode = values.given || 'SSS (a, b, c)';
    const v1 = requireFinite(values.val1, 'First value', { min: 1e-6 });
    const v2 = requireFinite(values.val2, 'Second value', { min: 1e-6 });
    const v3 = requireFinite(values.val3, 'Third value', { min: 1e-6 });
    const solutions = [];

    if (mode.startsWith('SSS')) {
      const [a, b, c] = [v1, v2, v3];
      if (a + b <= c || a + c <= b || b + c <= a) throw new Error('Triangle inequality violated (sum of any two sides must exceed the third).');
      const A = toDeg(Math.acos((b * b + c * c - a * a) / (2 * b * c)));
      const B = toDeg(Math.acos((a * a + c * c - b * b) / (2 * a * c)));
      solutions.push(buildTriangleSolution(a, b, c, A, B, 180 - A - B));
    } else if (mode.startsWith('SAS')) {
      const [a, C, b] = [v1, v2, v3];
      if (C >= 180) throw new Error('Included angle C must be < 180°.');
      const c = Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(toRad(C)));
      const A = toDeg(Math.acos((b * b + c * c - a * a) / (2 * b * c)));
      solutions.push(buildTriangleSolution(a, b, c, A, 180 - A - C, C));
    } else if (mode.startsWith('ASA')) {
      const [A, c, B] = [v1, v2, v3];
      if (A + B >= 180) throw new Error('Angles A + B must be < 180°.');
      const C = 180 - A - B;
      const a = (c * Math.sin(toRad(A))) / Math.sin(toRad(C));
      const b = (c * Math.sin(toRad(B))) / Math.sin(toRad(C));
      solutions.push(buildTriangleSolution(a, b, c, A, B, C));
    } else {
      const [a, b, A] = [v1, v2, v3];
      if (A >= 180) throw new Error('Angle A must be < 180°.');
      const sinB = (b * Math.sin(toRad(A))) / a;
      if (sinB > 1 + 1e-9) throw new Error('No triangle exists for these SSA inputs (sin B > 1).');
      const B1 = toDeg(Math.asin(Math.min(1, sinB)));
      const C1 = 180 - A - B1;
      if (C1 > 1e-6) {
        const c1 = (a * Math.sin(toRad(C1))) / Math.sin(toRad(A));
        solutions.push(buildTriangleSolution(a, b, c1, A, B1, C1));
      }
      const B2 = 180 - B1;
      const C2 = 180 - A - B2;
      if (Math.abs(B2 - B1) > 1e-4 && C2 > 1e-6) {
        const c2 = (a * Math.sin(toRad(C2))) / Math.sin(toRad(A));
        solutions.push(buildTriangleSolution(a, b, c2, A, B2, C2));
      }
      if (!solutions.length) throw new Error('No valid triangle exists for these SSA inputs.');
    }

    const summary = [
      `Triangle Solver (${mode}) — ${solutions.length} solution(s) found${solutions.length === 2 ? ' (Ambiguous SSA case!)' : ''}:`,
      ...solutions.map((s, i) => `  #${i + 1}: sides (${s.sides.a}, ${s.sides.b}, ${s.sides.c}) | angles (${s.anglesDeg.A}°, ${s.anglesDeg.B}°, ${s.anglesDeg.C}°) | Area = ${s.area}`),
    ];
    return jsonReport('triangle-solution.json', summary, { mode, solutions });
  },
};

// 24. Ohm's Law, Resistor Network & DC Circuit Solver
const BAND_COLORS = { black: 0, brown: 1, red: 2, orange: 3, yellow: 4, green: 5, blue: 6, violet: 7, gray: 8, grey: 8, white: 9 };
const MULT_COLORS = { black: 1, brown: 10, red: 100, orange: 1e3, yellow: 1e4, green: 1e5, blue: 1e6, violet: 1e7, gold: 0.1, silver: 0.01 };
const TOL_COLORS = { brown: '±1%', red: '±2%', green: '±0.5%', blue: '±0.25%', violet: '±0.1%', gold: '±5%', silver: '±10%' };

const dcCircuitOhmsLaw = {
  action: 'Solve DC Circuit',
  fields: [
    pick('mode', 'Circuit mode', ['Series Resistor Network', 'Parallel Resistor Network', 'Resistor Color Code (4-band)']),
    number('sourceVoltage', 'Source DC Voltage V (V)', 12, 0.001, 1e6),
    text('resistorsOhms', 'Resistors in Ω (comma-separated)', '220, 330, 470'),
    text('colorBands', '4-band colors (Color Code mode, e.g. yellow, violet, red, gold)', 'yellow, violet, red, gold'),
  ],
  run(values) {
    const mode = values.mode || 'Series Resistor Network';
    if (mode.startsWith('Resistor Color Code')) {
      const bands = String(values.colorBands ?? '').toLowerCase().split(/[\s,;-]+/).filter(Boolean);
      if (bands.length < 3 || bands.length > 4) throw new Error('Enter 3 or 4 color bands (e.g., yellow, violet, red, gold).');
      const d1 = BAND_COLORS[bands[0]], d2 = BAND_COLORS[bands[1]], mult = MULT_COLORS[bands[2]];
      if (d1 === undefined || d2 === undefined || mult === undefined) throw new Error(`Invalid resistor band colors: "${values.colorBands}".`);
      const ohms = (d1 * 10 + d2) * mult;
      const tol = bands[3] ? (TOL_COLORS[bands[3]] || '±20%') : '±20%';
      const fmt = ohms >= 1e6 ? `${(ohms / 1e6).toFixed(2)} MΩ` : ohms >= 1e3 ? `${(ohms / 1e3).toFixed(2)} kΩ` : `${ohms} Ω`;
      return jsonReport('resistor-color-code.json', [`Resistor Value: ${fmt} ${tol} (${ohms} Ω)`], { bands, ohms, formatted: fmt, tolerance: tol });
    }

    const V = requireFinite(values.sourceVoltage, 'Source voltage (V)', { min: 0.001 });
    const rs = parseNumList(values.resistorsOhms, 'Resistors (Ω)');
    if (rs.some(r => r <= 0)) throw new Error('All resistor values must be strictly positive.');

    const isSeries = mode.startsWith('Series');
    const rEq = isSeries ? rs.reduce((a, b) => a + b, 0) : 1 / rs.reduce((a, r) => a + 1 / r, 0);
    const totalI = V / rEq;
    const totalP = V * totalI;

    const rows = rs.map((r, i) => {
      const vDrop = isSeries ? totalI * r : V;
      const iBranch = isSeries ? totalI : V / r;
      const pDiss = vDrop * iBranch;
      return {
        Resistor: `R${i + 1}`,
        Ohms: r,
        Voltage_V: vDrop.toFixed(4),
        Current_A: iBranch.toFixed(6),
        Current_mA: (iBranch * 1000).toFixed(3),
        Power_W: pDiss.toFixed(5),
      };
    });

    const summary = [
      `${isSeries ? 'Series' : 'Parallel'} DC Network @ ${V} V | R_eq = ${rEq.toFixed(3)} Ω`,
      `Total Current: ${totalI.toFixed(5)} A (${(totalI * 1000).toFixed(2)} mA) | Total Power: ${totalP.toFixed(4)} W`,
    ];
    return csvReport('dc-circuit-analysis.csv', summary, rows);
  },
};

export const studentStemCs = {
  'chemical-equation-balancer': chemicalEquationBalancer,
  'molar-mass-periodic-explorer': molarMassPeriodicExplorer,
  'solution-dilution-ph-lab': solutionDilutionPhLab,
  'uncertainty-propagation': uncertaintyPropagation,
  'significant-figures-calculator': significantFiguresCalculator,
  'hypothesis-test-calculator': hypothesisTestCalculator,
  'confidence-interval-calculator': confidenceIntervalCalculator,
  'truth-table-kmap': truthTableKmap,
  'ieee754-binary-inspector': ieee754BinaryInspector,
  'dna-rna-punnett-toolkit': dnaRnaPunnettToolkit,
  'trig-triangle-solver': trigTriangleSolver,
  'dc-circuit-ohms-law': dcCircuitOhmsLaw,
};
