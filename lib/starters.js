import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let cachedStarters = null;
let cachedStartersJson = null;
let cachedStartersEtag = null;
let starterMap = null;

function resolveDataPath() {
  try {
    const candidate = fileURLToPath(new URL('../data/recipes.json', import.meta.url));
    if (fs.existsSync(candidate)) return candidate;
  } catch (_) {}
  return path.join(process.cwd(), 'data', 'recipes.json');
}

function loadStartersOnce() {
  if (cachedStarters) return;
  const rawPath = resolveDataPath();
  const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));

  cachedStarters = raw.map((r, index) => ({
    id: index + 1,
    name: r.name,
    nameHindi: r.nameHindi || null,
    dietPref: r.dietPref || 'Veg',
    cuisine: r.cuisine || 'Classic',
    prepTime: r.prepTime || 15,
    mealType: r.mealType || 'Meal',
    calories: r.calories || 0,
    servings: null,
    macros: r.macros || 'N/A',
    imageUrl: r.imageUrl || null,
    ingredients: r.ingredients || '',
    ingredientsHindi: r.ingredientsHindi || null,
    instructions: r.instructions || '',
    instructionsHindi: r.instructionsHindi || null,
    isCustom: false
  }));

  cachedStartersJson = JSON.stringify(cachedStarters);
  cachedStartersEtag = `W/"${crypto.createHash('sha1').update(cachedStartersJson).digest('hex').slice(0, 12)}"`;
  starterMap = new Map(cachedStarters.map((r) => [r.id, r]));
}

export function getStarterRecipes() {
  loadStartersOnce();
  return cachedStarters;
}

export function getStarterRecipesJson() {
  loadStartersOnce();
  return cachedStartersJson;
}

export function getStarterRecipesEtag() {
  loadStartersOnce();
  return cachedStartersEtag;
}

export function getStarterById(id) {
  loadStartersOnce();
  return starterMap.get(Number(id)) || null;
}
