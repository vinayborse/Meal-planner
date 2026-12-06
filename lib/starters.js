import fs from 'node:fs';
import path from 'node:path';

let cachedStarters = null;
let starterMap = null;

function loadStartersOnce() {
  if (cachedStarters) return;
  const filePath = path.join(process.cwd(), 'data', 'recipes.json');
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));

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

  starterMap = new Map(cachedStarters.map((r) => [r.id, r]));
}

export function getStarterRecipes() {
  loadStartersOnce();
  return cachedStarters;
}

export function getStarterById(id) {
  loadStartersOnce();
  return starterMap.get(Number(id)) || null;
}
