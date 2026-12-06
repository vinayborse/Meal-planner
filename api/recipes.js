import { query } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { getStarterById, getStarterRecipes, getStarterRecipesEtag, getStarterRecipesJson } from '../lib/starters.js';
import { getParsedUrl, getSubRoute, readJsonBody, sendJson } from '../lib/http.js';

function mapRecipeRow(row) {
  return {
    id: Number(row.id),
    name: row.name,
    nameHindi: row.name_hindi || null,
    dietPref: row.diet_pref || 'Veg',
    cuisine: row.cuisine || 'Classic',
    prepTime: Number(row.prep_time || 15),
    mealType: row.meal_type || 'Meal',
    calories: Number(row.calories || 0),
    servings: row.servings !== null && row.servings !== undefined ? Number(row.servings) : null,
    macros: row.macros || 'N/A',
    imageUrl: row.image_url || null,
    ingredients: row.ingredients,
    ingredientsHindi: row.ingredients_hindi || null,
    instructions: row.instructions,
    instructionsHindi: row.instructions_hindi || null,
    isCustom: true
  };
}

export default async function handler(req, res) {
  try {
    const method = (req.method || 'GET').toUpperCase();
    const route = getSubRoute(req, 'recipes');

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    // GET /api/recipes (supports ?scope=custom to return only user-created recipes for light client merge)
    if (method === 'GET' && !route) {
      const url = getParsedUrl(req);
      const scope = url.searchParams.get('scope');
      const user = await getCurrentUser(req);

      if (scope === 'custom') {
        if (!user) return sendJson(res, 200, []);
        const { rows } = await query(
          'SELECT * FROM recipes WHERE user_id = $1 ORDER BY id DESC',
          [user.id]
        );
        return sendJson(res, 200, rows.map(mapRecipeRow));
      }

      if (!user) {
        const etag = getStarterRecipesEtag();
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800');
        if (req.headers?.['if-none-match'] === etag) {
          res.statusCode = 304;
          res.end();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(getStarterRecipesJson());
        return;
      }

      const starters = getStarterRecipes();
      const { rows } = await query(
        'SELECT * FROM recipes WHERE user_id = $1 ORDER BY id DESC',
        [user.id]
      );
      const custom = rows.map(mapRecipeRow);
      return sendJson(res, 200, [...custom, ...starters]);
    }

    // GET /api/recipes/:id
    if (method === 'GET' && /^\d+$/.test(route)) {
      const id = Number(route);
      const starter = getStarterById(id);
      if (starter) {
        return sendJson(res, 200, starter);
      }
      const { rows } = await query('SELECT * FROM recipes WHERE id = $1 LIMIT 1', [id]);
      const row = rows[0];
      if (!row) {
        return sendJson(res, 404, { message: `Recipe not found with ID: ${id}` });
      }
      const user = await getCurrentUser(req);
      if (!user || row.user_id !== user.id) {
        return sendJson(res, 403, { message: 'You do not have access to this recipe.' });
      }
      return sendJson(res, 200, mapRecipeRow(row));
    }

    // POST /api/recipes (single)
    if (method === 'POST' && !route) {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 401, { message: 'Please sign in to save your own recipes.' });
      }
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const ingredients = String(body.ingredients || '').trim();
      const instructions = String(body.instructions || '').trim();
      if (!name) return sendJson(res, 400, { message: 'Recipe name is required' });
      if (!ingredients) return sendJson(res, 400, { message: 'Ingredients list is required' });
      if (!instructions) return sendJson(res, 400, { message: 'Cooking instructions are required' });

      const prepTime = Number(body.prepTime) > 0 ? Number(body.prepTime) : 15;
      const calories = Number(body.calories) >= 0 ? Number(body.calories) : 0;
      const servings = Number(body.servings) > 0 ? Number(body.servings) : 2;

      const { rows } = await query(
        `INSERT INTO recipes (
          name, name_hindi, diet_pref, cuisine, prep_time, meal_type,
          calories, servings, macros, image_url, ingredients, ingredients_hindi,
          instructions, instructions_hindi, user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        RETURNING *`,
        [
          name,
          body.nameHindi ? String(body.nameHindi).trim() : null,
          body.dietPref || 'Veg',
          body.cuisine || 'Classic',
          prepTime,
          body.mealType || 'Dinner',
          calories,
          servings,
          body.macros || 'N/A',
          body.imageUrl ? String(body.imageUrl).trim() : null,
          ingredients,
          body.ingredientsHindi ? String(body.ingredientsHindi).trim() : null,
          instructions,
          body.instructionsHindi ? String(body.instructionsHindi).trim() : null,
          user.id
        ]
      );
      return sendJson(res, 201, mapRecipeRow(rows[0]));
    }

    // POST /api/recipes/bulk (single multi-row INSERT)
    if (method === 'POST' && route === 'bulk') {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 401, { message: 'Please sign in to import custom recipes.' });
      }
      const list = await readJsonBody(req);
      if (!Array.isArray(list)) {
        return sendJson(res, 400, { message: 'Expected a JSON array of recipes.' });
      }
      const validRows = list.filter((r) => r?.name && r?.ingredients && r?.instructions);
      if (validRows.length === 0) {
        return sendJson(res, 201, []);
      }

      const values = [];
      const placeholders = [];
      let p = 1;
      for (const r of validRows) {
        placeholders.push(
          `($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`
        );
        values.push(
          String(r.name).trim(),
          r.nameHindi || null,
          r.dietPref || 'Veg',
          r.cuisine || 'Classic',
          Number(r.prepTime) > 0 ? Number(r.prepTime) : 15,
          r.mealType || 'Dinner',
          Number(r.calories) >= 0 ? Number(r.calories) : 0,
          Number(r.servings) > 0 ? Number(r.servings) : 2,
          r.macros || 'N/A',
          r.imageUrl || null,
          String(r.ingredients).trim(),
          r.ingredientsHindi || null,
          String(r.instructions).trim(),
          r.instructionsHindi || null,
          user.id
        );
      }

      const { rows } = await query(
        `INSERT INTO recipes (
          name, name_hindi, diet_pref, cuisine, prep_time, meal_type,
          calories, servings, macros, image_url, ingredients, ingredients_hindi,
          instructions, instructions_hindi, user_id
        ) VALUES ${placeholders.join(',')}
        RETURNING *`,
        values
      );
      return sendJson(res, 201, rows.map(mapRecipeRow));
    }

    // DELETE /api/recipes/:id
    if (method === 'DELETE' && /^\d+$/.test(route)) {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 401, { message: 'Please sign in to delete your recipes.' });
      }
      const id = Number(route);
      if (getStarterById(id)) {
        return sendJson(res, 403, { message: 'Built-in starter recipes cannot be deleted.' });
      }
      const { rows } = await query('SELECT id, user_id FROM recipes WHERE id = $1 LIMIT 1', [id]);
      const existing = rows[0];
      if (!existing) {
        return sendJson(res, 404, { message: `Recipe not found with ID: ${id}` });
      }
      if (existing.user_id !== user.id) {
        return sendJson(res, 403, { message: 'You can only delete your own custom recipes.' });
      }

      await query('DELETE FROM plan_entries WHERE recipe_id = $1 AND user_id = $2', [id, user.id]);
      await query('DELETE FROM recipes WHERE id = $1 AND user_id = $2', [id, user.id]);
      return sendJson(res, 200, { deleted: true });
    }

    return sendJson(res, 404, { message: `Unknown recipes route: ${route}` });
  } catch (err) {
    console.error('Recipes API error:', err);
    return sendJson(res, err?.statusCode || 500, { message: err?.message || 'Internal server error' });
  }
}
